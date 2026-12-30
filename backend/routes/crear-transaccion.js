const express = require('express');
const crypto  = require('crypto');
const router  = express.Router();
const supabase = require('../config/supabase');
const { getPromoActiva } = require('../services/promociones');
const { CONFIG } = require('../services/appState');
const { leerClaveLive } = require('../services/configStore');

// Validación básica de formato de correo
function esCorreoValido(correo) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo);
}

router.post('/crear-transaccion', async (req, res) => {
  try {
    // ── Verificar si las ventas están activas (fuente viva en Supabase) ────
    const ventasActivas = await leerClaveLive('ventas_activas', CONFIG.ventas_activas);
    if (!ventasActivas) {
      return res.status(403).json({
        error: 'Las ventas están temporalmente pausadas. Intenta de nuevo más tarde.'
      });
    }

    const { cliente, cantidad } = req.body;

    // ── Validaciones básicas ──────────────────────────────────
    if (!cliente || !cantidad) {
      return res.status(400).json({ error: "Datos incompletos" });
    }

    if (typeof cliente !== "object" || Array.isArray(cliente)) {
      return res.status(400).json({ error: "Cliente inválido" });
    }

    if (!cliente.nombre || !cliente.correo) {
      return res.status(400).json({ error: "Faltan datos del cliente" });
    }

    if (!esCorreoValido(cliente.correo)) {
      return res.status(400).json({ error: "Correo electrónico inválido" });
    }

    // ── Validar correo registrado en Supabase Auth ────────────
    // Descomenta si quieres exigir que el correo exista en auth.users:
    /*
    const { data: usuarioAuth } = await supabase
      .from('profiles')           // ← cambia por tu tabla de usuarios si usas una
      .select('id')
      .eq('email', cliente.correo)
      .maybeSingle();

    if (!usuarioAuth) {
      return res.status(400).json({ error: "Correo no registrado en el sistema" });
    }
    */

    // ── Precios base (precio por código individual) ───────────
    const precioPorCodigo = await leerClaveLive('precio_codigo', CONFIG.precio_codigo || 3750);

    // ── Validar cantidad: cualquier entero entre 4 y 500 ───────
    const CANTIDAD_MIN = 4;
    const CANTIDAD_MAX = 500;
    const cantidadNum  = Number(cantidad);

    if (
      !Number.isInteger(cantidadNum) ||
      cantidadNum < CANTIDAD_MIN ||
      cantidadNum > CANTIDAD_MAX
    ) {
      return res.status(400).json({
        error: `La cantidad debe ser un número entero entre ${CANTIDAD_MIN} y ${CANTIDAD_MAX}`
      });
    }

    // ── Verificar stock disponible ────────────────────────────
    const { count: disponibles, error: errorStock } = await supabase
      .from('codigos')
      .select('*', { count: 'exact', head: true })
      .eq('vendido', false)
      .eq('reservado', false);

    if (errorStock) {
      console.error("❌ Error consultando stock:", errorStock);
      return res.status(500).json({ error: "Error interno del servidor" });
    }

    if (!disponibles || disponibles < CANTIDAD_MIN) {
      return res.status(400).json({ error: `No hay suficientes códigos disponibles. Mínimo actual: ${CANTIDAD_MIN}.` });
    }

    // ── Ajustar cantidad al stock real ────────────────────────
    // Si el cliente pidió 16 pero solo quedan 9, se cobra por 9.
    // Nunca se reduce por debajo del mínimo de compra.
    const cantidadFinal = Math.min(cantidadNum, disponibles);
    const monto         = cantidadFinal * precioPorCodigo;

    // ── Variables Bold ────────────────────────────────────────
    const API_KEY = process.env.BOLD_IDENTITY_KEY;
    const SECRET  = process.env.BOLD_SECRET_KEY;

    if (!API_KEY || !SECRET) {
      console.error("❌ Faltan variables de entorno BOLD");
      return res.status(500).json({ error: "Configurar BOLD en .env" });
    }

    const referencia = `ACC-${Date.now()}-${crypto.randomInt(10000)}`;
    const currency   = "COP";

    // Bold recibe el monto en pesos (sin centavos)
    const firma = crypto.createHash('sha256')
      .update(`${referencia}${monto}${currency}${SECRET}`).digest('hex');

    // ── Guardar compra con estado "pendiente" ─────────────────
    // El estado cambia a "pagado" solo cuando Bold confirma en el webhook.
    // Si el cliente abandona el pago, queda "pendiente" y nunca recibe códigos.
    const { error: errorCompra } = await supabase
      .from('compras')
      .insert([{
        nombre:    cliente.nombre,
        cedula:    cliente.cedula    || "",
        telefono:  cliente.telefono  || "",
        correo:    cliente.correo,
        direccion: cliente.direccion || "",
        cantidad:  cantidadFinal,
        monto,
        referencia,
        estado:    "pendiente",
        fecha:     new Date()
      }]);

    if (errorCompra) {
      console.error("❌ Error guardando compra:", errorCompra);
      return res.status(500).json({ error: "Error interno del servidor" });
    }

    console.log(`💾 Compra pendiente: ${referencia} | ${cantidadFinal} códigos | $${monto.toLocaleString()}`);

    // Bold solo acepta URL de retorno con https
    const sitio = (process.env.SITE_URL || '').replace(/\/+$/, '');
    const checkout = {
      orderId:            referencia,
      amount:             String(monto),
      currency,
      apiKey:             API_KEY,
      integritySignature: firma,
      description:        `${cantidadFinal} códigos EiderTech`,
      customerData:       JSON.stringify({
        email:          cliente.correo,
        fullName:       cliente.nombre,
        phone:          cliente.telefono || "",
        dialCode:       "+57",
        documentNumber: cliente.cedula || "",
        documentType:   "CC"
      }),
      ...(sitio.startsWith('https://') && { redirectionUrl: `${sitio}/gracias.html` })
    };

    // El frontend usa 'ajustado' para mostrar aviso si se redujo la cantidad
    // Verificar si hay promo activa para informar al frontend
    const promo = await getPromoActiva();

    res.json({
      checkout,
      cantidadFinal,
      cantidadSolicitada: cantidadNum,
      montoTotal:         monto,
      ajustado:           cantidadFinal < cantidadNum,
      promoActiva:        promo ? {
        precioDorado: promo.precio_dorado,
        expiraEn:     promo.expira_en
      } : null
    });

  } catch (error) {
    console.error("❌ Error crear-transaccion:", error);
    res.status(500).json({ error: "Error interno del servidor" });
  }
});

module.exports = router;