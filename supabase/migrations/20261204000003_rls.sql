-- ════════════════════════════════════════════════════════════════════════════
-- Row Level Security: quién puede leer y escribir cada tabla.
--
-- Regla general: cualquier empleado activo (o superusuario) puede LEER.
-- La ESCRITURA se limita según los roles de cada sección del panel
-- (los mismos que usa frontend/src/layouts/AdminLayout.jsx):
--
--   Gerente                      → empleados, roles, turnos, mesas
--   Gerente, Cocinero            → productos, platos, recetas, elaboración
--   Gerente, Cajero, Mesero      → pedidos (vía funciones RPC)
--   Gerente, Cajero              → caja, movimientos, reservas
--   Gerente, Mesero              → asignaciones de mesa
--
-- Los usuarios registrados desde la web que no son empleados no ven nada
-- salvo el menú público (platos y categorías de plato activos).
--
-- Las operaciones que tocan varias tablas (pedidos, pagos, caja, producción)
-- NO se hacen directo sobre las tablas: van por las funciones de
-- 20261204000004_funciones.sql, que validan y corren en una transacción.
-- ════════════════════════════════════════════════════════════════════════════

alter table public.perfiles            enable row level security;
alter table public.roles               enable row level security;
alter table public.turnos              enable row level security;
alter table public.empleados           enable row level security;
alter table public.categorias_producto enable row level security;
alter table public.productos           enable row level security;
alter table public.categorias_plato    enable row level security;
alter table public.platos              enable row level security;
alter table public.recetas             enable row level security;
alter table public.recetas_producto    enable row level security;
alter table public.producciones        enable row level security;
alter table public.mesas               enable row level security;
alter table public.asignaciones_mesa   enable row level security;
alter table public.pedidos             enable row level security;
alter table public.detalles_pedido     enable row level security;
alter table public.cajas               enable row level security;
alter table public.movimientos_caja    enable row level security;
alter table public.pagos               enable row level security;
alter table public.tickets             enable row level security;
alter table public.reservas            enable row level security;

-- ─── Perfiles: cada uno ve el suyo; nadie los edita desde el cliente ───────
create policy perfiles_select on public.perfiles
  for select to authenticated
  using (id = auth.uid() or public.es_admin());

-- ─── Roles y turnos ─────────────────────────────────────────────────────────
create policy roles_select on public.roles
  for select to authenticated using (public.es_staff());
create policy roles_write on public.roles
  for all to authenticated
  using (public.tiene_rol(array['Gerente']))
  with check (public.tiene_rol(array['Gerente']));

create policy turnos_select on public.turnos
  for select to authenticated using (public.es_staff());
create policy turnos_write on public.turnos
  for all to authenticated
  using (public.tiene_rol(array['Gerente']))
  with check (public.tiene_rol(array['Gerente']));

-- ─── Empleados ──────────────────────────────────────────────────────────────
-- Alta y edición van por la Edge Function "empleados" (crea el usuario de Auth).
-- Esta política es una segunda barrera por si alguien escribe directo.
create policy empleados_select on public.empleados
  for select to authenticated
  using (public.es_staff() or user_id = auth.uid());
create policy empleados_write on public.empleados
  for all to authenticated
  using (public.tiene_rol(array['Gerente']))
  with check (public.tiene_rol(array['Gerente']));

-- ─── Productos ──────────────────────────────────────────────────────────────
create policy categorias_producto_select on public.categorias_producto
  for select to authenticated using (public.es_staff());
create policy categorias_producto_write on public.categorias_producto
  for all to authenticated
  using (public.tiene_rol(array['Gerente', 'Cocinero']))
  with check (public.tiene_rol(array['Gerente', 'Cocinero']));

create policy productos_select on public.productos
  for select to authenticated using (public.es_staff());
create policy productos_write on public.productos
  for all to authenticated
  using (public.tiene_rol(array['Gerente', 'Cocinero']))
  with check (public.tiene_rol(array['Gerente', 'Cocinero']));

-- ─── Platos (el menú público puede verlos) ─────────────────────────────────
create policy categorias_plato_select_publico on public.categorias_plato
  for select to anon, authenticated
  using (activo or public.es_staff());
create policy categorias_plato_write on public.categorias_plato
  for all to authenticated
  using (public.tiene_rol(array['Gerente', 'Cocinero']))
  with check (public.tiene_rol(array['Gerente', 'Cocinero']));

create policy platos_select_publico on public.platos
  for select to anon, authenticated
  using (activo or public.es_staff());
create policy platos_write on public.platos
  for all to authenticated
  using (public.tiene_rol(array['Gerente', 'Cocinero']))
  with check (public.tiene_rol(array['Gerente', 'Cocinero']));

-- Las recetas revelan costos: solo staff
create policy recetas_select on public.recetas
  for select to authenticated using (public.es_staff());
create policy recetas_write on public.recetas
  for all to authenticated
  using (public.tiene_rol(array['Gerente', 'Cocinero']))
  with check (public.tiene_rol(array['Gerente', 'Cocinero']));

-- ─── Elaboración ────────────────────────────────────────────────────────────
create policy recetas_producto_select on public.recetas_producto
  for select to authenticated using (public.es_staff());
create policy recetas_producto_write on public.recetas_producto
  for all to authenticated
  using (public.tiene_rol(array['Gerente', 'Cocinero']))
  with check (public.tiene_rol(array['Gerente', 'Cocinero']));

-- Producciones: se crean solo con la función producir()
create policy producciones_select on public.producciones
  for select to authenticated using (public.es_staff());

-- ─── Mesas ──────────────────────────────────────────────────────────────────
create policy mesas_select on public.mesas
  for select to authenticated using (public.es_staff());
create policy mesas_write on public.mesas
  for all to authenticated
  using (public.tiene_rol(array['Gerente']))
  with check (public.tiene_rol(array['Gerente']));

create policy asignaciones_select on public.asignaciones_mesa
  for select to authenticated using (public.es_staff());
create policy asignaciones_write on public.asignaciones_mesa
  for all to authenticated
  using (public.tiene_rol(array['Gerente', 'Mesero']))
  with check (public.tiene_rol(array['Gerente', 'Mesero']));

-- ─── Pedidos: se crean y modifican con funciones RPC ───────────────────────
create policy pedidos_select on public.pedidos
  for select to authenticated using (public.es_staff());
-- Borrar: el Gerente cualquiera sin pago; el resto solo pedidos abiertos
create policy pedidos_delete on public.pedidos
  for delete to authenticated
  using (
    (public.tiene_rol(array['Gerente']) and estado <> 'pagado')
    or (public.tiene_rol(array['Cajero', 'Mesero']) and estado = 'abierto')
  );

create policy detalles_pedido_select on public.detalles_pedido
  for select to authenticated using (public.es_staff());

-- ─── Pagos y tickets: solo lectura, se crean con registrar_pago() ─────────
create policy pagos_select on public.pagos
  for select to authenticated using (public.es_staff());
create policy tickets_select on public.tickets
  for select to authenticated using (public.es_staff());

-- ─── Caja ───────────────────────────────────────────────────────────────────
create policy cajas_select on public.cajas
  for select to authenticated using (public.es_staff());
-- Abrir, cerrar y reabrir van por RPC. Directo solo se edita monto_inicial
-- (ver el grant por columna más abajo).
create policy cajas_update on public.cajas
  for update to authenticated
  using (public.tiene_rol(array['Gerente', 'Cajero']))
  with check (public.tiene_rol(array['Gerente', 'Cajero']));
create policy cajas_delete on public.cajas
  for delete to authenticated
  using (public.tiene_rol(array['Gerente']));

create policy movimientos_select on public.movimientos_caja
  for select to authenticated using (public.es_staff());
-- Movimientos manuales: solo en la caja abierta
create policy movimientos_insert on public.movimientos_caja
  for insert to authenticated
  with check (
    public.tiene_rol(array['Gerente', 'Cajero'])
    and exists (select 1 from public.cajas c where c.id = caja_id and c.activa)
  );
-- Los ingresos que genera un pago no se editan ni se borran a mano
create policy movimientos_update on public.movimientos_caja
  for update to authenticated
  using (public.tiene_rol(array['Gerente', 'Cajero']) and tipo = 'egreso')
  with check (public.tiene_rol(array['Gerente', 'Cajero']) and tipo = 'egreso');
create policy movimientos_delete on public.movimientos_caja
  for delete to authenticated
  using (public.tiene_rol(array['Gerente', 'Cajero']) and tipo = 'egreso');

-- ─── Reservas ───────────────────────────────────────────────────────────────
create policy reservas_select on public.reservas
  for select to authenticated using (public.es_staff());
create policy reservas_write on public.reservas
  for all to authenticated
  using (public.tiene_rol(array['Gerente', 'Cajero']))
  with check (public.tiene_rol(array['Gerente', 'Cajero']));

-- ─── Permisos por columna ───────────────────────────────────────────────────
-- En cajas, desde el cliente solo se puede cambiar monto_inicial.
revoke update on public.cajas from anon, authenticated;
grant update (monto_inicial) on public.cajas to authenticated;

-- Los visitantes sin sesión solo necesitan leer el menú.
revoke insert, update, delete on all tables in schema public from anon;
