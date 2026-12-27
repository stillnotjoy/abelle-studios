create table public.booking_drafts (
  id uuid primary key default gen_random_uuid(),
  form jsonb not null default '{}'::jsonb check (jsonb_typeof(form) = 'object' and octet_length(form::text) <= 65536),
  status text not null default 'DRAFT' check (status in ('DRAFT','CONVERTED','DISCARDED')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.booking_drafts enable row level security;
revoke all on table public.booking_drafts from public, anon, authenticated;
grant select, insert, update, delete on table public.booking_drafts to service_role;
create index booking_drafts_active_updated_idx on public.booking_drafts (updated_at desc) where status='DRAFT';
