-- ════════════════════════════════════════════════════════════════════════════
-- Rol Bartender: puede operar pedidos (crear, confirmar, servir, cobrar) igual
-- que Cajero y Mesero. Productos los ve pero no los edita: eso ya lo cubren
-- las políticas RLS (lectura para todo el staff, escritura Gerente/Cocinero).
--
-- Se redefinen las 4 funciones de pedidos con el rol agregado; el resto de la
-- lógica es idéntica a 20261204000004_funciones.sql.
-- ════════════════════════════════════════════════════════════════════════════

insert into public.roles (nombre, descripcion)
values ('Bartender', 'Pedidos y consulta de stock')
on conflict (nombre) do nothing;

create or replace function public.crear_pedido(p_mesa_id bigint, p_detalles jsonb, p_empleado_id bigint default null)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_empleado_id bigint;
  v_pedido_id   bigint;
begin
  if not public.tiene_rol(array['Gerente', 'Cajero', 'Mesero', 'Bartender']) then
    raise exception 'No tenés permisos para crear pedidos';
  end if;
  if not exists (select 1 from public.cajas where activa) then
    raise exception 'No hay una caja abierta. Abrí la caja antes de crear pedidos.';
  end if;
  if not exists (select 1 from public.mesas where id = p_mesa_id and activa) then
    raise exception 'Mesa no encontrada o inactiva';
  end if;

  -- Un empleado siempre crea pedidos a su nombre; un superusuario puede elegir
  v_empleado_id := coalesce(
    public.mi_empleado_id(),
    (select id from public.empleados where id = p_empleado_id and activo and public.es_admin())
  );
  if v_empleado_id is null then
    raise exception 'Empleado no encontrado o inactivo';
  end if;

  insert into public.pedidos (mesa_id, empleado_id) values (p_mesa_id, v_empleado_id)
  returning id into v_pedido_id;

  perform public._guardar_detalles_pedido(v_pedido_id, p_detalles);
  return v_pedido_id;
end;
$$;

create or replace function public.actualizar_pedido(p_pedido_id bigint, p_estado text default null, p_detalles jsonb default null)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pedido public.pedidos;
begin
  if not public.tiene_rol(array['Gerente', 'Cajero', 'Mesero', 'Bartender']) then
    raise exception 'No tenés permisos para modificar pedidos';
  end if;

  select * into v_pedido from public.pedidos where id = p_pedido_id for update;
  if not found then
    raise exception 'Pedido no encontrado';
  end if;
  if v_pedido.estado = 'pagado' then
    raise exception 'El pedido ya está pagado y no se puede modificar';
  end if;

  if p_detalles is not null then
    if v_pedido.estado <> 'abierto' then
      raise exception 'Solo se pueden cambiar los platos de un pedido abierto';
    end if;
    perform public._guardar_detalles_pedido(p_pedido_id, p_detalles);
  end if;

  if p_estado is not null and p_estado <> v_pedido.estado then
    if p_estado not in ('abierto', 'en_preparacion', 'servido', 'cerrado', 'pagado') then
      raise exception 'Estado inválido: %', p_estado;
    end if;
    if p_estado = 'pagado' then
      raise exception 'Para marcar el pedido como pagado registrá el pago';
    end if;
    if p_estado = 'en_preparacion' and v_pedido.estado = 'abierto' then
      raise exception 'Confirmá el pedido para enviarlo a cocina';
    end if;
    if p_estado = 'abierto' then
      raise exception 'Un pedido enviado a cocina no puede volver a abrirse';
    end if;
    if v_pedido.estado = 'abierto' then
      raise exception 'Primero confirmá el pedido para enviarlo a cocina';
    end if;
    update public.pedidos set estado = p_estado where id = p_pedido_id;
  end if;

  return p_pedido_id;
end;
$$;

create or replace function public.confirmar_pedido(p_pedido_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pedido public.pedidos;
  v_items  jsonb;
begin
  if not public.tiene_rol(array['Gerente', 'Cajero', 'Mesero', 'Bartender']) then
    raise exception 'No tenés permisos para confirmar pedidos';
  end if;

  select * into v_pedido from public.pedidos where id = p_pedido_id for update;
  if not found then
    raise exception 'Pedido no encontrado';
  end if;
  if v_pedido.estado <> 'abierto' then
    raise exception 'El pedido está en estado "%", no se puede confirmar', v_pedido.estado;
  end if;

  select jsonb_agg(jsonb_build_object('plato_id', plato_id, 'cantidad', cantidad))
    into v_items
  from public.detalles_pedido
  where pedido_id = p_pedido_id;

  if v_items is null then
    raise exception 'El pedido no tiene platos';
  end if;

  perform public._consumir_platos(v_items);

  update public.pedidos set estado = 'en_preparacion' where id = p_pedido_id;

  return jsonb_build_object(
    'mensaje', format('Pedido #%s confirmado y enviado a cocina', p_pedido_id),
    'estado', 'en_preparacion'
  );
end;
$$;

create or replace function public.registrar_pago(p_pedido_id bigint, p_monto numeric, p_metodo text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pedido public.pedidos;
  v_caja   public.cajas;
  v_monto  numeric(10, 2) := round(p_monto, 2);
  v_vuelto numeric(10, 2);
  v_pago   public.pagos;
  v_ticket public.tickets;
begin
  if not public.tiene_rol(array['Gerente', 'Cajero', 'Mesero', 'Bartender']) then
    raise exception 'No tenés permisos para registrar pagos';
  end if;
  if p_metodo is null or p_metodo not in ('efectivo', 'tarjeta', 'transferencia') then
    raise exception 'Método de pago inválido: %', coalesce(p_metodo, '(vacío)');
  end if;

  select * into v_pedido from public.pedidos where id = p_pedido_id for update;
  if not found then
    raise exception 'Pedido no encontrado';
  end if;
  if v_pedido.estado not in ('cerrado', 'servido') then
    raise exception 'El pedido debe estar "cerrado" o "servido", actual: "%"', v_pedido.estado;
  end if;
  if exists (select 1 from public.pagos where pedido_id = p_pedido_id) then
    raise exception 'El pedido ya tiene un pago registrado';
  end if;

  select * into v_caja from public.cajas where activa for update;
  if not found then
    raise exception 'No hay una caja abierta. Abrí la caja para cobrar.';
  end if;

  if v_monto is null or v_monto < v_pedido.total then
    raise exception 'El monto ($%) es menor al total del pedido ($%)', coalesce(v_monto, 0), v_pedido.total;
  end if;
  if p_metodo <> 'efectivo' and v_monto <> v_pedido.total then
    raise exception 'Con tarjeta o transferencia el monto debe ser igual al total ($%)', v_pedido.total;
  end if;
  v_vuelto := v_monto - v_pedido.total;

  insert into public.pagos (pedido_id, caja_id, monto, metodo, vuelto)
  values (p_pedido_id, v_caja.id, v_monto, p_metodo, v_vuelto)
  returning * into v_pago;

  update public.pedidos set estado = 'pagado', fecha_cierre = now() where id = p_pedido_id;

  insert into public.tickets (pedido_id, total) values (p_pedido_id, v_pedido.total)
  returning * into v_ticket;

  if v_pedido.total > 0 then
    insert into public.movimientos_caja (caja_id, tipo, monto, referencia, descripcion)
    values (
      v_caja.id, 'ingreso', v_pedido.total,
      format('Pedido #%s', p_pedido_id),
      'Pago con ' || case p_metodo when 'efectivo' then 'Efectivo' when 'tarjeta' then 'Tarjeta' else 'Transferencia' end
    );
  end if;

  return jsonb_build_object(
    'id', v_pago.id,
    'pedido_id', v_pago.pedido_id,
    'monto', v_pago.monto,
    'metodo', v_pago.metodo,
    'vuelto', v_pago.vuelto,
    'fecha', v_pago.fecha,
    'ticket_id', v_ticket.id
  );
end;
$$;

-- Borrar pedidos abiertos: también el Bartender
drop policy if exists pedidos_delete on public.pedidos;
create policy pedidos_delete on public.pedidos
  for delete to authenticated
  using (
    (public.tiene_rol(array['Gerente']) and estado <> 'pagado')
    or (public.tiene_rol(array['Cajero', 'Mesero', 'Bartender']) and estado = 'abierto')
  );
