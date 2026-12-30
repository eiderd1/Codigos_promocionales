// Servicio técnico: órdenes de mantenimiento de portátiles
const express = require('express');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const supabase = require('../config/supabase');
const { ESTADOS, enviarCorreoEstado } = require('../services/correoServicio');

const TABLA = 'ordenes_servicio';
const limite = (max, extra = {}) => rateLimit({
  windowMs: 15 * 60 * 1000, limit: max, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Demasiados intentos. Espera unos minutos.' }, ...extra
});

const limpio = (v, max) => String(v ?? '').trim().slice(0, max);
const CORREO_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function nuevoNumero() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sin 0/O ni 1/I
  let s = '';
  for (let i = 0; i < 6; i++) s += abc[crypto.randomInt(abc.length)];
  return `ET-${s}`;
}

async function notificar(orden, nota) {
  try { await enviarCorreoEstado(orden, nota); return true; }
  catch (e) { console.error('❌ Correo de servicio', orden.numero, e.message); return false; }
}

// ── Cliente: crear orden ──
router.post('/servicio/ordenes', limite(5), async (req, res) => {
  const b = req.body || {};
  const datos = {
    nombre: limpio(b.nombre, 80),
    correo: limpio(b.correo, 120).toLowerCase(),
    telefono: limpio(b.telefono, 30),
    equipo: limpio(b.equipo, 80),
    problema: limpio(b.problema, 1000)
  };
  if (Object.values(datos).some(v => !v) || !CORREO_RE.test(datos.correo) || b.acepta !== true) {
    return res.status(400).json({ error: 'Completa todos los campos con un correo válido y acepta el tratamiento de datos.' });
  }
  try {
    const { data, error } = await supabase.from(TABLA).insert({
      ...datos,
      numero: nuevoNumero(),
      historial: [{ estado: 'creada', fecha: new Date().toISOString(), nota: '' }]
    }).select().single();
    if (error) throw error;
    const correoEnviado = await notificar(data);
    res.status(201).json({ numero: data.numero, correoEnviado });
  } catch (e) {
    console.error('❌ Crear orden:', e.message);
    res.status(500).json({ error: 'No pudimos crear la orden. Intenta de nuevo.' });
  }
});

// ── Cliente: consultar (pide número Y correo para que nadie vea órdenes ajenas) ──
router.post('/servicio/consulta', limite(20), async (req, res) => {
  const numero = limpio(req.body?.numero, 12).toUpperCase();
  const correo = limpio(req.body?.correo, 120).toLowerCase();
  const { data, error } = await supabase.from(TABLA)
    .select('numero, equipo, estado, historial')
    .eq('numero', numero).eq('correo', correo).maybeSingle();
  if (error) return res.status(500).json({ error: 'No pudimos consultar. Intenta de nuevo.' });
  if (!data) return res.status(404).json({ error: 'No hay una orden con ese número y correo. Revisa el correo que te enviamos.' });
  res.json(data);
});

// ── Admin ──
function authAdmin(req, res, next) {
  const secret = process.env.ADMIN_SECRET;
  if (!secret || req.headers['x-admin-token'] !== secret) return res.status(401).json({ error: 'No autorizado' });
  next();
}
const limiteAdmin = limite(10, { skipSuccessfulRequests: true });

router.get('/admin/servicio', limiteAdmin, authAdmin, async (req, res) => {
  const { data, error } = await supabase.from(TABLA).select('*').order('creada_en', { ascending: false }).limit(300);
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

router.post('/admin/servicio/:numero/estado', limiteAdmin, authAdmin, async (req, res) => {
  const estado = req.body?.estado;
  const nota = limpio(req.body?.nota, 500);
  if (!ESTADOS.some(e => e.id === estado)) return res.status(400).json({ error: 'Estado no válido' });

  const { data: orden, error } = await supabase.from(TABLA).select('*').eq('numero', req.params.numero).maybeSingle();
  if (error) return res.status(500).json({ error: error.message });
  if (!orden) return res.status(404).json({ error: 'Orden no encontrada' });
  if (orden.estado === estado) return res.status(409).json({ error: 'La orden ya está en ese estado' });

  const ahora = new Date().toISOString();
  // El filtro por estado anterior evita correos duplicados si se hace doble clic
  const { data, error: errUp } = await supabase.from(TABLA)
    .update({ estado, actualizada_en: ahora, historial: [...orden.historial, { estado, fecha: ahora, nota }] })
    .eq('numero', orden.numero).eq('estado', orden.estado)
    .select().maybeSingle();
  if (errUp) return res.status(500).json({ error: errUp.message });
  if (!data) return res.status(409).json({ error: 'La orden cambió mientras la editabas. Actualiza la lista.' });

  res.json({ orden: data, correoEnviado: await notificar(data, nota) });
});

router.post('/admin/servicio/:numero/reenviar', limiteAdmin, authAdmin, async (req, res) => {
  const { data } = await supabase.from(TABLA).select('*').eq('numero', req.params.numero).maybeSingle();
  if (!data) return res.status(404).json({ error: 'Orden no encontrada' });
  const nota = data.historial.at(-1)?.nota || '';
  res.json({ correoEnviado: await notificar(data, nota) });
});

module.exports = router;
