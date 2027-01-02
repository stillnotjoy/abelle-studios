-- Production table: apply only after explicit pilot approval. No existing table is modified.
create table if not exists public.client_galleries (
  slug text primary key check (slug ~ '^[a-f0-9]{32}$'),
  title text not null check (char_length(title) between 1 and 120),
  shoot_date date,
  drive_folder_id text not null,
  access_hash text not null check (access_hash ~ '^[a-f0-9]{64}$'),
  session_version uuid not null default gen_random_uuid(),
  published boolean not null default false,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.client_galleries enable row level security;
revoke all on public.client_galleries from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.client_galleries to service_role;
-- No public or authenticated policies: server uses service_role after authorization.

alter table public.client_galleries add column if not exists cover_file_id text;
