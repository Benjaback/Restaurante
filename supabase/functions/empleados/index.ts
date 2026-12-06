// ════════════════════════════════════════════════════════════════════════════
// Edge Function "empleados": alta y edición de empleados.
//
// Reemplaza empleados_list (POST) y empleado_detail (PATCH) de Django.
// Necesita la service role key para crear usuarios de Auth, por eso no puede
// hacerse desde el navegador. Solo la puede usar un Gerente o superusuario.
//
// Body:
//   { "accion": "crear", ...campos }            → crea empleado + usuario
//   { "accion": "actualizar", "id": 5, ...campos } → edita (solo los campos enviados)
//
// Deploy: supabase functions deploy empleados
// ════════════════════════════════════════════════════════════════════════════

import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });

class ErrorValidacion extends Error {}

// ─── Validaciones (las mismas que tenía Django) ─────────────────────────────

const SECUENCIALES = ['12345678', '87654321', '123456789', '987654321', '1234567', '7654321'];

function validarDni(dni: string): string | null {
  if (!dni) return 'El DNI es obligatorio';
  if (!/^\d+$/.test(dni)) return 'El DNI debe contener solo números';
  if (dni.length < 6 || dni.length > 9) return 'El DNI debe tener entre 6 y 9 dígitos';
  if (new Set(dni).size === 1) return 'El DNI no puede ser todos dígitos repetidos';
  if (SECUENCIALES.includes(dni)) return 'El DNI no puede ser secuencial';
  return null;
}

function validarFechaNacimiento(valor: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valor) || Number.isNaN(Date.parse(valor))) {
    return 'La fecha de nacimiento no es válida';
  }
  const hoy = new Date().toISOString().slice(0, 10);
  if (valor > hoy) return 'La fecha de nacimiento no puede ser posterior a hoy';
  return null;
}

function validarTelefono(valor: string): string | null {
  if (!valor) return null;
  const limpio = valor.replace(/[\s\-()+]/g, '');
  if (!/^\d+$/.test(limpio)) return 'El teléfono debe contener solo números';
  if (limpio.length < 7) return 'El teléfono es demasiado corto';
  if (limpio.length > 15) return 'El teléfono es demasiado largo';
  return null;
}

const emailValido = (email: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email);

function fechaValida(valor: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(valor) && !Number.isNaN(Date.parse(valor));
}

function generarPassword(largo = 12) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(largo));
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

const texto = (v: unknown) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim());

// ─── Acciones ───────────────────────────────────────────────────────────────

async function crear(admin: SupabaseClient, p: Record<string, unknown>) {
  const nombre = texto(p.nombre);
  const apellido = texto(p.apellido);
  const dni = texto(p.dni);
  const email = texto(p.email).toLowerCase();
  const telefono = texto(p.telefono);
  const direccion = texto(p.direccion);
  const fechaNacimiento = texto(p.fecha_nacimiento);
  const fechaContratacion = texto(p.fecha_contratacion);
  const rolId = Number(p.rol_id);
  const turnoId = Number(p.turno_id);

  if (!rolId) throw new ErrorValidacion('Rol no encontrado');
  if (!nombre) throw new ErrorValidacion('El nombre es obligatorio');
  if (!apellido) throw new ErrorValidacion('El apellido es obligatorio');
  const errDni = validarDni(dni);
  if (errDni) throw new ErrorValidacion(errDni);
  if (!email) throw new ErrorValidacion('El email es obligatorio');
  if (!emailValido(email)) throw new ErrorValidacion('El email no es válido');
  if (!fechaNacimiento) throw new ErrorValidacion('La fecha de nacimiento es obligatoria');
  const errFecha = validarFechaNacimiento(fechaNacimiento);
  if (errFecha) throw new ErrorValidacion(errFecha);
  if (!fechaContratacion) throw new ErrorValidacion('La fecha de contratación es obligatoria');
  if (!fechaValida(fechaContratacion)) throw new ErrorValidacion('La fecha de contratación no es válida');
  const errTel = validarTelefono(telefono);
  if (errTel) throw new ErrorValidacion(errTel);
  if (!direccion) throw new ErrorValidacion('La dirección es obligatoria');
  if (!turnoId) throw new ErrorValidacion('El turno es obligatorio');

  const { data: rol } = await admin.from('roles').select('id').eq('id', rolId).maybeSingle();
  if (!rol) throw new ErrorValidacion('Rol no encontrado');
  const { data: turno } = await admin.from('turnos').select('id').eq('id', turnoId).maybeSingle();
  if (!turno) throw new ErrorValidacion('Turno no encontrado');

  const { data: mismoDni } = await admin.from('empleados').select('id, activo, user_id').eq('dni', dni).maybeSingle();
  if (mismoDni?.activo) throw new ErrorValidacion(`Ya existe un empleado activo con DNI ${dni}`);

  const { data: mismoEmail } = await admin
    .from('empleados').select('id').ilike('email', email).eq('activo', true).maybeSingle();
  if (mismoEmail) throw new ErrorValidacion(`Ya existe un empleado activo con email ${email}`);

  // Usuario de Auth: se reutiliza si el empleado inactivo ya tenía uno
  const password = generarPassword();
  let userId: string | null = mismoDni?.user_id ?? null;
  if (userId) {
    const { error } = await admin.auth.admin.updateUserById(userId, {
      email, password, email_confirm: true, ban_duration: 'none',
    });
    if (error) throw new ErrorValidacion(`No se pudo reactivar el usuario: ${error.message}`);
  } else {
    const { data, error } = await admin.auth.admin.createUser({
      email, password, email_confirm: true,
      user_metadata: { username: dni },
    });
    if (error) {
      const yaExiste = /already|registered|exists/i.test(error.message);
      throw new ErrorValidacion(yaExiste
        ? `Ya hay un usuario registrado con el email ${email}`
        : `No se pudo crear el usuario: ${error.message}`);
    }
    userId = data.user.id;
  }

  const fila = {
    nombre, apellido, dni, email, telefono, direccion,
    fecha_nacimiento: fechaNacimiento,
    fecha_contratacion: fechaContratacion,
    rol_id: rolId,
    turno_id: turnoId,
    activo: true,
    user_id: userId,
  };

  const { data: empleado, error } = mismoDni
    ? await admin.from('empleados').update(fila).eq('id', mismoDni.id).select('id').single()
    : await admin.from('empleados').insert(fila).select('id').single();

  if (error) {
    // No dejar un usuario de Auth huérfano si falló el alta del empleado
    if (!mismoDni?.user_id && userId) await admin.auth.admin.deleteUser(userId);
    throw new ErrorValidacion(error.message);
  }

  return { id: empleado.id, user_password: password, usuario: email };
}

async function actualizar(admin: SupabaseClient, p: Record<string, unknown>) {
  const id = Number(p.id);
  const { data: actual } = await admin.from('empleados').select('*').eq('id', id).maybeSingle();
  if (!actual) throw new ErrorValidacion('Empleado no encontrado');

  const cambios: Record<string, unknown> = {};

  if ('nombre' in p) {
    const nombre = texto(p.nombre);
    if (!nombre) throw new ErrorValidacion('El nombre no puede estar vacío');
    cambios.nombre = nombre;
  }
  if ('apellido' in p) cambios.apellido = texto(p.apellido);
  if ('dni' in p) {
    const dni = texto(p.dni);
    const err = validarDni(dni);
    if (err) throw new ErrorValidacion(err);
    const { data: otro } = await admin
      .from('empleados').select('id').eq('dni', dni).eq('activo', true).neq('id', id).maybeSingle();
    if (otro) throw new ErrorValidacion(`Ya existe otro empleado activo con DNI ${dni}`);
    cambios.dni = dni;
  }
  if ('fecha_nacimiento' in p) {
    const v = texto(p.fecha_nacimiento);
    if (v) {
      const err = validarFechaNacimiento(v);
      if (err) throw new ErrorValidacion(err);
    }
    cambios.fecha_nacimiento = v || null;
  }
  if ('fecha_contratacion' in p) {
    const v = texto(p.fecha_contratacion);
    if (v && !fechaValida(v)) throw new ErrorValidacion('La fecha de contratación no es válida');
    cambios.fecha_contratacion = v || null;
  }
  if ('direccion' in p) cambios.direccion = texto(p.direccion);
  if ('rol_id' in p) {
    const { data: rol } = await admin.from('roles').select('id').eq('id', Number(p.rol_id)).maybeSingle();
    if (!rol) throw new ErrorValidacion('Rol no encontrado');
    cambios.rol_id = rol.id;
  }
  if ('turno_id' in p) {
    const tid = p.turno_id;
    if (tid === null || tid === '') {
      cambios.turno_id = null;
    } else {
      const { data: turno } = await admin.from('turnos').select('id').eq('id', Number(tid)).maybeSingle();
      if (!turno) throw new ErrorValidacion('Turno no encontrado');
      cambios.turno_id = turno.id;
    }
  }
  if ('telefono' in p) {
    const tel = texto(p.telefono);
    const err = validarTelefono(tel);
    if (err) throw new ErrorValidacion(err);
    cambios.telefono = tel;
  }
  if ('email' in p) {
    const email = texto(p.email).toLowerCase();
    if (email) {
      if (!emailValido(email)) throw new ErrorValidacion('El email no es válido');
      const { data: otro } = await admin
        .from('empleados').select('id').ilike('email', email).eq('activo', true).neq('id', id).maybeSingle();
      if (otro) throw new ErrorValidacion(`Ya existe otro empleado activo con email ${email}`);
    }
    cambios.email = email;
  }
  if ('activo' in p) cambios.activo = Boolean(p.activo);

  // Sincronizar el usuario de Auth (email, contraseña, bloqueo si se desactiva)
  if (actual.user_id) {
    const authCambios: Record<string, unknown> = {};
    if (cambios.email && cambios.email !== actual.email) {
      authCambios.email = cambios.email;
      authCambios.email_confirm = true;
    }
    if ('password' in p && texto(p.password)) {
      const pw = texto(p.password);
      if (pw.length < 8) throw new ErrorValidacion('La contraseña debe tener al menos 8 caracteres');
      authCambios.password = pw;
    }
    if ('activo' in cambios && cambios.activo !== actual.activo) {
      // Un empleado inactivo no puede iniciar sesión
      authCambios.ban_duration = cambios.activo ? 'none' : '876000h';
    }
    if (Object.keys(authCambios).length > 0) {
      const { error } = await admin.auth.admin.updateUserById(actual.user_id, authCambios);
      if (error) throw new ErrorValidacion(`No se pudo actualizar el usuario: ${error.message}`);
    }
  }

  if (Object.keys(cambios).length > 0) {
    const { error } = await admin.from('empleados').update(cambios).eq('id', id);
    if (error) throw new ErrorValidacion(error.message);
  }

  return { id };
}

// ─── Handler ────────────────────────────────────────────────────────────────

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

  // Quién llama: se valida su token y se revisan sus permisos directo en la base
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: auth, error: errAuth } = await admin.auth.getUser(token);
  if (errAuth || !auth?.user) return json({ error: 'Sesión inválida, volvé a iniciar sesión' }, 401);

  const [{ data: perfil }, { data: emp }] = await Promise.all([
    admin.from('perfiles').select('is_superuser').eq('id', auth.user.id).maybeSingle(),
    admin.from('empleados').select('activo, rol:roles(nombre)').eq('user_id', auth.user.id).maybeSingle(),
  ]);
  const esSuperusuario = perfil?.is_superuser === true;
  // deno-lint-ignore no-explicit-any
  const esGerente = emp?.activo === true && (emp.rol as any)?.nombre === 'Gerente';
  if (!esSuperusuario && !esGerente) {
    return json({ error: 'Solo un Gerente o el superusuario pueden gestionar empleados' }, 403);
  }

  let payload: Record<string, unknown>;
  try {
    payload = await req.json();
  } catch {
    return json({ error: 'JSON inválido' }, 400);
  }

  try {
    if (payload.accion === 'crear') return json(await crear(admin, payload), 201);
    if (payload.accion === 'actualizar') return json(await actualizar(admin, payload));
    return json({ error: 'Acción desconocida' }, 400);
  } catch (e) {
    if (e instanceof ErrorValidacion) return json({ error: e.message }, 400);
    console.error(e);
    return json({ error: 'Error interno al gestionar el empleado' }, 500);
  }
});
