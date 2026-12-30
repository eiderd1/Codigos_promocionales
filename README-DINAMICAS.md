# EiderTech Soluciones — backend preparado para múltiples dinámicas

## Qué hace esta versión

La página pública sigue siendo la misma. Las dinámicas se administran desde `Admin.html` y cada dinámica cerrada queda archivada en `eventos_historial` con su configuración, compras, códigos vendidos, ganador y promociones.

### Flujo recomendado

1. Entra a `Admin.html`.
2. En **Dinámica** modifica la dinámica actualmente publicada.
3. En **Eventos → Crear nueva dinámica**, introduce los datos de la siguiente dinámica.
4. El sistema bloquea nuevas ventas mientras realiza el cierre.
5. Antes de cerrar verifica que no existan pagos Bold o transferencias pendientes.
6. Guarda el evento anterior en `eventos_historial`.
7. Reinicia el pool de códigos para la nueva dinámica.
8. Activa las ventas de la nueva dinámica.
9. La página pública `/index.html` lee automáticamente `/api/config`; no se modifica el HTML para cambiar nombre, precio, premio, imagen, fecha o paquetes.

## Seguridad/correcciones incluidas

- Los datos personales de códigos dorados ya no se exponen al público.
- Se añadió `/api/codigos-dorados-publicos` para la página pública.
- Las rutas administrativas quedan protegidas por `x-admin-token`.
- El webhook Bold (`/api/webhook-bold`) exige la firma `x-bold-signature` (llave secreta).
- El webhook valida monto y moneda contra la compra guardada.
- Se registra el webhook antes de asignar códigos para impedir duplicados; requiere el índice UNIQUE de `transacciones.wompi_id` incluido en la migración SQL.
- Una transferencia ya procesada no puede aprobarse otra vez.
- Una compra no recibe un lote parcial: si no se pueden asignar todos los códigos, se revierte la reserva.
- Una dinámica no puede cerrarse mientras existan pagos `pendiente` o `transferencia_pendiente`.
- Al crear una nueva dinámica, las ventas vuelven a quedar activas.
- `/api/config` no inventa una configuración antigua si Supabase falla; responde 503 y la página pública bloquea las compras.
- Se eliminaron valores de precio fijo en los cálculos de notificaciones y se usan los precios guardados en Supabase.
- El ganador publicado debe corresponder a un código existente y vendido en la dinámica activa.

## Migración de Supabase

Ejecuta:

`supabase/01_hardening_dinamicas.sql`

Si un índice UNIQUE no se puede crear porque ya existen duplicados, primero ejecuta las consultas de diagnóstico que están comentadas al final del archivo y corrige los duplicados antes de volver a crear el índice.

## Variables críticas

No publiques las claves reales en el repositorio. En Render/Supabase deben existir al menos:

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `ADMIN_SECRET`
- `BOLD_IDENTITY_KEY`
- `BOLD_SECRET_KEY`
- `BOLD_TEST_MODE` (`false` en producción)
- `SITE_URL` (con https, para volver a `gracias.html`)

Las integraciones de correo/WhatsApp requieren además las variables que ya usaba el proyecto.

## Validación local

El backend de esta entrega pasó `node --check` sobre todos los archivos JavaScript. No se pudo ejecutar una compra real ni un webhook contra Supabase/Bold porque el ZIP recibido no contiene las credenciales ni el entorno de producción.
