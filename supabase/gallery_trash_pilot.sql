-- Preview only. No Drive access or foreign keys to other studio records.
create extension if not exists pg_cron;
alter table public.client_galleries_pilot
  add column deleted_at timestamptz,
  add constraint gallery_pilot_trash_private check (deleted_at is null or not published);
create index gallery_pilot_cleanup on public.client_galleries_pilot(deleted_at) where deleted_at is not null;

-- Match the exact trash entries that were confirmed. A stale selection rolls back the batch.
create function public.client_galleries_pilot_trash(operation text, items jsonb)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  affected integer;
  expected integer := jsonb_array_length(items);
begin
  if expected is null or expected < 1 then raise exception 'Empty selection'; end if;
  if operation = 'trash' then
    update public.client_galleries_pilot g
       set deleted_at = statement_timestamp(), published = false, session_version = gen_random_uuid()
      from jsonb_to_recordset(items) as i(slug text, deleted_at timestamptz)
     where g.slug = i.slug and g.deleted_at is null and i.deleted_at is null;
  elsif operation = 'restore' then
    update public.client_galleries_pilot g
       set deleted_at = null, published = false, session_version = gen_random_uuid()
      from jsonb_to_recordset(items) as i(slug text, deleted_at timestamptz)
     where g.slug = i.slug and g.deleted_at = i.deleted_at
       and g.deleted_at > statement_timestamp() - interval '720 hours';
  elsif operation = 'purge' then
    delete from public.client_galleries_pilot g
     using jsonb_to_recordset(items) as i(slug text, deleted_at timestamptz)
     where g.slug = i.slug and g.deleted_at = i.deleted_at;
  else raise exception 'Unknown operation';
  end if;
  get diagnostics affected = row_count;
  if affected <> expected then raise exception 'Selection changed'; end if;
  return affected;
end $$;
revoke all on function public.client_galleries_pilot_trash(text,jsonb) from public, anon, authenticated;
grant execute on function public.client_galleries_pilot_trash(text,jsonb) to service_role;

select cron.schedule('gallery-pilot-trash-cleanup','17 * * * *',
  $$delete from public.client_galleries_pilot where deleted_at <= now() - interval '720 hours'$$);
