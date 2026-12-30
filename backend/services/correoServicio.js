// Correos del servicio técnico (Brevo)
const axios = require('axios');

const ESTADOS = [
  { id: 'creada',           nombre: 'Orden creada',     texto: 'Registramos tu solicitud. Trae o envíanos tu portátil indicando el número de orden.' },
  { id: 'recibido',         nombre: 'Recibido',         texto: 'Ya tenemos tu portátil en nuestro taller.' },
  { id: 'en_mantenimiento', nombre: 'En mantenimiento', texto: 'Estamos trabajando en tu equipo.' },
  { id: 'entrega',          nombre: 'En entrega',       texto: 'El mantenimiento terminó y tu portátil está listo para entregarte. Te contactaremos para coordinar.' },
  { id: 'entregado',        nombre: 'Entregado',        texto: 'Entregamos tu portátil. Gracias por confiar en nosotros.' }
];

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));

async function enviarCorreoEstado(orden, nota = '') {
  if (!process.env.BREVO_API_KEY) throw new Error('BREVO_API_KEY no configurada');
  const actual = ESTADOS.findIndex(e => e.id === orden.estado);
  const estado = ESTADOS[actual];

  const pasos = ESTADOS.map((e, i) => `
    <tr><td style="padding:6px 0;font-size:14px;color:${i <= actual ? '#F6DE9E' : '#8E9AB9'};font-weight:${i === actual ? 'bold' : 'normal'}">
      ${i <= actual ? '&#9679;' : '&#9675;'}&nbsp; ${e.nombre}
    </td></tr>`).join('');

  // El enlace solo se incluye si configuraste SITE_URL en .env
  const base = (process.env.SITE_URL || '').replace(/\/+$/, '');
  const boton = base ? `<p style="margin:24px 0 0"><a href="${esc(base)}/mantenimiento.html?orden=${encodeURIComponent(orden.numero)}#reparacion"
    style="background:#E4BF6B;color:#1A1204;padding:12px 22px;border-radius:10px;font-weight:bold;text-decoration:none">Ver mi reparación</a></p>` : '';

  const htmlContent = `
    <div style="background:#050A18;padding:24px 12px;font-family:Arial,sans-serif;color:#EEF1FA">
      <div style="max-width:480px;margin:auto;background:#0E1A3D;border-radius:16px;padding:28px 24px">
        <p style="margin:0;color:#8E9AB9;font-size:13px">Orden ${esc(orden.numero)} · ${esc(orden.equipo)}</p>
        <h1 style="margin:8px 0 12px;font-size:24px;color:#F6DE9E">${estado.nombre}</h1>
        <p style="margin:0 0 8px;line-height:1.6">Hola ${esc(orden.nombre)}. ${estado.texto}</p>
        ${nota ? `<p style="margin:12px 0;padding:12px;background:#14264F;border-radius:10px;line-height:1.6">${esc(nota)}</p>` : ''}
        <table cellpadding="0" cellspacing="0" style="margin-top:16px">${pasos}</table>
        ${boton}
        <p style="margin:24px 0 0;color:#8E9AB9;font-size:12px">EiderTech Soluciones · infoeidertechsoluciones@gmail.com</p>
      </div>
    </div>`;

  await axios.post('https://api.brevo.com/v3/smtp/email', {
    sender: { name: 'EiderTech Soluciones', email: process.env.BREVO_FROM_EMAIL || 'eidercobo383@gmail.com' },
    to: [{ email: orden.correo }],
    subject: `${estado.nombre} - Orden ${orden.numero}`,
    htmlContent
  }, { headers: { 'api-key': process.env.BREVO_API_KEY }, timeout: 10000 });
}

module.exports = { ESTADOS, enviarCorreoEstado };
