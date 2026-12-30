-- EiderTech Soluciones - endurecimiento para múltiples dinámicas secuenciales
-- Ejecutar en Supabase SQL Editor antes de publicar el backend actualizado.
-- No cambia la estructura de las dinámicas históricas: el historial existente
-- sigue siendo la fuente de datos de eventos cerrados.

-- 1) Evita que una misma referencia de compra se duplique.
CREATE UNIQUE INDEX IF NOT EXISTS compras_referencia_uidx
  ON public.compras (referencia);

-- 2) Evita procesar dos veces el mismo webhook Wompi.
CREATE UNIQUE INDEX IF NOT EXISTS transacciones_wompi_id_uidx
  ON public.transacciones (wompi_id)
  WHERE wompi_id IS NOT NULL;

-- 3) Una referencia corresponde a una sola transacción.
CREATE UNIQUE INDEX IF NOT EXISTS transacciones_referencia_uidx
  ON public.transacciones (referencia);

-- 4) La tabla config necesita una sola fila por clave para que upsert funcione.
CREATE UNIQUE INDEX IF NOT EXISTS config_clave_uidx
  ON public.config (clave);

-- Diagnóstico opcional antes de crear los índices si Supabase informa
-- "could not create unique index".
-- Ejecuta estas consultas para encontrar duplicados:
-- SELECT referencia, COUNT(*) FROM public.compras GROUP BY referencia HAVING COUNT(*) > 1;
-- SELECT wompi_id, COUNT(*) FROM public.transacciones WHERE wompi_id IS NOT NULL GROUP BY wompi_id HAVING COUNT(*) > 1;
-- SELECT referencia, COUNT(*) FROM public.transacciones GROUP BY referencia HAVING COUNT(*) > 1;
-- SELECT clave, COUNT(*) FROM public.config GROUP BY clave HAVING COUNT(*) > 1;

-- 5) Reservas de códigos para transferencias bancarias.
-- Un código reservado queda separado del stock libre mientras el admin valida
-- el comprobante. Al aprobar se convierte en vendido; al rechazar/expirar se libera.
ALTER TABLE public.codigos
  ADD COLUMN IF NOT EXISTS reservado boolean NOT NULL DEFAULT false;

ALTER TABLE public.compras
  ADD COLUMN IF NOT EXISTS reserva_expira_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS soporte_pago_path text NULL,
  ADD COLUMN IF NOT EXISTS soporte_pago_nombre text NULL,
  ADD COLUMN IF NOT EXISTS soporte_pago_tipo text NULL,
  ADD COLUMN IF NOT EXISTS soporte_pago_subido_at timestamptz NULL;

CREATE INDEX IF NOT EXISTS codigos_reserva_idx
  ON public.codigos (reservado, vendido, referencia);

CREATE INDEX IF NOT EXISTS compras_transferencia_expira_idx
  ON public.compras (estado, reserva_expira_at);

-- Bucket privado para comprobantes. Los comprobantes nunca se publican de forma abierta;
-- el backend entrega URLs firmadas solo al administrador autenticado.
INSERT INTO storage.buckets (id, name, public)
VALUES ('comprobantes', 'comprobantes', false)
ON CONFLICT (id) DO UPDATE SET public = false;

-- Reserva atómica: toma exactamente N códigos libres y los bloquea para una
-- referencia de transferencia. FOR UPDATE SKIP LOCKED evita que dos solicitudes
-- simultáneas reciban el mismo código.
CREATE OR REPLACE FUNCTION public.reservar_codigos_transferencia(
  p_referencia text,
  p_cantidad integer
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reservados integer := 0;
BEGIN
  IF p_referencia IS NULL OR length(trim(p_referencia)) = 0 THEN
    RAISE EXCEPTION 'Referencia requerida';
  END IF;
  IF p_cantidad IS NULL OR p_cantidad < 1 THEN
    RAISE EXCEPTION 'Cantidad inválida';
  END IF;

  WITH seleccionados AS (
    SELECT codigo
    FROM public.codigos
    WHERE vendido = false
      AND reservado = false
    ORDER BY random()
    LIMIT p_cantidad
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.codigos c
     SET reservado = true,
         referencia = p_referencia
    FROM seleccionados s
   WHERE c.codigo = s.codigo;

  GET DIAGNOSTICS v_reservados = ROW_COUNT;

  IF v_reservados <> p_cantidad THEN
    UPDATE public.codigos
       SET reservado = false,
           referencia = NULL
     WHERE referencia = p_referencia
       AND reservado = true;
    RETURN 0;
  END IF;

  RETURN v_reservados;
END;
$$;

REVOKE ALL ON FUNCTION public.reservar_codigos_transferencia(text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reservar_codigos_transferencia(text, integer) FROM anon;
REVOKE ALL ON FUNCTION public.reservar_codigos_transferencia(text, integer) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.reservar_codigos_transferencia(text, integer) TO service_role;
