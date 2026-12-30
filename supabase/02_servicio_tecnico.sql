-- Servicio técnico (mantenimiento de portátiles).
-- Ejecutar UNA vez en Supabase → SQL Editor antes de publicar.
create table if not exists public.ordenes_servicio (
  id             bigint generated always as identity primary key,
  numero         text not null unique,
  nombre         text not null,
  correo         text not null,
  telefono       text not null,
  equipo         text not null,
  problema       text not null,
  estado         text not null default 'creada'
                 check (estado in ('creada','recibido','en_mantenimiento','entrega','entregado')),
  historial      jsonb not null default '[]'::jsonb,
  creada_en      timestamptz not null default now(),
  actualizada_en timestamptz not null default now()
);

-- Sin políticas: solo el backend (service role) puede leer o escribir.
alter table public.ordenes_servicio enable row level security;
