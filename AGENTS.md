# Restaurante — Sistema de Gestión

## Stack
- Backend: **Supabase** (Postgres + Auth + Storage + Edge Functions) — ver supabase/README.md
  - Esquema, RLS y funciones RPC en supabase/migrations/
  - La seguridad está en RLS y en las funciones, nunca solo en React
  - frontend/src/services/api.js traduce las rutas /api/... viejas a Supabase
- Frontend: React 19 + React Router 7 → deploy en Vercel (root: frontend)
- Panel admin con tema negro + naranja

## Estado del proyecto

### Backend (100% funcional)
- [x] Modelos: Restaurant (no, solo 1), AuthToken, Rol, Empleado, CategoriaProducto, Producto, CategoriaPlato, Plato, Receta
- [x] API REST: auth (login/register/logout/me), CRUD roles, empleados, productos, categorías, platos, recetas
- [x] Endpoint /api/ordenar/ consume stock
- [x] Auto-desactivar producto cuando stock <= 0 (en ordenar_view y producto_detail PATCH)
- [x] Auto-desactivar platos cuando un producto de su receta se desactiva (función desactivar_platos_por_producto)
- [x] Validación al reactivar plato: si hay productos inactivos, error "No hay productos disponibles"

### Frontend público
- [x] Navbar con scroll por secciones + auth
- [x] Login / Register
- [x] Inicio (hero estático)
- [x] Menu.jsx — conectado (lee platos activos)
- [x] SobreMi (estático)

### Frontend admin
- [x] AdminLayout con sidebar
- [x] AdminHome (dashboard con datos mockeados)
- [x] AdminEmpleados.jsx — CRUD completo con filtros y paginación
- [x] AdminProductos.jsx — CRUD completo + exportar PDF + ajuste stock + ver usos en platos
- [x] AdminPlatos.jsx — CRUD con recetas, buscador, filtros tipo dropdown, alertas al ordenar, advertencias de stock bajo/productos inactivos
- [x] AdminReservas, AdminMesas, AdminPedidos, AdminCaja, AdminTurnos, AdminElaboracion
- [x] Adminmenu.jsx — ELIMINADO (no se usaba)

### Bugs fixeados
- [x] TypeError en producto_detail PATCH (stock como string) — convertido a Decimal

## Pendientes
1. Crear el proyecto de Supabase, importar los datos y hacer el deploy (pasos en supabase/README.md)
2. Dashboard AdminHome con datos reales
3. Tests automatizados de las funciones SQL (permisos, stock, pagos)

## Deploy
- Frontend (React) → Vercel (root directory: frontend, env: REACT_APP_SUPABASE_URL y REACT_APP_SUPABASE_ANON_KEY)
- Backend → Supabase (migraciones con `supabase db push`, Edge Function `empleados`)

## Multi-tenant (futuro)
- Si más restaurantes quieren usar el sistema, agregar modelo Restaurant con subdominio
- Poner FK restaurant_id en todos los modelos
- Filtrar por restaurant_id en las políticas RLS
- Usar shared DB con restaurant_id (no DB separadas por tenant)
- No implementar ahora, solo cuando haya demanda real

