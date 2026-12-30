# Soporte de pago y reserva de códigos para transferencias

Esta actualización agrega un flujo de transferencia bancaria con comprobante y reserva de stock.

## Flujo del cliente

1. Selecciona la cantidad de códigos.
2. Completa sus datos.
3. Adjunta el comprobante de pago en JPG, PNG o PDF (máximo 5 MB).
4. El servidor crea una referencia `TRF-...` y reserva exactamente la cantidad solicitada.
5. Los códigos reservados dejan de estar disponibles para otras transferencias o compras mientras la solicitud está pendiente.
6. La reserva dura 24 horas. Si vence, los códigos se liberan automáticamente cuando el sistema vuelva a procesar stock.

## Flujo del administrador

En **Admin → Transferencias** aparece:

- referencia
- comprador
- cantidad y monto
- comprobante con enlace privado para verlo
- fecha de vencimiento de la reserva
- estado

El administrador revisa visualmente el comprobante.

### Si el pago es válido

Usa **Aprobar y enviar códigos**. El sistema:

- comprueba que la reserva siga completa;
- convierte los códigos reservados en vendidos;
- registra la transacción;
- marca la transferencia como aprobada;
- envía los códigos por correo y, si está configurado, por WhatsApp.

### Si el pago no es válido

Usa **Rechazar** y registra el motivo. Los códigos reservados se liberan para que puedan ser comprados por otra persona.

## Protección contra sobreasignación

La reserva se realiza mediante una función SQL con bloqueo de filas (`FOR UPDATE SKIP LOCKED`). Esto permite que varias transferencias simultáneas no reciban el mismo código ni superen el stock libre.

Una transferencia pendiente ya no se cuenta como stock libre para otra transferencia.

## Supabase

Ejecutar una vez en **Supabase → SQL Editor**:

`supabase/01_hardening_dinamicas.sql`

El script agrega las columnas de reserva/comprobante, crea el bucket privado `comprobantes` y crea la función atómica de reserva.

## Seguridad del comprobante

- No se publica el archivo directamente.
- Se almacena en el bucket privado `comprobantes`.
- El backend entrega al administrador una URL firmada temporal.
- Se aceptan únicamente PDF/JPG/PNG.
- El servidor verifica la firma básica del archivo y limita el tamaño a 5 MB.
- No se deben guardar credenciales reales en el ZIP.
