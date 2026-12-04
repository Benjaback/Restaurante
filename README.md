# Sistema de Gestión para Restaurantes

Sistema para administrar un restaurante: empleados, turnos, inventario de productos, platos con recetas, elaboración, mesas, pedidos, caja, cobros y reservas.

## Stack

- **Frontend:** React 19 + React Router 7, deploy en Vercel
- **Backend:** [Supabase](https://supabase.com): Postgres, Auth, Storage y Edge Functions
  - La seguridad está en la base de datos (políticas RLS por rol), no en React
  - Las operaciones que tocan varias tablas (pedidos, cobros, caja, producción) son funciones SQL transaccionales

```
frontend/              App React (panel admin + sitio público)
  src/services/api.js  Traduce las llamadas /api/... a consultas de Supabase
supabase/
  migrations/          Tablas, permisos (RLS), funciones y Storage
  functions/empleados  Alta y edición de empleados (crea su usuario de login)
  scripts/             Utilidades (crear accesos de empleados)
```

## Puesta en marcha

Los pasos completos (crear el proyecto de Supabase, aplicar las migraciones,
configurar Auth, importar datos y deploy) están en
**[supabase/README.md](supabase/README.md)**.

Para desarrollar en local, con el proyecto de Supabase ya creado:

```bash
cd frontend
cp .env.example .env.local   # completar REACT_APP_SUPABASE_URL y REACT_APP_SUPABASE_ANON_KEY
npm install
npm start                    # http://localhost:3000
```

## Roles

| Rol | Secciones del panel |
|---|---|
| Gerente | Todas |
| Cajero | Resumen, Pedidos, Reservas, Caja |
| Mesero | Resumen, Pedidos, Mesas |
| Cocinero | Resumen, Menú, Elaboración |

Los permisos de escritura de cada rol están detallados en [supabase/README.md](supabase/README.md#permisos-por-rol).

## Flujo de inventario

```
Producto (con stock) → Plato → Receta (producto + cantidad)
                                   ↓
Pedido → Confirmar (descuenta stock) → Servido → Cobro (pago + ticket + ingreso en caja)
```

- Un producto sin stock se desactiva solo, y con él los platos que lo usan.
- Un plato no se puede reactivar mientras tenga productos inactivos.
- La elaboración convierte insumos en un producto elaborado (por ejemplo, salsa).
