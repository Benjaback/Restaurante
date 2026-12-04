# Backend en Supabase

El backend es Supabase: React se conecta directo, y la seguridad y la lógica de
negocio están en la base de datos. (Antes era Django + MySQL; se eliminó.)

| Qué | Dónde |
|---|---|
| Tablas | `migrations/…01_esquema.sql` |
| Usuarios y helpers de permisos | `migrations/…02_auth_y_permisos.sql` |
| Permisos por rol (RLS) | `migrations/…03_rls.sql` |
| Pedidos, cobros, caja, producción, ordenar | `migrations/…04_funciones.sql` (funciones RPC transaccionales) |
| Imágenes de platos y roles base | `migrations/…05_storage_y_datos_iniciales.sql` |
| Alta/edición de empleados | Edge Function `functions/empleados` |
| Cliente | `frontend/src/services/api.js` traduce cada `/api/...` a Supabase |

---|---|
| `api/models.py` | `migrations/…01_esquema.sql` |
| `token_required` / `rol_required` | `migrations/…02_auth_y_permisos.sql` + `…03_rls.sql` |
| `ordenar`, pedidos, pagos, caja, producción | `migrations/…04_funciones.sql` (funciones RPC transaccionales) |
| `upload-imagen` + `media/` | Storage, bucket `platos` (`…05_storage_y_datos_iniciales.sql`) |
| Alta/edición de empleados | Edge Function `functions/empleados` |
| `frontend/src/services/api.js` | Mismo archivo, ahora traduce cada `/api/...` a Supabase |

Las pantallas del panel no cambiaron: siguen llamando a `api('/api/...')`.

---

## Puesta en marcha

### 1. Crear el proyecto
En [supabase.com](https://supabase.com) → **New project**. Anotá la contraseña de la base.

### 2. Crear las tablas, permisos y funciones
Con la CLI (desde la raíz del repo):

```bash
npx supabase login
npx supabase init          # solo la primera vez; no toca supabase/migrations
npx supabase link --project-ref TU-PROJECT-REF
npx supabase db push
```

Sin CLI: en el **SQL Editor** de Supabase pegá y ejecutá los 5 archivos de
`supabase/migrations/` **en orden**.

### 3. Subir la Edge Function de empleados
```bash
npx supabase functions deploy empleados
```

### 4. Configurar Auth
En **Authentication → URL Configuration**:
- **Site URL**: la URL de Vercel (o `http://localhost:3000` mientras probás).
- **Redirect URLs**: agregá `http://localhost:3000` y la URL de Vercel.

En **Authentication → Sign In / Providers → Email**, decidí si los clientes
que se registran tienen que confirmar su email (viene activado). A los empleados
se les confirma solo.

### 5. Conectar el frontend
```bash
cd frontend
cp .env.example .env.local   # y completá URL y anon key (Project Settings → API)
npm install
npm start
```

### 6. Importar los datos que había en MySQL
Antes de borrar Django se exportó todo a
`../respaldo-restaurante-django/datos_migrados.sql` (fuera del repo: tiene datos
personales de los empleados).

1. Abrí ese archivo y reemplazá `TU-PROYECTO` por el ID de tu proyecto
   (aparece en las URLs de las imágenes de los platos).
2. Ejecutalo en el SQL Editor. **Reemplaza** lo que haya en las tablas.
3. Subí las imágenes de `../respaldo-restaurante-django/imagenes_platos/` al
   bucket **platos** (Storage → platos → Upload), sin cambiarles el nombre.

### 7. Darles acceso a los empleados
Las contraseñas de Django no se pueden migrar. Este script crea un usuario con
contraseña temporal para cada empleado activo con email:

```bash
SUPABASE_URL=https://TU-PROYECTO.supabase.co \
SUPABASE_SERVICE_ROLE_KEY=tu-service-role-key \
node supabase/scripts/crear-accesos.mjs
```

La **service role key** salta todas las reglas: nunca va en el frontend ni en git.

### 8. Tu usuario administrador
Registrate en `/register` y después, en el SQL Editor:

```sql
update public.perfiles set is_superuser = true where email = 'tu@email.com';
```

(O usá tu cuenta de empleado con rol Gerente.)

### 9. Deploy en Vercel
- **Root Directory**: `frontend`
- **Environment Variables**: `REACT_APP_SUPABASE_URL` y `REACT_APP_SUPABASE_ANON_KEY`
- `frontend/vercel.json` ya redirige todas las rutas a React Router.

---

## Permisos por rol

Los mismos roles que usa el menú del panel (`AdminLayout.jsx`):

| Sección | Puede escribir |
|---|---|
| Empleados, roles, turnos, mesas | Gerente |
| Productos, platos, recetas, elaboración | Gerente, Cocinero |
| Pedidos y cobros | Gerente, Cajero, Mesero |
| Caja y movimientos | Gerente, Cajero |
| Reservas | Gerente, Cajero |
| Asignación de mesas | Gerente, Mesero |

Cualquier empleado activo puede leer. Un usuario registrado que no es empleado
solo ve el menú público. El superusuario (`perfiles.is_superuser`) puede todo.

Para cambiar un permiso, editá la política en `migrations/…03_rls.sql` (o la
lista de roles en la función de `…04_funciones.sql`) y creá una migración nueva.

---

## Qué cambia en el comportamiento

- **Login con email** en vez de usuario o DNI.
- **Cobros**: el monto no puede ser menor al total; con tarjeta o transferencia
  tiene que ser igual al total. El vuelto lo calcula el servidor y a la caja
  entra el total del pedido (antes entraba lo que entregaba el cliente).
- **Pedidos**: no se pueden marcar como pagados sin registrar el pago, ni pasar
  a "servido" sin confirmarlos (que es cuando se descuenta el stock). Los platos
  solo se cambian mientras el pedido está abierto.
- **Borrados**: no se puede borrar una mesa, empleado o plato que tenga ventas
  (antes se borraban en cascada con todo su historial). Se desactiva.
- **Caja**: los ingresos generados por cobros no se editan ni se borran a mano.
- **Alta de empleado**: ya no se envía la contraseña por email; se muestra en
  pantalla como antes.
- Todo lo que toca varias tablas corre en una transacción, y el stock se
  bloquea mientras se descuenta: dos pedidos simultáneos no lo dejan negativo.
