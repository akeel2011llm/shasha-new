-- Private editable annotation layers alongside the flattened PNG.
-- The flattened image stays at screenshot_items.object_path and remains the
-- only object shared recipients can read. When layers exist, the owner also
-- gets a private redacted base PNG at object_path || '/base' plus a validated
-- JSON document of editable marks. Redaction pixels are baked into the base,
-- so the unredacted source is never retained. Owner-only RPCs return layers;
-- table column grants keep layer data and base metadata out of ordinary
-- PostgREST responses for both owners and recipients.
begin;

alter table public.screenshot_items
  add column base_bytes integer,
  add column annotations jsonb;

alter table public.screenshot_items
  add constraint screenshot_layers_pair check ((base_bytes is null) = (annotations is null)),
  add constraint screenshot_base_size check (base_bytes is null or base_bytes between 1 and 5242880),
  add constraint screenshot_annotations_shape check (
    annotations is null or (jsonb_typeof(annotations) = 'object' and octet_length(annotations::text) <= 262144)
  );

-- Keep every non-sensitive list/detail column readable, but not layer data.
revoke select on public.screenshot_items from authenticated;
grant select (id, owner_id, object_path, byte_size, mime_type, status, created_at, expires_at)
  on public.screenshot_items to authenticated;

-- The redacted base PNG is owner-only and follows the same fresh approval,
-- active-state and expiry checks as the flattened image.
create policy screenshot_base_object_read on storage.objects for select to authenticated
 using (bucket_id = 'shasha-media' and exists (
  select 1 from public.screenshot_items i
  where i.object_path || '/base' = storage.objects.name
    and i.owner_id = (select auth.uid()) and (select public.is_approved())
    and i.status = 'active' and (i.expires_at is null or i.expires_at > now())
 ));

-- Reserve a flattened PNG plus its private redacted base and layer document.
-- Quota counts both stored images. Repeated identical requests are idempotent.
create function shasha_private.reserve_layered_screenshot(
  item_id uuid, size_bytes integer, image_type text, base_size integer, layers jsonb
)
returns text language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); existing public.screenshot_items; total bigint; n integer; path text;
begin
  if uid is null or not shasha_private.is_approved() then raise exception 'Forbidden' using errcode = '42501'; end if;
  if item_id is null or size_bytes is null or size_bytes not between 1 and 5242880
    or base_size is null or base_size not between 1 and 5242880
    or image_type is null or image_type not in ('image/png', 'image/jpeg', 'image/webp')
    or layers is null or jsonb_typeof(layers) <> 'object' or octet_length(layers::text) > 262144 then
    raise exception 'Invalid screenshot' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text, 4144));
  select * into existing from public.screenshot_items where id = item_id;
  if found then
    if existing.owner_id = uid and existing.byte_size = size_bytes and existing.mime_type = image_type
      and existing.base_bytes = base_size and existing.annotations = layers
      and (existing.status = 'active' or (existing.status = 'pending' and existing.created_at > now() - interval '20 minutes'))
      and (existing.expires_at is null or existing.expires_at > now()) then
      return existing.object_path;
    end if;
    raise exception 'Unavailable' using errcode = '42501';
  end if;
  select count(*), coalesce(sum(byte_size + coalesce(base_bytes, 0)), 0) into n, total
    from public.screenshot_items where owner_id = uid;
  if n >= 100 or total + size_bytes + base_size > 26214400 then
    raise exception 'Screenshot quota exceeded' using errcode = '54000';
  end if;
  path := uid::text || '/' || item_id::text;
  insert into public.screenshot_items(id, owner_id, object_path, byte_size, mime_type, status, base_bytes, annotations)
    values (item_id, uid, path, size_bytes, image_type, 'pending', base_size, layers);
  return path;
end;
$$;

revoke all on function shasha_private.reserve_layered_screenshot(uuid, integer, text, integer, jsonb) from public, anon, authenticated;
grant execute on function shasha_private.reserve_layered_screenshot(uuid, integer, text, integer, jsonb) to authenticated;

create function public.reserve_layered_screenshot(item_id uuid, size_bytes integer, image_type text, base_size integer, layers jsonb)
returns text language sql security invoker set search_path = '' as $$
  select shasha_private.reserve_layered_screenshot(item_id, size_bytes, image_type, base_size, layers)
$$;

revoke all on function public.reserve_layered_screenshot(uuid, integer, text, integer, jsonb) from public, anon, authenticated;
grant execute on function public.reserve_layered_screenshot(uuid, integer, text, integer, jsonb) to authenticated;

-- Keep the original reservation RPC compatible while charging layered base
-- bytes against the same quota and refusing to reuse a layered row as flat.
create or replace function shasha_private.reserve_screenshot(item_id uuid, size_bytes integer, image_type text)
returns text language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); existing public.screenshot_items; total bigint; n integer; path text;
begin
  if uid is null or not shasha_private.is_approved() then raise exception 'Forbidden' using errcode = '42501'; end if;
  if item_id is null or size_bytes is null or size_bytes not between 1 and 5242880 or image_type not in ('image/png', 'image/jpeg', 'image/webp') then
    raise exception 'Invalid screenshot' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text, 4144));
  select * into existing from public.screenshot_items where id = item_id;
  if found then
    if existing.owner_id = uid and existing.byte_size = size_bytes and existing.mime_type = image_type
      and existing.base_bytes is null and existing.annotations is null
      and (existing.status = 'active' or (existing.status = 'pending' and existing.created_at > now() - interval '20 minutes'))
      and (existing.expires_at is null or existing.expires_at > now()) then
      return existing.object_path;
    end if;
    raise exception 'Unavailable' using errcode = '42501';
  end if;
  select count(*), coalesce(sum(byte_size + coalesce(base_bytes, 0)), 0) into n, total from public.screenshot_items where owner_id = uid;
  if n >= 100 or total + size_bytes > 26214400 then raise exception 'Screenshot quota exceeded' using errcode = '54000'; end if;
  path := uid::text || '/' || item_id::text;
  insert into public.screenshot_items(id, owner_id, object_path, byte_size, mime_type, status) values (item_id, uid, path, size_bytes, image_type, 'pending');
  return path;
end;
$$;

-- Finalization verifies the private base object too whenever the row is layered.
create or replace function shasha_private.finalize_screenshot(item_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null or not shasha_private.is_approved() then raise exception 'Forbidden' using errcode = '42501'; end if;
  update public.screenshot_items i set status = 'active'
  where i.id = item_id and i.owner_id = uid and i.status in ('pending', 'active')
    and (i.expires_at is null or i.expires_at > now())
    and exists(select 1 from storage.objects o where o.bucket_id = 'shasha-media' and o.name = i.object_path
      and (o.metadata->>'size')::bigint = i.byte_size and o.metadata->>'mimetype' = i.mime_type)
    and (i.base_bytes is null or exists(select 1 from storage.objects o where o.bucket_id = 'shasha-media'
      and o.name = i.object_path || '/base' and (o.metadata->>'size')::bigint = i.base_bytes
      and o.metadata->>'mimetype' = 'image/png'));
  return found;
end;
$$;

-- The raw replacement path is only for unlayered images, so it can never leave
-- stale layer metadata beside replacement pixels. Quota still counts base bytes.
create or replace function shasha_private.prepare_screenshot_replace(target uuid, new_size integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); current_size integer; total bigint; n integer;
begin
  if uid is null or not shasha_private.is_approved() then raise exception 'Forbidden' using errcode = '42501'; end if;
  if target is null or new_size is null or new_size not between 1 and 5242880 then
    raise exception 'Invalid screenshot' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text, 4144));
  select byte_size into current_size from public.screenshot_items
    where id = target and owner_id = uid and status = 'active'
      and base_bytes is null and annotations is null
      and (expires_at is null or expires_at > now());
  if not found then return false; end if;
  select count(*), coalesce(sum(byte_size + coalesce(base_bytes, 0)), 0) into n, total
    from public.screenshot_items where owner_id = uid;
  if n < 1 or total - current_size + new_size > 26214400 then return false; end if;
  return true;
end;
$$;

create or replace function shasha_private.finalize_screenshot_replace(target uuid, new_size integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null or not shasha_private.is_approved() then raise exception 'Forbidden' using errcode = '42501'; end if;
  if target is null or new_size is null or new_size not between 1 and 5242880 then
    raise exception 'Invalid screenshot' using errcode = '22023';
  end if;
  update public.screenshot_items i set byte_size = new_size, mime_type = 'image/png'
  where i.id = target and i.owner_id = uid and i.status = 'active'
    and i.base_bytes is null and i.annotations is null
    and (i.expires_at is null or i.expires_at > now())
    and exists(select 1 from storage.objects o where o.bucket_id = 'shasha-media' and o.name = i.object_path
      and (o.metadata->>'size')::bigint = new_size and o.metadata->>'mimetype' = 'image/png');
  return found;
end;
$$;

-- Layered replacement: ownership/active/quota are checked first, both objects
-- are written by the upload service, and metadata changes only after Storage
-- confirms both sizes. Item identity, shares and retention are unchanged.
create function shasha_private.prepare_layered_screenshot_replace(target uuid, new_size integer, base_size integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); current_size integer; current_base integer; total bigint; n integer;
begin
  if uid is null or not shasha_private.is_approved() then raise exception 'Forbidden' using errcode = '42501'; end if;
  if target is null or new_size is null or new_size not between 1 and 5242880
    or base_size is null or base_size not between 1 and 5242880 then
    raise exception 'Invalid screenshot' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text, 4144));
  select byte_size, base_bytes into current_size, current_base from public.screenshot_items
    where id = target and owner_id = uid and status = 'active'
      and (expires_at is null or expires_at > now());
  if not found then return false; end if;
  select count(*), coalesce(sum(byte_size + coalesce(base_bytes, 0)), 0) into n, total
    from public.screenshot_items where owner_id = uid;
  if n < 1 or total - current_size - coalesce(current_base, 0) + new_size + base_size > 26214400 then return false; end if;
  return true;
end;
$$;

revoke all on function shasha_private.prepare_layered_screenshot_replace(uuid, integer, integer) from public, anon, authenticated;
grant execute on function shasha_private.prepare_layered_screenshot_replace(uuid, integer, integer) to authenticated;

create function public.prepare_layered_screenshot_replace(target uuid, new_size integer, base_size integer)
returns boolean language sql stable security invoker set search_path = '' as $$
  select shasha_private.prepare_layered_screenshot_replace(target, new_size, base_size)
$$;

revoke all on function public.prepare_layered_screenshot_replace(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.prepare_layered_screenshot_replace(uuid, integer, integer) to authenticated;

create function shasha_private.finalize_layered_screenshot_replace(target uuid, new_size integer, base_size integer, layers jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null or not shasha_private.is_approved() then raise exception 'Forbidden' using errcode = '42501'; end if;
  if target is null or new_size is null or new_size not between 1 and 5242880
    or base_size is null or base_size not between 1 and 5242880
    or layers is null or jsonb_typeof(layers) <> 'object' or octet_length(layers::text) > 262144 then
    raise exception 'Invalid screenshot' using errcode = '22023';
  end if;
  update public.screenshot_items i set byte_size = new_size, base_bytes = base_size, annotations = layers, mime_type = 'image/png'
  where i.id = target and i.owner_id = uid and i.status = 'active'
    and (i.expires_at is null or i.expires_at > now())
    and exists(select 1 from storage.objects o where o.bucket_id = 'shasha-media' and o.name = i.object_path
      and (o.metadata->>'size')::bigint = new_size and o.metadata->>'mimetype' = 'image/png')
    and exists(select 1 from storage.objects o where o.bucket_id = 'shasha-media' and o.name = i.object_path || '/base'
      and (o.metadata->>'size')::bigint = base_size and o.metadata->>'mimetype' = 'image/png');
  return found;
end;
$$;

revoke all on function shasha_private.finalize_layered_screenshot_replace(uuid, integer, integer, jsonb) from public, anon, authenticated;
grant execute on function shasha_private.finalize_layered_screenshot_replace(uuid, integer, integer, jsonb) to authenticated;

create function public.finalize_layered_screenshot_replace(target uuid, new_size integer, base_size integer, layers jsonb)
returns boolean language sql security invoker set search_path = '' as $$
  select shasha_private.finalize_layered_screenshot_replace(target, new_size, base_size, layers)
$$;

revoke all on function public.finalize_layered_screenshot_replace(uuid, integer, integer, jsonb) from public, anon, authenticated;
grant execute on function public.finalize_layered_screenshot_replace(uuid, integer, integer, jsonb) to authenticated;

-- Owner-only layer fetch. Returns null for missing, expired, unlayered or
-- non-owned rows so callers cannot probe another account's layer state.
create function shasha_private.get_screenshot_layers(target uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if auth.uid() is null or not shasha_private.is_approved() then return null; end if;
  select annotations into result from public.screenshot_items
    where id = target and owner_id = auth.uid() and status = 'active'
      and (expires_at is null or expires_at > now());
  return result;
end;
$$;

revoke all on function shasha_private.get_screenshot_layers(uuid) from public, anon, authenticated;
grant execute on function shasha_private.get_screenshot_layers(uuid) to authenticated;

create function public.get_screenshot_layers(target uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select shasha_private.get_screenshot_layers(target)
$$;

revoke all on function public.get_screenshot_layers(uuid) from public, anon, authenticated;
grant execute on function public.get_screenshot_layers(uuid) to authenticated;

commit;
