// ════════════════════════════════════════════════════════════════════════════
// Capa de compatibilidad: las pantallas siguen llamando a api('/api/...')
// como cuando existía Django, pero cada ruta se resuelve contra Supabase y
// devuelve los datos con la misma forma que devolvía la API anterior.
//
// La seguridad NO está acá: la dan las políticas RLS y las funciones de
// supabase/migrations. Este archivo solo traduce.
// ════════════════════════════════════════════════════════════════════════════

import { supabase } from './supabase';

// ─── Errores ────────────────────────────────────────────────────────────────

const MENSAJES_RESTRICCION = {
  mesas_numero_key: 'Ya existe una mesa con ese número',
  mesas_numero_positivo: 'El número de mesa debe ser mayor a 0',
  mesas_capacidad_positiva: 'La capacidad debe ser mayor a 0',
  asignaciones_mesa_turno_fecha_key: 'Ya hay una asignación para esa mesa en ese turno y fecha',
  roles_nombre_key: 'Ya existe un rol con ese nombre',
  turnos_nombre_key: 'Ya existe un turno con ese nombre',
  categorias_producto_nombre_key: 'Ya existe una categoría con ese nombre',
  categorias_plato_nombre_key: 'Ya existe una categoría con ese nombre',
  recetas_producto_elaborado_insumo_key: 'Ese insumo ya está en la receta',
  recetas_producto_no_circular: 'Un producto no puede ser insumo de sí mismo',
  recetas_producto_cantidad_positiva: 'La cantidad debe ser mayor a 0',
  productos_stock_no_negativo: 'El stock no puede ser negativo',
  productos_precio_no_negativo: 'El precio de compra no puede ser negativo',
  productos_stock_minimo_no_negativo: 'El stock mínimo no puede ser negativo',
  platos_precio_no_negativo: 'El precio no puede ser negativo',
  movimientos_caja_monto_positivo: 'El monto debe ser mayor a 0',
  cajas_monto_inicial_no_negativo: 'El monto inicial no puede ser negativo',
  reservas_personas_positivas: 'La cantidad de personas debe ser mayor a 0',
  reservas_nombre_no_vacio: 'El nombre del cliente es obligatorio',
  reservas_estado_valido: 'Estado de reserva inválido',
  empleados_dni_activo_key: 'Ya existe un empleado activo con ese DNI',
  empleados_email_activo_key: 'Ya existe un empleado activo con ese email',
  _nombre_no_vacio: 'El nombre es obligatorio',
};

function lanzar(error) {
  const texto = `${error.message || ''} ${error.details || ''}`;
  for (const [restriccion, mensaje] of Object.entries(MENSAJES_RESTRICCION)) {
    if (texto.includes(restriccion)) throw new Error(mensaje);
  }
  switch (error.code) {
    case 'P0001': // raise exception de nuestras funciones: el mensaje ya es para el usuario
      throw new Error(error.message);
    case '23505':
      throw new Error('Ya existe un registro con esos datos');
    case '23503':
      if (/still referenced|todavía/i.test(texto)) {
        throw new Error('No se puede eliminar porque tiene registros asociados. Desactivalo en su lugar.');
      }
      throw new Error('Hace referencia a un registro que no existe');
    case '23514':
      throw new Error('Hay datos inválidos, revisá los campos');
    case '22P02':
    case '22007':
    case '22008':
      throw new Error('Hay un valor con formato inválido');
    case '42501':
      throw new Error('No tenés permisos para esta acción');
    case 'PGRST116':
      throw new Error('No encontrado');
    default:
      throw new Error(error.message || 'Error inesperado');
  }
}

async function q(consulta) {
  const { data, error } = await consulta;
  if (error) lanzar(error);
  return data;
}

// update/delete que no tocan filas = no existe o RLS no lo permite
async function qFila(consulta) {
  const data = await q(consulta);
  if (Array.isArray(data) && data.length === 0) {
    throw new Error('No encontrado o no tenés permisos para modificarlo');
  }
  return Array.isArray(data) ? data[0] : data;
}

const rpc = (fn, args) => q(supabase.rpc(fn, args));

// ─── Utilidades ─────────────────────────────────────────────────────────────

const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const hhmm = (t) => (t ? String(t).slice(0, 5) : t);
const nombreCompleto = (e) => (e ? `${e.nombre} ${e.apellido}`.trim() : null);
const vacioANull = (v) => (v === '' || v === undefined ? null : v);
const recortar = (v) => (typeof v === 'string' ? v.trim() : v);

function elegir(body, campos) {
  const out = {};
  for (const [origen, destino, transformar] of campos) {
    if (origen in body) out[destino || origen] = transformar ? transformar(body[origen]) : body[origen];
  }
  return out;
}

const porCampos = (...campos) => (a, b) => {
  for (const c of campos) {
    const va = c(a);
    const vb = c(b);
    if (va < vb) return -1;
    if (va > vb) return 1;
  }
  return 0;
};

// 'YYYY-MM-DD' → inicio de ese día en la zona horaria local, en ISO
const inicioDelDia = (fecha, sumarDias = 0) => {
  const d = new Date(`${fecha}T00:00:00`);
  d.setDate(d.getDate() + sumarDias);
  return d.toISOString();
};

// ─── Conversión a la forma que devolvía Django ──────────────────────────────

const aRol = (r) => ({
  id: r.id, nombre: r.nombre, descripcion: r.descripcion, activo: r.activo,
  group: r.nombre, fecha_creacion: r.fecha_creacion,
});

const aTurno = (t) => ({
  id: t.id, nombre: t.nombre, hora_inicio: hhmm(t.hora_inicio), hora_fin: hhmm(t.hora_fin), activo: t.activo,
});

const SELECT_EMPLEADO = '*, rol:roles(id, nombre), turno:turnos(id, nombre, hora_inicio, hora_fin)';
const aEmpleado = (e) => ({
  id: e.id,
  nombre: e.nombre,
  apellido: e.apellido,
  dni: e.dni,
  fecha_nacimiento: e.fecha_nacimiento,
  direccion: e.direccion,
  fecha_contratacion: e.fecha_contratacion,
  rol: e.rol ? { id: e.rol.id, nombre: e.rol.nombre } : null,
  turno: e.turno ? aTurno({ ...e.turno, activo: true }) : null,
  telefono: e.telefono,
  email: e.email,
  activo: e.activo,
  fecha_creacion: e.fecha_creacion,
  user: e.user_id ? { id: e.user_id, username: e.email, email: e.email, is_active: e.activo } : null,
});

const aCategoria = (c) => ({ id: c.id, nombre: c.nombre, activo: c.activo });

const SELECT_PRODUCTO = '*, categoria:categorias_producto(id, nombre), elaboraciones:recetas_producto!producto_elaborado_id(id)';
const aProducto = (p) => ({
  id: p.id,
  nombre: p.nombre,
  categoria: p.categoria ? { id: p.categoria.id, nombre: p.categoria.nombre } : null,
  stock: num(p.stock),
  precio_compra: num(p.precio_compra),
  unidad: p.unidad,
  stock_minimo: num(p.stock_minimo),
  activo: p.activo,
  es_elaborado: (p.elaboraciones || []).length > 0,
  fecha_creacion: p.fecha_creacion,
});

const SELECT_PLATO =
  '*, categoria:categorias_plato(id, nombre), recetas(id, producto_id, cantidad, producto:productos(nombre, unidad, precio_compra))';
const aPlato = (p) => {
  const recetas = (p.recetas || []).map((r) => ({
    id: r.id,
    producto_id: r.producto_id,
    producto_nombre: r.producto?.nombre,
    producto_unidad: r.producto?.unidad,
    producto_precio: num(r.producto?.precio_compra),
    cantidad: num(r.cantidad),
  }));
  const costo = recetas.reduce((s, r) => s + (r.producto_precio ? r.cantidad * r.producto_precio : 0), 0);
  return {
    id: p.id,
    nombre: p.nombre,
    precio: num(p.precio),
    costo: costo ? Math.round(costo * 100) / 100 : null,
    categoria: p.categoria ? { id: p.categoria.id, nombre: p.categoria.nombre } : null,
    descripcion: p.descripcion,
    imagen: p.imagen || '',
    activo: p.activo,
    fecha_creacion: p.fecha_creacion,
    recetas,
  };
};

const SELECT_RECETA_PRODUCTO =
  '*, elaborado:productos!producto_elaborado_id(id, nombre, unidad, stock), insumo:productos!producto_insumo_id(id, nombre, unidad, stock)';
const aRecetaProducto = (rp) => ({
  id: rp.id,
  producto_elaborado: rp.producto_elaborado_id,
  producto_elaborado_nombre: rp.elaborado?.nombre,
  producto_insumo: rp.producto_insumo_id,
  producto_insumo_nombre: rp.insumo?.nombre,
  producto_insumo_unidad: rp.insumo?.unidad,
  producto_insumo_stock: num(rp.insumo?.stock),
  cantidad: num(rp.cantidad),
});

const aProduccion = (p) => ({
  id: p.id,
  producto_id: p.producto_id,
  producto_nombre: p.producto?.nombre,
  cantidad: num(p.cantidad),
  fecha: p.fecha,
  descripcion: p.descripcion,
});

const aMesa = (m) => ({ id: m.id, numero: m.numero, capacidad: m.capacidad, activa: m.activa });

const SELECT_ASIGNACION =
  '*, mesa:mesas(numero, capacidad), empleado:empleados(nombre, apellido), turno:turnos(nombre, hora_inicio)';
const aAsignacion = (a) => ({
  id: a.id,
  mesa_id: a.mesa_id,
  mesa_numero: a.mesa?.numero,
  mesa_capacidad: a.mesa?.capacidad,
  empleado_id: a.empleado_id,
  empleado_nombre: nombreCompleto(a.empleado),
  turno_id: a.turno_id,
  turno_nombre: a.turno?.nombre,
  fecha: a.fecha,
});

const SELECT_PEDIDO =
  '*, mesa:mesas(numero), empleado:empleados(nombre, apellido), detalles:detalles_pedido(*, plato:platos(nombre)), pago:pagos(id)';
const aPedido = (p) => ({
  id: p.id,
  mesa_id: p.mesa_id,
  mesa_numero: p.mesa?.numero,
  empleado_id: p.empleado_id,
  empleado_nombre: nombreCompleto(p.empleado),
  estado: p.estado,
  total: num(p.total),
  fecha_creacion: p.fecha_creacion,
  fecha_cierre: p.fecha_cierre,
  detalles: (p.detalles || [])
    .sort((a, b) => a.id - b.id)
    .map((d) => ({
      id: d.id,
      plato_id: d.plato_id,
      plato_nombre: d.plato?.nombre,
      cantidad: d.cantidad,
      precio_unitario: num(d.precio_unitario),
      subtotal: num(d.subtotal),
    })),
});

const aPago = (p) => ({
  id: p.id, pedido_id: p.pedido_id, monto: num(p.monto), metodo: p.metodo, vuelto: num(p.vuelto), fecha: p.fecha,
});

const aMovimiento = (m) => ({
  id: m.id, caja_id: m.caja_id, tipo: m.tipo, monto: num(m.monto),
  referencia: m.referencia, descripcion: m.descripcion, fecha: m.fecha,
});

const SELECT_CAJA =
  '*, apertura:empleados!empleado_apertura_id(nombre, apellido), cierre:empleados!empleado_cierre_id(nombre, apellido), movimientos:movimientos_caja(tipo, monto)';
const aCaja = (c) => {
  const suma = (tipo) => (c.movimientos || []).filter((m) => m.tipo === tipo).reduce((s, m) => s + Number(m.monto), 0);
  return {
    id: c.id,
    empleado_apertura: nombreCompleto(c.apertura),
    empleado_cierre: nombreCompleto(c.cierre),
    fecha_apertura: c.fecha_apertura,
    fecha_cierre: c.fecha_cierre,
    monto_inicial: num(c.monto_inicial),
    monto_final: num(c.monto_final),
    activa: c.activa,
    ingresos: suma('ingreso'),
    egresos: suma('egreso'),
  };
};

const SELECT_RESERVA = '*, mesa:mesas(numero), empleado:empleados(nombre, apellido)';
const aReserva = (r) => ({
  id: r.id,
  nombre_cliente: r.nombre_cliente,
  telefono: r.telefono,
  email: r.email,
  fecha: r.fecha,
  hora: hhmm(r.hora),
  personas: r.personas,
  mesa_id: r.mesa_id,
  mesa_numero: r.mesa?.numero ?? null,
  estado: r.estado,
  empleado_id: r.empleado_id,
  empleado_nombre: nombreCompleto(r.empleado),
  notas: r.notas,
  fecha_creacion: r.fecha_creacion,
});

// ─── Lecturas reutilizadas ──────────────────────────────────────────────────

const leerEmpleado = async (id) => aEmpleado(await q(supabase.from('empleados').select(SELECT_EMPLEADO).eq('id', id).single()));
const leerProducto = async (id) => aProducto(await q(supabase.from('productos').select(SELECT_PRODUCTO).eq('id', id).single()));
const leerPlato = async (id) => aPlato(await q(supabase.from('platos').select(SELECT_PLATO).eq('id', id).single()));
const leerPedido = async (id) => aPedido(await q(supabase.from('pedidos').select(SELECT_PEDIDO).eq('id', id).single()));
const leerAsignacion = async (id) => aAsignacion(await q(supabase.from('asignaciones_mesa').select(SELECT_ASIGNACION).eq('id', id).single()));
const leerReserva = async (id) => aReserva(await q(supabase.from('reservas').select(SELECT_RESERVA).eq('id', id).single()));

async function invocarEmpleados(body) {
  const { data, error } = await supabase.functions.invoke('empleados', { body });
  if (error) {
    let mensaje = error.message;
    try {
      const detalle = await error.context.json();
      mensaje = detalle.error || mensaje;
    } catch { /* respuesta sin JSON */ }
    throw new Error(mensaje);
  }
  return data;
}

// CRUD genérico para tablas simples de categorías
function rutasCategoria(segmento, tabla) {
  return [
    ['GET', new RegExp(`^${segmento}$`), async () =>
      (await q(supabase.from(tabla).select('*').order('nombre'))).map(aCategoria)],
    ['POST', new RegExp(`^${segmento}$`), async ({ body }) =>
      aCategoria(await q(supabase.from(tabla).insert({
        nombre: recortar(body.nombre || ''), activo: body.activo ?? true,
      }).select().single()))],
    ['PATCH', new RegExp(`^${segmento}/(\\d+)$`), async ({ id, body }) =>
      aCategoria(await qFila(supabase.from(tabla).update(elegir(body, [
        ['nombre', null, recortar], ['activo'],
      ])).eq('id', id).select()))],
    ['DELETE', new RegExp(`^${segmento}/(\\d+)$`), async ({ id }) => {
      await qFila(supabase.from(tabla).delete().eq('id', id).select('id'));
      return { deleted: true };
    }],
  ];
}

// ─── Rutas ──────────────────────────────────────────────────────────────────

const RUTAS = [
  // ── Roles ──
  ['GET', /^roles$/, async () =>
    (await q(supabase.from('roles').select('*').eq('activo', true).order('nombre'))).map(aRol)],
  ['POST', /^roles$/, async ({ body }) =>
    aRol(await q(supabase.from('roles').insert({
      nombre: recortar(body.nombre || ''), descripcion: recortar(body.descripcion || ''), activo: body.activo ?? true,
    }).select().single()))],
  ['PATCH', /^roles\/(\d+)$/, async ({ id, body }) =>
    aRol(await qFila(supabase.from('roles').update(elegir(body, [
      ['nombre', null, recortar], ['descripcion', null, recortar], ['activo'],
    ])).eq('id', id).select()))],
  ['DELETE', /^roles\/(\d+)$/, async ({ id }) => {
    await qFila(supabase.from('roles').delete().eq('id', id).select('id'));
    return { deleted: true };
  }],

  // ── Turnos ──
  ['GET', /^turnos$/, async () =>
    (await q(supabase.from('turnos').select('*').order('hora_inicio'))).map(aTurno)],
  ['GET', /^turnos\/(\d+)$/, async ({ id }) =>
    aTurno(await q(supabase.from('turnos').select('*').eq('id', id).single()))],
  ['POST', /^turnos$/, async ({ body }) => {
    if (!recortar(body.nombre || '')) throw new Error('El nombre del turno es obligatorio');
    return aTurno(await q(supabase.from('turnos').insert({
      nombre: recortar(body.nombre), hora_inicio: body.hora_inicio, hora_fin: body.hora_fin, activo: body.activo ?? true,
    }).select().single()));
  }],
  ['PATCH', /^turnos\/(\d+)$/, async ({ id, body }) =>
    aTurno(await qFila(supabase.from('turnos').update(elegir(body, [
      ['nombre', null, recortar], ['hora_inicio'], ['hora_fin'], ['activo'],
    ])).eq('id', id).select()))],
  ['DELETE', /^turnos\/(\d+)$/, async ({ id }) => {
    await qFila(supabase.from('turnos').delete().eq('id', id).select('id'));
    return { deleted: true };
  }],

  // ── Empleados (alta y edición por Edge Function) ──
  ['GET', /^empleados$/, async ({ query }) => {
    let consulta = supabase.from('empleados').select(SELECT_EMPLEADO);
    if (query.rol) consulta = consulta.eq('activo', true);
    let empleados = (await q(consulta)).map(aEmpleado);
    if (query.rol) {
      const rol = query.rol.toLowerCase();
      empleados = empleados.filter((e) => e.rol?.nombre.toLowerCase() === rol);
    }
    return empleados.sort(porCampos((e) => e.rol?.nombre || '', (e) => e.apellido, (e) => e.nombre));
  }],
  ['POST', /^empleados$/, async ({ body }) => {
    const res = await invocarEmpleados({ ...body, accion: 'crear' });
    return { ...(await leerEmpleado(res.id)), user_password: res.user_password, usuario: res.usuario };
  }],
  ['PATCH', /^empleados\/(\d+)$/, async ({ id, body }) => {
    await invocarEmpleados({ ...body, id: Number(id), accion: 'actualizar' });
    return leerEmpleado(id);
  }],
  ['DELETE', /^empleados\/(\d+)$/, async ({ id }) => {
    await qFila(supabase.from('empleados').delete().eq('id', id).select('id'));
    return { deleted: true };
  }],

  // ── Productos ──
  ...rutasCategoria('categorias-producto', 'categorias_producto'),
  ['GET', /^productos$/, async () =>
    (await q(supabase.from('productos').select(SELECT_PRODUCTO).order('nombre'))).map(aProducto)],
  ['POST', /^productos$/, async ({ body }) => {
    const fila = await q(supabase.from('productos').insert({
      nombre: recortar(body.nombre || ''),
      categoria_id: vacioANull(body.categoria_id),
      stock: num(body.stock) ?? 0,
      precio_compra: num(body.precio_compra),
      unidad: body.unidad || 'unidad',
      stock_minimo: num(body.stock_minimo) ?? 0,
      activo: body.activo ?? true,
    }).select('id').single());
    return leerProducto(fila.id);
  }],
  ['PATCH', /^productos\/(\d+)$/, async ({ id, body }) => {
    const cambios = elegir(body, [
      ['nombre', null, recortar],
      ['categoria_id', null, vacioANull],
      ['stock', null, (v) => {
        const n = Number(v);
        if (v === '' || v === null || Number.isNaN(n)) throw new Error('Valor de stock inválido');
        return n;
      }],
      ['precio_compra', null, num],
      ['unidad'],
      ['stock_minimo', null, (v) => num(v) ?? 0],
      ['activo'],
    ]);
    await qFila(supabase.from('productos').update(cambios).eq('id', id).select('id'));
    return leerProducto(id);
  }],
  ['DELETE', /^productos\/(\d+)$/, async ({ id }) => {
    await qFila(supabase.from('productos').delete().eq('id', id).select('id'));
    return { deleted: true };
  }],
  ['GET', /^productos\/(\d+)\/usos$/, async ({ id }) => {
    const usos = await q(supabase.from('recetas')
      .select('cantidad, plato:platos(id, nombre, precio, activo, categoria:categorias_plato(nombre))')
      .eq('producto_id', id));
    return usos.filter((r) => r.plato).map((r) => ({
      id: r.plato.id,
      nombre: r.plato.nombre,
      categoria: r.plato.categoria?.nombre ?? null,
      precio: num(r.plato.precio),
      activo: r.plato.activo,
      cantidad: num(r.cantidad),
    }));
  }],

  // ── Platos ──
  ...rutasCategoria('categorias-plato', 'categorias_plato'),
  ['GET', /^platos$/, async () =>
    (await q(supabase.from('platos').select(SELECT_PLATO).order('nombre'))).map(aPlato)],
  ['POST', /^platos$/, async ({ body }) => leerPlato(await rpc('guardar_plato', { p_plato_id: null, p_datos: body }))],
  ['PATCH', /^platos\/(\d+)$/, async ({ id, body }) =>
    leerPlato(await rpc('guardar_plato', { p_plato_id: Number(id), p_datos: body }))],
  ['DELETE', /^platos\/(\d+)$/, async ({ id }) => {
    await qFila(supabase.from('platos').delete().eq('id', id).select('id'));
    return { deleted: true };
  }],
  ['POST', /^ordenar$/, async ({ body }) =>
    rpc('ordenar_plato', { p_plato_id: Number(body.plato_id), p_cantidad: Number(body.cantidad ?? 1) })],

  // ── Elaboración ──
  ['GET', /^recetas-producto$/, async () => {
    const filas = await q(supabase.from('recetas_producto').select(SELECT_RECETA_PRODUCTO).order('id'));
    const grupos = new Map();
    for (const rp of filas) {
      if (!grupos.has(rp.producto_elaborado_id)) {
        grupos.set(rp.producto_elaborado_id, {
          producto_id: rp.producto_elaborado_id,
          producto_nombre: rp.elaborado?.nombre,
          producto_unidad: rp.elaborado?.unidad,
          producto_stock: num(rp.elaborado?.stock),
          receta: [],
        });
      }
      grupos.get(rp.producto_elaborado_id).receta.push(aRecetaProducto(rp));
    }
    return [...grupos.values()];
  }],
  ['POST', /^recetas-producto$/, async ({ body }) => {
    const elaborado = body.producto_elaborado;
    const insumos = body.insumos || [];
    if (!elaborado || insumos.length === 0) throw new Error('Faltan producto_elaborado o insumos');
    const filas = insumos.map((i) => ({
      producto_elaborado_id: elaborado,
      producto_insumo_id: i.producto_insumo,
      cantidad: Number(i.cantidad),
    }));
    const guardadas = await q(supabase.from('recetas_producto')
      .upsert(filas, { onConflict: 'producto_elaborado_id,producto_insumo_id' })
      .select(SELECT_RECETA_PRODUCTO));
    return { receta: guardadas.map(aRecetaProducto) };
  }],
  ['PATCH', /^recetas-producto\/(\d+)$/, async ({ id, body }) =>
    aRecetaProducto(await qFila(supabase.from('recetas_producto').update(elegir(body, [
      ['cantidad', null, Number], ['producto_insumo', 'producto_insumo_id'],
    ])).eq('id', id).select(SELECT_RECETA_PRODUCTO)))],
  ['DELETE', /^recetas-producto\/(\d+)$/, async ({ id }) => {
    await qFila(supabase.from('recetas_producto').delete().eq('id', id).select('id'));
    return { mensaje: 'Eliminada' };
  }],
  ['GET', /^producciones$/, async () =>
    (await q(supabase.from('producciones').select('*, producto:productos(nombre)')
      .order('fecha', { ascending: false }).limit(100))).map(aProduccion)],
  ['POST', /^producciones$/, async ({ body }) =>
    rpc('producir', {
      p_producto_id: Number(body.producto_id),
      p_cantidad: Number(body.cantidad ?? 1),
      p_descripcion: body.descripcion || '',
    })],

  // ── Mesas ──
  ['GET', /^mesas$/, async () =>
    (await q(supabase.from('mesas').select('*').order('numero'))).map(aMesa)],
  ['POST', /^mesas$/, async ({ body }) => {
    if (body.numero === undefined || body.numero === null || body.numero === '') {
      throw new Error('El número de mesa es obligatorio');
    }
    return aMesa(await q(supabase.from('mesas').insert({
      numero: Number(body.numero), capacidad: Number(body.capacidad ?? 4),
    }).select().single()));
  }],
  ['PATCH', /^mesas\/(\d+)$/, async ({ id, body }) =>
    aMesa(await qFila(supabase.from('mesas').update(elegir(body, [
      ['numero', null, Number], ['capacidad', null, Number], ['activa'],
    ])).eq('id', id).select()))],
  ['DELETE', /^mesas\/(\d+)$/, async ({ id }) => {
    await qFila(supabase.from('mesas').delete().eq('id', id).select('id'));
    return { deleted: true };
  }],

  // ── Asignaciones de mesa ──
  ['GET', /^asignaciones$/, async ({ query }) => {
    let consulta = supabase.from('asignaciones_mesa').select(SELECT_ASIGNACION);
    if (query.fecha) consulta = consulta.eq('fecha', query.fecha);
    if (query.turno_id) consulta = consulta.eq('turno_id', query.turno_id);
    const filas = await q(consulta);
    return filas
      .sort(porCampos((a) => a.fecha, (a) => a.turno?.hora_inicio || '', (a) => a.mesa?.numero ?? 0))
      .map(aAsignacion);
  }],
  ['POST', /^asignaciones$/, async ({ body }) => {
    if (!body.mesa_id || !body.empleado_id || !body.turno_id || !body.fecha) {
      throw new Error('Faltan campos requeridos');
    }
    const fila = await q(supabase.from('asignaciones_mesa').insert({
      mesa_id: body.mesa_id, empleado_id: body.empleado_id, turno_id: body.turno_id, fecha: body.fecha,
    }).select('id').single());
    return leerAsignacion(fila.id);
  }],
  ['PATCH', /^asignaciones\/(\d+)$/, async ({ id, body }) => {
    await qFila(supabase.from('asignaciones_mesa').update(elegir(body, [
      ['empleado_id'], ['turno_id'], ['fecha'],
    ])).eq('id', id).select('id'));
    return leerAsignacion(id);
  }],
  ['DELETE', /^asignaciones\/(\d+)$/, async ({ id }) => {
    await qFila(supabase.from('asignaciones_mesa').delete().eq('id', id).select('id'));
    return { deleted: true };
  }],

  // ── Pedidos ──
  ['GET', /^pedidos$/, async ({ query }) => {
    let consulta = supabase.from('pedidos').select(SELECT_PEDIDO).order('fecha_creacion', { ascending: false });
    if (query.estado) consulta = consulta.eq('estado', query.estado);
    if (query.mesa_id) consulta = consulta.eq('mesa_id', query.mesa_id);
    if (query.pendientes) consulta = consulta.in('estado', ['cerrado', 'servido']);
    let filas = await q(consulta);
    if (query.pendientes) filas = filas.filter((p) => !p.pago || (Array.isArray(p.pago) && p.pago.length === 0));
    return filas.map(aPedido);
  }],
  ['GET', /^pedidos\/(\d+)$/, async ({ id }) => leerPedido(id)],
  ['POST', /^pedidos$/, async ({ body }) =>
    leerPedido(await rpc('crear_pedido', {
      p_mesa_id: Number(body.mesa_id),
      p_detalles: body.detalles || [],
      p_empleado_id: body.empleado_id ? Number(body.empleado_id) : null,
    }))],
  ['PATCH', /^pedidos\/(\d+)$/, async ({ id, body }) =>
    leerPedido(await rpc('actualizar_pedido', {
      p_pedido_id: Number(id),
      p_estado: body.estado ?? null,
      p_detalles: body.detalles ?? null,
    }))],
  ['DELETE', /^pedidos\/(\d+)$/, async ({ id }) => {
    await qFila(supabase.from('pedidos').delete().eq('id', id).select('id'));
    return { deleted: true };
  }],
  ['POST', /^pedidos\/(\d+)\/confirmar$/, async ({ id }) => rpc('confirmar_pedido', { p_pedido_id: Number(id) })],

  // ── Pagos y tickets ──
  ['GET', /^pagos$/, async ({ query }) => {
    let consulta = supabase.from('pagos').select('*').order('fecha', { ascending: false });
    if (query.caja_id) consulta = consulta.eq('caja_id', query.caja_id);
    return (await q(consulta)).map(aPago);
  }],
  ['POST', /^pagos$/, async ({ body }) => {
    if (!body.pedido_id || !body.monto || !body.metodo) throw new Error('pedido_id, monto y metodo son requeridos');
    return rpc('registrar_pago', {
      p_pedido_id: Number(body.pedido_id), p_monto: Number(body.monto), p_metodo: body.metodo,
    });
  }],
  ['GET', /^tickets$/, async ({ query }) => {
    let consulta = supabase.from('tickets')
      .select('*, pedido:pedidos(mesa:mesas(numero), empleado:empleados(nombre, apellido))');
    if (query.pedido_id) consulta = consulta.eq('pedido_id', query.pedido_id);
    return (await q(consulta)).map((t) => ({
      id: t.id,
      pedido_id: t.pedido_id,
      mesa_numero: t.pedido?.mesa?.numero,
      empleado_nombre: nombreCompleto(t.pedido?.empleado),
      total: num(t.total),
      fecha_emision: t.fecha_emision,
    }));
  }],

  // ── Caja ──
  ['GET', /^cajas$/, async ({ query }) => {
    let consulta = supabase.from('cajas').select(SELECT_CAJA).order('fecha_apertura', { ascending: false });
    if (query.desde) consulta = consulta.gte('fecha_apertura', inicioDelDia(query.desde));
    if (query.hasta) consulta = consulta.lt('fecha_apertura', inicioDelDia(query.hasta, 1));
    if (query.estado === 'abierta') consulta = consulta.eq('activa', true);
    if (query.estado === 'cerrada') consulta = consulta.eq('activa', false);
    return (await q(consulta)).map(aCaja);
  }],
  ['POST', /^cajas$/, async ({ body }) =>
    rpc('abrir_caja', {
      p_monto_inicial: Number(body.monto_inicial ?? 0),
      p_empleado_id: body.empleado_id ? Number(body.empleado_id) : null,
    })],
  ['PATCH', /^cajas\/(\d+)$/, async ({ id, body }) => {
    if (body.cerrar === true) {
      return rpc('cerrar_caja', {
        p_caja_id: Number(id),
        p_monto_final: Number(body.monto_final ?? 0),
        p_empleado_id: body.empleado_cierre_id ? Number(body.empleado_cierre_id) : null,
      });
    }
    if (body.cerrar === false) return rpc('reabrir_caja', { p_caja_id: Number(id) });
    const caja = await qFila(supabase.from('cajas')
      .update({ monto_inicial: Number(body.monto_inicial) }).eq('id', id).select('id, monto_inicial, activa'));
    return { id: caja.id, monto_inicial: num(caja.monto_inicial), activa: caja.activa };
  }],
  ['DELETE', /^cajas\/(\d+)$/, async ({ id }) => {
    await qFila(supabase.from('cajas').delete().eq('id', id).select('id'));
    return { deleted: true };
  }],
  ['GET', /^movimientos-caja$/, async ({ query }) => {
    let consulta = supabase.from('movimientos_caja').select('*').order('fecha', { ascending: false });
    if (query.caja_id) consulta = consulta.eq('caja_id', query.caja_id);
    return (await q(consulta)).map(aMovimiento);
  }],
  ['POST', /^movimientos-caja$/, async ({ body }) => {
    if (!body.caja_id || !body.tipo || !body.monto) throw new Error('caja_id, tipo y monto son requeridos');
    if (!['ingreso', 'egreso'].includes(body.tipo)) throw new Error('tipo debe ser "ingreso" o "egreso"');
    const { data: caja } = await supabase.from('cajas').select('activa').eq('id', body.caja_id).maybeSingle();
    if (!caja?.activa) throw new Error('Caja no encontrada o no está activa');
    return aMovimiento(await q(supabase.from('movimientos_caja').insert({
      caja_id: body.caja_id,
      tipo: body.tipo,
      monto: Number(body.monto),
      referencia: body.referencia || '',
      descripcion: body.descripcion || '',
    }).select().single()));
  }],
  ['PATCH', /^movimientos-caja\/(\d+)$/, async ({ id, body }) => {
    if ('monto' in body && (body.monto === null || body.monto === '')) throw new Error('monto inválido');
    return aMovimiento(await qFila(supabase.from('movimientos_caja').update(elegir(body, [
      ['monto', null, Number], ['referencia'], ['descripcion'],
    ])).eq('id', id).select()));
  }],
  ['DELETE', /^movimientos-caja\/(\d+)$/, async ({ id }) => {
    await qFila(supabase.from('movimientos_caja').delete().eq('id', id).select('id'));
    return { deleted: true };
  }],

  // ── Reservas ──
  ['GET', /^reservas$/, async ({ query }) => {
    let consulta = supabase.from('reservas').select(SELECT_RESERVA).order('fecha').order('hora');
    if (query.fecha) consulta = consulta.eq('fecha', query.fecha);
    if (query.estado) consulta = consulta.eq('estado', query.estado);
    return (await q(consulta)).map(aReserva);
  }],
  ['GET', /^reservas\/(\d+)$/, async ({ id }) => leerReserva(id)],
  ['POST', /^reservas$/, async ({ body }) => {
    if (!recortar(body.nombre_cliente || '')) throw new Error('El nombre del cliente es obligatorio');
    if (!body.fecha || !body.hora) throw new Error('Fecha y hora son requeridas');
    if (!/^\d{2}:\d{2}$/.test(body.hora)) throw new Error('Formato de hora inválido, use HH:MM');
    const fila = await q(supabase.from('reservas').insert({
      nombre_cliente: recortar(body.nombre_cliente),
      telefono: body.telefono || '',
      email: body.email || '',
      fecha: body.fecha,
      hora: body.hora,
      personas: Number(body.personas ?? 1),
      mesa_id: vacioANull(body.mesa_id),
      estado: body.estado || 'pendiente',
      empleado_id: vacioANull(body.empleado_id),
      notas: body.notas || '',
    }).select('id').single());
    return leerReserva(fila.id);
  }],
  ['PATCH', /^reservas\/(\d+)$/, async ({ id, body }) => {
    await qFila(supabase.from('reservas').update(elegir(body, [
      ['nombre_cliente', null, recortar], ['telefono'], ['email'], ['fecha'], ['hora'],
      ['personas', null, Number], ['mesa_id', null, vacioANull], ['estado'], ['notas'],
    ])).eq('id', id).select('id'));
    return leerReserva(id);
  }],
  ['DELETE', /^reservas\/(\d+)$/, async ({ id }) => {
    await qFila(supabase.from('reservas').delete().eq('id', id).select('id'));
    return { deleted: true };
  }],
];

// ─── API pública (misma firma que antes) ────────────────────────────────────

export async function api(url, opts = {}) {
  const metodo = (opts.method || 'GET').toUpperCase();
  const u = new URL(url, 'http://local');
  const ruta = u.pathname.replace(/^\/api\//, '').replace(/\/$/, '');
  const query = Object.fromEntries(u.searchParams);
  let body = {};
  if (opts.body) {
    try {
      body = typeof opts.body === 'string' ? JSON.parse(opts.body) : opts.body;
    } catch {
      throw new Error('JSON inválido');
    }
  }

  for (const [m, patron, manejador] of RUTAS) {
    if (m !== metodo) continue;
    const coincide = ruta.match(patron);
    if (coincide) return manejador({ id: coincide[1], query, body });
  }
  throw new Error(`Ruta no soportada: ${metodo} ${url}`);
}

const TIPOS_IMAGEN = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
const MAX_IMAGEN = 5 * 1024 * 1024;

// Antes subía a /api/upload-imagen/; ahora va al bucket "platos" de Storage.
export async function apiUpload(url, formData) {
  const archivo = formData.get('imagen');
  if (!archivo) throw new Error('No se envió ningún archivo');
  const extension = TIPOS_IMAGEN[archivo.type];
  if (!extension) throw new Error('Solo se permiten imágenes JPG, PNG, WEBP o GIF');
  if (archivo.size > MAX_IMAGEN) throw new Error('La imagen no puede superar los 5 MB');

  const nombre = `${crypto.randomUUID().replace(/-/g, '')}.${extension}`;
  const { error } = await supabase.storage.from('platos').upload(nombre, archivo, { contentType: archivo.type });
  if (error) {
    throw new Error(/row-level security|not authorized|unauthorized/i.test(error.message)
      ? 'No tenés permisos para subir imágenes'
      : error.message);
  }
  const { data } = supabase.storage.from('platos').getPublicUrl(nombre);
  return { url: data.publicUrl, nombre };
}

export default api;
