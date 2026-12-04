// ════════════════════════════════════════════════════════════════════════════
// Crea usuarios de Supabase Auth para los empleados importados de MySQL.
//
// Las contraseñas de Django no se pueden migrar (otro formato de hash), así que
// a cada empleado activo con email y sin usuario se le crea uno con una
// contraseña temporal, que se muestra al final para pasársela.
//
// Uso (desde la raíz del repo):
//   SUPABASE_URL=https://TU-PROYECTO.supabase.co \
//   SUPABASE_SERVICE_ROLE_KEY=tu-service-role-key \
//   node supabase/scripts/crear-accesos.mjs
//
// La service role key salta todas las reglas de seguridad: no la pegues en el
// frontend ni la subas a git. Está en Supabase → Project Settings → API.
// ════════════════════════════════════════════════════════════════════════════

import { createRequire } from 'node:module';

// Usa el supabase-js ya instalado en frontend/
const require = createRequire(new URL('../../frontend/package.json', import.meta.url));
const { createClient } = require('@supabase/supabase-js');

const url = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) {
  console.error('Faltan SUPABASE_URL y/o SUPABASE_SERVICE_ROLE_KEY');
  process.exit(1);
}

const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

function generarPassword(largo = 12) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(largo));
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

const { data: empleados, error } = await admin
  .from('empleados')
  .select('id, nombre, apellido, dni, email, rol:roles(nombre)')
  .eq('activo', true)
  .is('user_id', null)
  .order('id');

if (error) {
  console.error('No se pudieron leer los empleados:', error.message);
  process.exit(1);
}

if (empleados.length === 0) {
  console.log('No hay empleados activos sin usuario.');
  process.exit(0);
}

const creados = [];
for (const e of empleados) {
  const nombre = `${e.nombre} ${e.apellido}`.trim();
  if (!e.email) {
    console.warn(`- ${nombre}: no tiene email, se saltea (cargalo desde el panel y volvé a correr esto)`);
    continue;
  }
  const password = generarPassword();
  const { data, error: errCrear } = await admin.auth.admin.createUser({
    email: e.email,
    password,
    email_confirm: true,
    user_metadata: { username: e.dni || e.email },
  });
  if (errCrear) {
    console.warn(`- ${nombre} <${e.email}>: no se pudo crear (${errCrear.message})`);
    continue;
  }
  const { error: errVincular } = await admin.from('empleados').update({ user_id: data.user.id }).eq('id', e.id);
  if (errVincular) {
    console.warn(`- ${nombre}: usuario creado pero no se pudo vincular (${errVincular.message})`);
    continue;
  }
  creados.push({ empleado: nombre, rol: e.rol?.nombre, email: e.email, password });
}

if (creados.length > 0) {
  console.log("\nAccesos creados (pasáselos a cada empleado):\n");
  console.table(creados);
}
