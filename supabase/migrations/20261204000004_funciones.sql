-- ════════════════════════════════════════════════════════════════════════════
-- Lógica de negocio (reemplaza las vistas de api/views.py que tocaban
-- varias tablas). Cada función corre en UNA transacción: si algo falla,
-- no queda nada a medias. Los productos se bloquean con FOR UPDATE para
-- que dos pedidos simultáneos no dejen el stock negativo.
--
-- Todas son security definer: validan los permisos adentro con tiene_rol().
-- ════════════════════════════════════════════════════════════════════════════


-- ─── TRIGGERS DE REGLAS AUTOMÁTICAS ─────────────────────────────────────────

-- Producto sin stock → se desactiva solo
create or replace function public.tg_producto_sin_stock()
returns trigger
language plpgsql
as $$
begin
  if new.stock <= 0 and new.activo then
    new.activo := false;
  end if;
  return new;
end;
$$;

create trigger producto_sin_stock
  before insert or update of stock, activo on public.productos
  for each row execute function public.tg_producto_sin_stock();

-- Producto desactivado → se desactivan los platos que lo usan
create or replace function public.tg_desactivar_platos_por_producto()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.activo and not new.activo then
    update public.platos
    set activo = false
    where activo
      and id in (select plato_id from public.recetas where producto_id = new.id);
  end if;
  return new;
end;
$$;

-- Sin "of activo": un trigger por columna solo se dispara si la columna está
-- en el SET, y acá "activo" lo cambia el trigger producto_sin_stock.
create trigger desactivar_platos_por_producto
  after update on public.productos
  for each row
  when (old.activo and not new.activo)
  execute function public.tg_desactivar_platos_por_producto();

-- No se puede activar un plato si algún producto de su receta está inactivo
create or replace function public.tg_validar_activacion_plato()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inactivos text;
begin
  if new.activo and not old.activo then
    select string_agg(p.nombre, ', ' order by p.nombre)
      into v_inactivos
    from public.recetas r
    join public.productos p on p.id = r.producto_id
    where r.plato_id = new.id and not p.activo;

    if v_inactivos is not null then
      raise exception 'No hay productos disponibles. Productos inactivos: %', v_inactivos;
    end if;
  end if;
  return new;
end;
$$;

create trigger validar_activacion_plato
  before update of activo on public.platos
  for each row execute function public.tg_validar_activacion_plato();

-- Las mesas solo se asignan a meseros activos
create or replace function public.tg_validar_asignacion_mesero()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1
    from public.empleados e
    join public.roles r on r.id = e.rol_id
    where e.id = new.empleado_id and e.activo and r.nombre = 'Mesero'
  ) then
    raise exception 'El empleado no es un mesero activo';
  end if;
  return new;
end;
$$;

create trigger validar_asignacion_mesero
  before insert or update of empleado_id on public.asignaciones_mesa
  for each row execute function public.tg_validar_asignacion_mesero();


-- ─── STOCK ──────────────────────────────────────────────────────────────────

-- Descuenta el stock de los productos que usan los platos indicados.
-- p_items: [{"plato_id": 1, "cantidad": 2}, ...]
-- Devuelve qué productos y platos quedaron desactivados.
create or replace function public._consumir_platos(p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_necesidades  jsonb;
  v_errores      text;
  v_platos_antes bigint[];
  v_prod_desact  text[];
  v_plat_desact  text[];
begin
  -- Cuánto hace falta de cada producto
  select coalesce(jsonb_object_agg(producto_id, necesario), '{}'::jsonb)
    into v_necesidades
  from (
    select r.producto_id, sum(r.cantidad * (i ->> 'cantidad')::numeric) as necesario
    from jsonb_array_elements(p_items) i
    join public.recetas r on r.plato_id = (i ->> 'plato_id')::bigint
    group by r.producto_id
  ) s;

  -- Bloquear los productos involucrados (en orden, para evitar deadlocks)
  perform 1
  from public.productos
  where id in (select key::bigint from jsonb_each_text(v_necesidades))
  order by id
  for update;

  select string_agg(
           format('%s (disponible %s %s, necesario %s)', p.nombre, p.stock, p.unidad, n.value::numeric),
           '; ' order by p.nombre)
    into v_errores
  from jsonb_each_text(v_necesidades) n
  join public.productos p on p.id = n.key::bigint
  where p.stock < n.value::numeric;

  if v_errores is not null then
    raise exception 'Stock insuficiente: %', v_errores;
  end if;

  select coalesce(array_agg(id), '{}') into v_platos_antes from public.platos where activo;

  select coalesce(array_agg(p.nombre order by p.nombre), '{}')
    into v_prod_desact
  from jsonb_each_text(v_necesidades) n
  join public.productos p on p.id = n.key::bigint
  where p.activo and p.stock - n.value::numeric <= 0;

  -- Los triggers desactivan productos sin stock y sus platos
  update public.productos p
  set stock = p.stock - n.value::numeric
  from jsonb_each_text(v_necesidades) n
  where p.id = n.key::bigint;

  select coalesce(array_agg(nombre order by nombre), '{}')
    into v_plat_desact
  from public.platos
  where id = any (v_platos_antes) and not activo;

  return jsonb_build_object(
    'productos_desactivados', to_jsonb(v_prod_desact),
    'platos_desactivados', to_jsonb(v_plat_desact)
  );
end;
$$;

-- Botón "Ordenar" de la pantalla de platos
create or replace function public.ordenar_plato(p_plato_id bigint, p_cantidad integer default 1)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plato     public.platos;
  v_resultado jsonb;
begin
  if not public.tiene_rol(array['Gerente', 'Cocinero']) then
    raise exception 'No tenés permisos para esta acción';
  end if;
  if p_cantidad is null or p_cantidad < 1 then
    raise exception 'La cantidad debe ser mayor a 0';
  end if;

  select * into v_plato from public.platos where id = p_plato_id and activo;
  if not found then
    raise exception 'Plato no encontrado o inactivo';
  end if;
  if not exists (select 1 from public.recetas where plato_id = p_plato_id) then
    raise exception 'El plato no tiene recetas';
  end if;

  v_resultado := public._consumir_platos(
    jsonb_build_array(jsonb_build_object('plato_id', p_plato_id, 'cantidad', p_cantidad))
  );

  return v_resultado || jsonb_build_object(
    'mensaje', format('%sx %s ordenado(s) correctamente', p_cantidad, v_plato.nombre),
    'plato', v_plato.nombre,
    'cantidad', p_cantidad
  );
end;
$$;


-- ─── PLATOS ─────────────────────────────────────────────────────────────────

-- Crea (p_plato_id null) o actualiza un plato junto con su receta.
-- p_datos: {nombre, precio, categoria_id, descripcion, imagen, activo,
--           recetas: [{producto_id, cantidad}]}
-- En una actualización solo se cambian las claves presentes.
create or replace function public.guardar_plato(p_plato_id bigint, p_datos jsonb)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id     bigint := p_plato_id;
  v_activo boolean;
begin
  if not public.tiene_rol(array['Gerente', 'Cocinero']) then
    raise exception 'No tenés permisos para modificar platos';
  end if;

  if p_datos ? 'nombre' and btrim(coalesce(p_datos ->> 'nombre', '')) = '' then
    raise exception 'El nombre del plato es obligatorio';
  end if;
  if p_datos ? 'precio' and coalesce((p_datos ->> 'precio')::numeric, -1) < 0 then
    raise exception 'El precio debe ser 0 o mayor';
  end if;

  if v_id is null then
    if btrim(coalesce(p_datos ->> 'nombre', '')) = '' then
      raise exception 'El nombre del plato es obligatorio';
    end if;
    -- Se crea inactivo y se activa al final, para validar sus productos
    insert into public.platos (nombre, precio, categoria_id, descripcion, imagen, activo)
    values (
      btrim(p_datos ->> 'nombre'),
      coalesce((p_datos ->> 'precio')::numeric, 0),
      nullif(p_datos ->> 'categoria_id', '')::bigint,
      btrim(coalesce(p_datos ->> 'descripcion', '')),
      btrim(coalesce(p_datos ->> 'imagen', '')),
      false
    )
    returning id into v_id;
    v_activo := coalesce((p_datos ->> 'activo')::boolean, true);
  else
    perform 1 from public.platos where id = v_id for update;
    if not found then
      raise exception 'Plato no encontrado';
    end if;
    update public.platos set
      nombre       = case when p_datos ? 'nombre' then btrim(p_datos ->> 'nombre') else nombre end,
      precio       = case when p_datos ? 'precio' then (p_datos ->> 'precio')::numeric else precio end,
      categoria_id = case when p_datos ? 'categoria_id' then nullif(p_datos ->> 'categoria_id', '')::bigint else categoria_id end,
      descripcion  = case when p_datos ? 'descripcion' then btrim(coalesce(p_datos ->> 'descripcion', '')) else descripcion end,
      imagen       = case when p_datos ? 'imagen' then btrim(coalesce(p_datos ->> 'imagen', '')) else imagen end
    where id = v_id;
    v_activo := case when p_datos ? 'activo' then (p_datos ->> 'activo')::boolean else null end;
  end if;

  -- Reemplazar la receta (sumando productos repetidos)
  if p_datos ? 'recetas' then
    delete from public.recetas where plato_id = v_id;
    insert into public.recetas (plato_id, producto_id, cantidad)
    select v_id, (i ->> 'producto_id')::bigint, sum((i ->> 'cantidad')::numeric)
    from jsonb_array_elements(coalesce(p_datos -> 'recetas', '[]'::jsonb)) i
    where exists (select 1 from public.productos p where p.id = (i ->> 'producto_id')::bigint)
    group by (i ->> 'producto_id')::bigint
    having sum((i ->> 'cantidad')::numeric) > 0;
  end if;

  -- El trigger valida que no haya productos inactivos al activar
  if v_activo is not null then
    update public.platos set activo = v_activo where id = v_id;
  end if;

  return v_id;
end;
$$;


-- ─── PEDIDOS ────────────────────────────────────────────────────────────────

-- Reemplaza los platos de un pedido y recalcula el total con los precios actuales.
create or replace function public._guardar_detalles_pedido(p_pedido_id bigint, p_detalles jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item     jsonb;
  v_cantidad integer;
  v_plato    public.platos;
begin
  if p_detalles is null or jsonb_typeof(p_detalles) <> 'array' or jsonb_array_length(p_detalles) = 0 then
    raise exception 'El pedido debe tener al menos un plato';
  end if;

  delete from public.detalles_pedido where pedido_id = p_pedido_id;

  for v_item in select * from jsonb_array_elements(p_detalles) loop
    if coalesce(v_item ->> 'cantidad', '1') !~ '^[0-9]+$' or coalesce((v_item ->> 'cantidad')::integer, 1) < 1 then
      raise exception 'La cantidad de cada plato debe ser un número entero mayor a 0';
    end if;
    v_cantidad := coalesce((v_item ->> 'cantidad')::integer, 1);

    select * into v_plato from public.platos where id = (v_item ->> 'plato_id')::bigint and activo;
    if not found then
      raise exception 'Plato % no encontrado o inactivo', v_item ->> 'plato_id';
    end if;

    insert into public.detalles_pedido (pedido_id, plato_id, cantidad, precio_unitario, subtotal)
    values (p_pedido_id, v_plato.id, v_cantidad, v_plato.precio, v_plato.precio * v_cantidad);
  end loop;

  update public.pedidos
  set total = (select coalesce(sum(subtotal), 0) from public.detalles_pedido where pedido_id = p_pedido_id)
  where id = p_pedido_id;
end;
$$;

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
  if not public.tiene_rol(array['Gerente', 'Cajero', 'Mesero']) then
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

-- Cambia el estado y/o los platos de un pedido.
create or replace function public.actualizar_pedido(p_pedido_id bigint, p_estado text default null, p_detalles jsonb default null)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pedido public.pedidos;
begin
  if not public.tiene_rol(array['Gerente', 'Cajero', 'Mesero']) then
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

-- Envía el pedido a cocina descontando el stock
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
  if not public.tiene_rol(array['Gerente', 'Cajero', 'Mesero']) then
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


-- ─── PAGOS ──────────────────────────────────────────────────────────────────

-- Cobra un pedido: crea el pago, el ticket y el ingreso en la caja abierta.
-- El vuelto lo calcula el servidor. A la caja entra el TOTAL del pedido
-- (no lo que entregó el cliente), para que la caja cuadre.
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
  if not public.tiene_rol(array['Gerente', 'Cajero', 'Mesero']) then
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


-- ─── CAJA ───────────────────────────────────────────────────────────────────

-- Empleado que opera la caja: el propio usuario; un superusuario sin ficha de
-- empleado puede indicar uno, o se usa el primer Gerente/Cajero activo.
create or replace function public._empleado_operador(p_empleado_id bigint)
returns bigint
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_id bigint := public.mi_empleado_id();
begin
  if v_id is not null then
    return v_id;
  end if;
  if not public.es_admin() then
    return null;
  end if;
  select id into v_id from public.empleados where id = p_empleado_id and activo;
  if v_id is null then
    select e.id into v_id
    from public.empleados e
    join public.roles r on r.id = e.rol_id
    where e.activo and r.nombre in ('Gerente', 'Cajero')
    order by e.id
    limit 1;
  end if;
  return v_id;
end;
$$;

create or replace function public.abrir_caja(p_monto_inicial numeric default 0, p_empleado_id bigint default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_empleado_id bigint;
  v_caja        public.cajas;
begin
  if not public.tiene_rol(array['Gerente', 'Cajero']) then
    raise exception 'No tenés permisos para operar caja';
  end if;
  if coalesce(p_monto_inicial, 0) < 0 then
    raise exception 'El monto inicial no puede ser negativo';
  end if;
  v_empleado_id := public._empleado_operador(p_empleado_id);
  if v_empleado_id is null then
    raise exception 'No hay empleados disponibles para operar la caja';
  end if;

  -- Igual que antes: abrir una caja cierra la que estuviera abierta
  update public.cajas
  set activa = false,
      fecha_cierre = coalesce(fecha_cierre, now()),
      empleado_cierre_id = coalesce(empleado_cierre_id, v_empleado_id)
  where activa;

  insert into public.cajas (empleado_apertura_id, monto_inicial)
  values (v_empleado_id, coalesce(p_monto_inicial, 0))
  returning * into v_caja;

  return jsonb_build_object(
    'id', v_caja.id,
    'fecha_apertura', v_caja.fecha_apertura,
    'monto_inicial', v_caja.monto_inicial,
    'activa', v_caja.activa
  );
end;
$$;

create or replace function public.cerrar_caja(p_caja_id bigint, p_monto_final numeric default 0, p_empleado_id bigint default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_empleado_id bigint;
begin
  if not public.tiene_rol(array['Gerente', 'Cajero']) then
    raise exception 'No tenés permisos para operar caja';
  end if;
  if coalesce(p_monto_final, 0) < 0 then
    raise exception 'El monto final no puede ser negativo';
  end if;
  v_empleado_id := public._empleado_operador(p_empleado_id);
  if v_empleado_id is null then
    raise exception 'No hay empleados disponibles para operar la caja';
  end if;

  update public.cajas
  set empleado_cierre_id = v_empleado_id,
      fecha_cierre = now(),
      monto_final = coalesce(p_monto_final, 0),
      activa = false
  where id = p_caja_id;
  if not found then
    raise exception 'Caja no encontrada';
  end if;

  return jsonb_build_object('mensaje', 'Caja cerrada correctamente');
end;
$$;

create or replace function public.reabrir_caja(p_caja_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_empleado_id bigint;
begin
  if not public.tiene_rol(array['Gerente', 'Cajero']) then
    raise exception 'No tenés permisos para operar caja';
  end if;
  if not exists (select 1 from public.cajas where id = p_caja_id) then
    raise exception 'Caja no encontrada';
  end if;
  v_empleado_id := public._empleado_operador(null);

  update public.cajas
  set activa = false,
      fecha_cierre = coalesce(fecha_cierre, now()),
      empleado_cierre_id = coalesce(empleado_cierre_id, v_empleado_id)
  where activa and id <> p_caja_id;

  update public.cajas
  set empleado_cierre_id = null, fecha_cierre = null, monto_final = null, activa = true
  where id = p_caja_id;

  return jsonb_build_object('mensaje', 'Caja reabierta correctamente');
end;
$$;


-- ─── PRODUCCIÓN (elaboración) ───────────────────────────────────────────────

create or replace function public.producir(p_producto_id bigint, p_cantidad numeric, p_descripcion text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_producto   public.productos;
  v_errores    text;
  v_produccion public.producciones;
begin
  if not public.tiene_rol(array['Gerente', 'Cocinero']) then
    raise exception 'No tenés permisos para registrar producción';
  end if;
  if p_cantidad is null or p_cantidad <= 0 then
    raise exception 'La cantidad debe ser mayor a 0';
  end if;

  select * into v_producto from public.productos where id = p_producto_id for update;
  if not found then
    raise exception 'Producto no encontrado';
  end if;
  if not exists (select 1 from public.recetas_producto where producto_elaborado_id = p_producto_id) then
    raise exception 'El producto no tiene una receta de elaboración';
  end if;

  perform 1
  from public.productos
  where id in (select producto_insumo_id from public.recetas_producto where producto_elaborado_id = p_producto_id)
  order by id
  for update;

  select string_agg(
           format('%s: necesario %s %s, disponible %s', p.nombre, rp.cantidad * p_cantidad, p.unidad, p.stock),
           '; ' order by p.nombre)
    into v_errores
  from public.recetas_producto rp
  join public.productos p on p.id = rp.producto_insumo_id
  where rp.producto_elaborado_id = p_producto_id
    and p.stock < rp.cantidad * p_cantidad;

  if v_errores is not null then
    raise exception 'Stock insuficiente: %', v_errores;
  end if;

  update public.productos p
  set stock = p.stock - rp.cantidad * p_cantidad
  from public.recetas_producto rp
  where rp.producto_elaborado_id = p_producto_id and p.id = rp.producto_insumo_id;

  update public.productos set stock = stock + p_cantidad where id = p_producto_id;

  insert into public.producciones (producto_id, cantidad, descripcion)
  values (p_producto_id, p_cantidad, coalesce(p_descripcion, ''))
  returning * into v_produccion;

  return jsonb_build_object(
    'id', v_produccion.id,
    'producto_id', v_producto.id,
    'producto_nombre', v_producto.nombre,
    'cantidad', v_produccion.cantidad,
    'fecha', v_produccion.fecha,
    'descripcion', v_produccion.descripcion
  );
end;
$$;


-- ─── Quién puede llamar a cada función ──────────────────────────────────────
-- Supabase da permiso de ejecución a "anon" por defecto: se lo sacamos.
revoke execute on all functions in schema public from public, anon;

-- Los helpers de permisos los usan las políticas RLS, también las del menú
-- público (anon). Para un visitante sin sesión devuelven false/null.
grant execute on function public.es_admin()            to anon, authenticated;
grant execute on function public.mi_empleado_id()      to anon, authenticated;
grant execute on function public.mi_rol()              to anon, authenticated;
grant execute on function public.es_staff()            to anon, authenticated;
grant execute on function public.tiene_rol(text[])     to anon, authenticated;
grant execute on function public.ordenar_plato(bigint, integer)                to authenticated;
grant execute on function public.guardar_plato(bigint, jsonb)                  to authenticated;
grant execute on function public.crear_pedido(bigint, jsonb, bigint)           to authenticated;
grant execute on function public.actualizar_pedido(bigint, text, jsonb)        to authenticated;
grant execute on function public.confirmar_pedido(bigint)                      to authenticated;
grant execute on function public.registrar_pago(bigint, numeric, text)         to authenticated;
grant execute on function public.abrir_caja(numeric, bigint)                   to authenticated;
grant execute on function public.cerrar_caja(bigint, numeric, bigint)          to authenticated;
grant execute on function public.reabrir_caja(bigint)                          to authenticated;
grant execute on function public.producir(bigint, numeric, text)              to authenticated;

-- Las auxiliares (_consumir_platos, _guardar_detalles_pedido, _empleado_operador)
-- no se exponen: solo las llaman las funciones de arriba.
revoke execute on function public._consumir_platos(jsonb) from authenticated;
revoke execute on function public._guardar_detalles_pedido(bigint, jsonb) from authenticated;
revoke execute on function public._empleado_operador(bigint) from authenticated;
