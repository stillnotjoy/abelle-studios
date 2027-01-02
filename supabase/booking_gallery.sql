-- Production only. One private draft per booking and folder, including Trash.
alter table public.client_galleries
  add column booking_id uuid unique references public.manual_bookings(id) on delete set null,
  add column needs_code boolean not null default false,
  add constraint gallery_needs_code_private check (not needs_code or not published),
  add constraint gallery_one_per_folder unique (drive_folder_id);

create function public.link_booking_gallery(booking uuid, folder text)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  b record;
  found_slug text;
begin
  if folder is null or folder !~ '^[A-Za-z0-9_-]{10,160}$' then return null; end if;
  select id, client_name, shoot_date, booking_reference into b
    from public.manual_bookings where id=booking and client_drive_folder_id=folder for update;
  if not found then return null; end if;
  if exists(select 1 from public.manual_bookings where client_drive_folder_id=folder and id<>booking)
    then return null; end if;

  -- Never republish, restore, overwrite a manual gallery, or rotate a code on a retry.
  insert into public.client_galleries
    (slug,booking_id,title,shoot_date,drive_folder_id,access_hash,needs_code,published)
  values (replace(gen_random_uuid()::text,'-',''), b.id,
    left(coalesce(nullif(btrim(b.client_name),''),nullif(b.booking_reference,''),'Private gallery'),120),
    b.shoot_date,folder,repeat('0',64),true,false)
  on conflict do nothing;
  select slug into found_slug from public.client_galleries
    where booking_id=booking and drive_folder_id=folder;
  return found_slug;
end $$;
revoke all on function public.link_booking_gallery(uuid,text) from public,anon,authenticated;
grant execute on function public.link_booking_gallery(uuid,text) to service_role;

create function public.booking_folder_draft()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.client_drive_folder_id is null or new.client_drive_folder_id='' then return new; end if;
  if tg_op='UPDATE' and old.client_drive_folder_id is not distinct from new.client_drive_folder_id then return new; end if;
  begin
    if public.link_booking_gallery(new.id,new.client_drive_folder_id) is null then
      raise warning 'Gallery link requires admin review';
    end if;
  exception when others then
    -- Folder creation must still succeed. Admin can retry from Manage gallery.
    raise warning 'Gallery draft deferred (%)',sqlstate;
  end;
  return new;
end $$;
revoke all on function public.booking_folder_draft() from public,anon,authenticated;
create trigger booking_folder_draft after insert or update of client_drive_folder_id
  on public.manual_bookings for each row execute function public.booking_folder_draft();
