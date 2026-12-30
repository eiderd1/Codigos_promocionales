const express = require('express');
const router = express.Router();
const crypto = require('crypto');

const { generarCodigos } = require('../services/codigos');
const { enviarCorreo } = require('../services/correo');
const { enviarWhatsApp } = require('../services/whatsapp');
const { enviarNotifAdmin } = require('../services/notificaciones');
const { emitir } = require('../services/sseNotif');
const supabase = require('../config/supabase');

// Firma de Bold: HMAC-SHA256 (hex) del cuerpo original convertido a Base64.
// En modo pruebas Bold firma con la llave vacía.
function validarFirma(req) {
  const pruebas = process.env.BOLD_TEST_MODE === 'true';
  const secret = pruebas ? '' : process.env.BOLD_SECRET_KEY;
  if (!pruebas && !secret) {
    console.error("❌ BOLD_SECRET_KEY no configurada");
    return false;
  }
  const firma = req.headers['x-bold-signature'];
  if (!firma || !req.rawBody) return false;

  const esperada = crypto.createHmac('sha256', secret)
    .update(req.rawBody.toString('base64'))
    .digest('hex');
  const a = Buffer.from(esperada);
  const b = Buffer.from(String(firma));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function mezclar(array) {
  return [...array].sort(() => Math.random() - 0.5);
}

router.post('/webhook-bold', async (req, res) => {
  try {
    console.log("📩 Evento Bold recibido");
    if (!validarFirma(req)) {
      console.log("❌ Firma inválida");
      return res.sendStatus(401);
    }

    const { type, data } = req.body || {};
    // Un rechazo solo marca compras aún pendientes. Si el cliente reintenta y
    // Bold aprueba la misma referencia, el SALE_APPROVED la entrega igual.
    if (type === 'SALE_REJECTED' && data?.metadata?.reference) {
      const { error } = await supabase
        .from('compras')
        .update({ estado: 'DECLINED' })
        .eq('referencia', data.metadata.reference)
        .eq('estado', 'pendiente');
      if (error) {
        console.error("❌ Error marcando compra rechazada:", error);
        return res.sendStatus(500);
      }
      return res.sendStatus(200);
    }
    if (type !== 'SALE_APPROVED') return res.sendStatus(200);

    const pagoId     = data?.payment_id;
    const referencia = data?.metadata?.reference;
    if (!pagoId || !referencia) return res.sendStatus(200);
    const wompiId = `BOLD-${pagoId}`; // se guarda en la columna wompi_id (ya es UNIQUE)

    console.log("📦 TX:", { id: wompiId, ref: referencia, type });

    // 🔒 Idempotencia: si Bold reenvía el webhook, jamás se generan códigos otra vez.
    const { data: existe, error: errorExiste } = await supabase
      .from('transacciones')
      .select('wompi_id, estado, referencia')
      .eq('wompi_id', wompiId)
      .limit(1);

    if (errorExiste) {
      console.error("❌ Error consultando transacción:", errorExiste);
      return res.sendStatus(500);
    }
    if (existe && existe.length > 0) {
      console.log("⚠️ Webhook ya procesado/registrado:", wompiId);
      return res.sendStatus(200);
    }

    const { data: compra, error: errorCompra } = await supabase
      .from('compras')
      .select('*')
      .eq('referencia', referencia)
      .limit(1)
      .single();

    if (errorCompra || !compra) {
      console.log("⚠️ No se encontró compra para:", referencia);
      return res.sendStatus(200);
    }

    // Si la compra ya fue pagada, no reasignar códigos.
    if (['pagado', 'transferencia_aprobada'].includes(compra.estado)) {
      console.log("⚠️ Compra ya procesada:", referencia);
      return res.sendStatus(200);
    }

    // Validar el importe real contra la compra creada por nuestro servidor.
    const moneda = data.amount?.currency || 'COP';
    if (Number(data.amount?.total) !== Number(compra.monto) || moneda !== 'COP') {
      console.error("❌ Importe/moneda no coincide", {
        referencia, bold: data.amount?.total, esperado: Number(compra.monto), moneda
      });
      return res.sendStatus(400);
    }

    const cantidad = Number(compra.cantidad);
    const email = compra.correo;
    const nombre = compra.nombre || "Cliente";
    const cedula = compra.cedula || "";
    const direccion = compra.direccion || "";
    const telefono = compra.telefono || "";

    // Registrar el evento ANTES de asignar códigos. La columna wompi_id debe
    // tener restricción UNIQUE en Supabase para que esto funcione como cerrojo.
    const { error: errorTxInicial } = await supabase
      .from('transacciones')
      .insert([{
        referencia,
        wompi_id: wompiId,
        estado: "PROCESANDO",
        email,
        cantidad,
        created_at: new Date()
      }]);

    if (errorTxInicial) {
      // Un segundo webhook concurrente normalmente llegará aquí por UNIQUE(wompi_id).
      if (/duplicate|unique/i.test(errorTxInicial.message || '')) return res.sendStatus(200);
      console.error("❌ Error registrando transacción:", errorTxInicial);
      return res.sendStatus(500);
    }

    console.log("📋 Compra validada:", { cantidad, email, nombre, referencia });

    // Bold exige respuesta en máximo 2 segundos: confirmamos ya (el pago quedó
    // registrado) y la entrega de códigos sigue en segundo plano.
    res.sendStatus(200);

    let codigos = [];
    try {
      codigos = await generarCodigos(cantidad, referencia, { nombre, email, telefono });
    } catch (err) {
      console.error("❌ Error generando códigos:", err);
    }

    if (!codigos || codigos.length !== cantidad) {
      await supabase.from('transacciones').update({ estado: 'ERROR_STOCK' }).eq('wompi_id', wompiId);
      console.log("❌ No se pudo asignar el lote completo:", referencia);
      return;
    }

    // Completar la transacción y la compra solo después de tener todos los códigos.
    const { error: errorTx } = await supabase
      .from('transacciones')
      .update({ estado: "APROBADO" })
      .eq('wompi_id', wompiId);
    if (errorTx) {
      console.error("❌ Error finalizando transacción:", errorTx);
      return;
    }

    const codigoDorado = codigos.find(c => c.dorado);
    const compraUpdate = { estado: "pagado" };
    if (codigoDorado?.premioDorado) compraUpdate.premio_dorado = codigoDorado.premioDorado;

    const { error: errorEstado } = await supabase
      .from('compras')
      .update(compraUpdate)
      .eq('referencia', referencia);

    if (errorEstado) {
      console.error("⚠️ Error actualizando estado de compra:", errorEstado);
      return;
    }

    // Los códigos ya quedaron reservados por generarCodigos(). Solo completamos
    // los campos adicionales del comprador.
    const { error: errorDatosCodigos } = await supabase
      .from('codigos')
      .update({ direccion })
      .eq('referencia', referencia);
    if (errorDatosCodigos) console.error("⚠️ Error guardando dirección en códigos:", errorDatosCodigos);

    emitir('nueva-compra', { nombre, cantidad, referencia });

    try {
      await enviarNotifAdmin({
        tipo: 'bold', nombre, correo: email, cedula, telefono,
        cantidad, referencia, monto: compra.monto
      });
    } catch (err) {
      console.error("❌ Error notif admin:", err.message);
    }

    try {
      await enviarCorreo(email, codigos, codigoDorado?.premioDorado || null);
    } catch (err) {
      console.error("❌ Error email:", err.message);
    }

    if (telefono) {
      try {
        await enviarWhatsApp(telefono, nombre, codigos);
      } catch (err) {
        console.error("❌ Error WhatsApp:", err.message);
      }
    }

    console.log("✅ ENTREGA COMPLETA:", referencia);

  } catch (error) {
    console.error("💥 Error webhook:", error);
    if (!res.headersSent) res.sendStatus(500);
  }
});
module.exports = router;