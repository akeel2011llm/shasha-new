-- One-copy layered screenshots, unified editable sharing and larger pilot
-- quotas. Layered rows store only the private redacted base PNG at
-- object_path/base plus annotation JSON; clients render the merged PNG on
-- demand and never persist it. Flat rows still store one PNG at object_path.
-- Every active share of a layered row may read its base and layers so
-- recipients can view, download and edit a private copy; recipients never
-- gain write access. The per-account quota becomes 256 MiB and 250 items.
begin;

alter table public.screenshot_items
  add column has_layers boolean generated always as (annotations is not null) stored;

revoke select on public.screenshot_items from authenticated;
grant select (id, owner_id, object_path, byte_size, mime_type, status, created_at, expires_at, has_layers)
  on public.screenshot_items to authenticated;

-- Existing layered rows still have a redundant flattened object at
-- object_path. Count only the base from now on and let cleanup delete the
-- legacy flattened objects after this migration and function redeploy.
create table shasha_private.screenshot_legacy_objects (
  object_path text primary key,
  created_at timestamptz not null default now()
);
revoke all on shasha_private.screenshot_legacy_objects from public, anon, authenticated;

insert into shasha_private.screenshot_legacy_objects(object_path)
  select i.object_path from public.screenshot_items i
  where i.annotations is not null
    and exists (
      select 1 from storage.objects o
      where o.bucket_id = 'shasha-media' and o.name = i.object_path
    )
  on conflict do nothing;

-- Old orphaned/stale staged replacement jobs for layered rows may also hold
-- a legacy flattened object that active-row cleanup no longer removes. Fresh
-- staged jobs stay protected until they finalize or become stale cleanup work.
insert into shasha_private.screenshot_legacy_objects(object_path)
  select j.object_path from shasha_private.screenshot_replacement_jobs j
  where j.base_bytes is not null
    and (j.status <> 'staged' or j.created_at <= now() - interval '30 minutes')
    and not exists (select 1 from public.screenshot_items i where i.object_path = j.object_path)
    and exists (
      select 1 from storage.objects o
      where o.bucket_id = 'shasha-media' and o.name = j.object_path
    )
  on conflict do nothing;

update public.screenshot_items set byte_size = base_bytes
  where annotations is not null and base_bytes is not null;

-- Remove the old per-recipient layer-sharing toggle and column. Sharing a
-- layered screenshot now always shares its redacted base and layers.
drop trigger if exists screenshot_clear_layer_grants on public.screenshot_items;
drop function if exists shasha_private.clear_screenshot_layer_grants();
drop policy if exists screenshot_shared_base_object_read on storage.objects;
drop policy if exists screenshot_base_object_read on storage.objects;
drop policy if exists screenshot_object_read on storage.objects;
drop function if exists shasha_private.can_read_shared_screenshot_layers(uuid);
drop function if exists public.set_screenshot_layer_share(uuid, text, boolean);
drop function if exists shasha_private.set_screenshot_layer_share(uuid, text, boolean);
alter table shasha_private.screenshot_shares drop column if exists share_layers;

-- Redefine the endpoint resolver for one-copy storage and unified sharing.
-- Flat rows keep their single object at object_path and have no private base.
-- Layered rows serve only object_path || '/base'; asset 'image' also resolves
-- to that redacted base for older online clients during rollout, never to a
-- legacy flattened object. Both assets require fresh owner or active-share
-- access, approval, active status and expiry, and keep the per-user limit.
create or replace function shasha_private.resolve_screenshot_download(target uuid, asset text)
returns text language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); result text; attempts integer;
begin
  if uid is null or not shasha_private.is_approved() then return null; end if;
  if target is null or asset is null or asset not in ('image', 'base') then return null; end if;

  -- The endpoint resolves once before and once after fetching bytes, so 600
  -- resolutions/minute permits up to 300 downloads/minute per approved user.
  insert into shasha_private.screenshot_download_rate_limits(user_id, window_start, attempts)
    values (uid, now(), 1)
    on conflict (user_id) do update set
      attempts = case when screenshot_download_rate_limits.window_start <= now() - interval '1 minute'
        then 1 else screenshot_download_rate_limits.attempts + 1 end,
      window_start = case when screenshot_download_rate_limits.window_start <= now() - interval '1 minute'
        then now() else screenshot_download_rate_limits.window_start end
    returning screenshot_download_rate_limits.attempts into attempts;
  if attempts > 600 then raise exception 'Too many downloads' using errcode = '54000'; end if;

  select case
      when i.has_layers then i.object_path || '/base'
      when asset = 'base' then null
      else i.object_path
    end into result
    from public.screenshot_items i
    where i.id = target and i.status = 'active'
      and (i.expires_at is null or i.expires_at > now())
      and (i.owner_id = uid or shasha_private.can_read_shared_screenshot(i.id));
  return result;
end;
$$;
revoke all on function shasha_private.resolve_screenshot_download(uuid,text) from public, anon, authenticated;
grant execute on function shasha_private.resolve_screenshot_download(uuid,text) to authenticated;

-- Only the owner can enumerate their recipients. Layer sharing is no longer
-- a separate flag; the returned columns are the same for every row.
drop function if exists public.list_screenshot_shares();
drop function if exists shasha_private.list_screenshot_shares();
create function shasha_private.list_screenshot_shares()
returns table(item_id uuid, recipient_email text, recipient_status text, shared_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare owner uuid := auth.uid();
begin
  if owner is null or not shasha_private.is_approved() then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  return query
    select s.item_id, u.email::text, p.status::text, s.created_at
    from shasha_private.screenshot_shares s
    join public.screenshot_items i on i.id = s.item_id
    join public.profiles p on p.id = s.recipient_id
    join auth.users u on u.id = s.recipient_id
    where i.owner_id = owner and i.status = 'active'
      and (i.expires_at is null or i.expires_at > now())
    order by s.created_at, lower(u.email);
end;
$$;
revoke all on function shasha_private.list_screenshot_shares() from public, anon, authenticated;
grant execute on function shasha_private.list_screenshot_shares() to authenticated;
create function public.list_screenshot_shares()
returns table(item_id uuid, recipient_email text, recipient_status text, shared_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select * from shasha_private.list_screenshot_shares()
$$;
revoke all on function public.list_screenshot_shares() from public, anon, authenticated;
grant execute on function public.list_screenshot_shares() to authenticated;

-- Owner base reads only apply to layered rows.
create policy screenshot_base_object_read on storage.objects for select to authenticated
 using (bucket_id = 'shasha-media' and exists (
  select 1 from public.screenshot_items i
  where i.object_path || '/base' = storage.objects.name
    and i.has_layers
    and i.owner_id = (select auth.uid()) and (select public.is_approved())
    and i.status = 'active' and (i.expires_at is null or i.expires_at > now())
 ));

-- Any active share grants the readable base and layers, subject to fresh
-- recipient/owner approval, verified owner email, status and expiry checks.
create policy screenshot_shared_base_object_read on storage.objects for select to authenticated
 using (bucket_id = 'shasha-media' and exists (
  select 1 from public.screenshot_items i
  where i.object_path || '/base' = storage.objects.name
    and i.has_layers
    and (select shasha_private.can_read_shared_screenshot(i.id))
 ));

-- Flat objects are readable only by their owner or an active share recipient.
-- Layered rows never expose a flattened object path.
create policy screenshot_object_read on storage.objects for select to authenticated
 using (bucket_id = 'shasha-media' and exists (
  select 1 from public.screenshot_items i
  where i.object_path = storage.objects.name and not i.has_layers
    and i.status = 'active' and (i.expires_at is null or i.expires_at > now())
    and (
      (i.owner_id = (select auth.uid()) and (select public.is_approved()))
      or (select shasha_private.can_read_shared_screenshot(i.id))
    )
 ));

create or replace function shasha_private.get_screenshot_layers(target uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if auth.uid() is null or not shasha_private.is_approved() then return null; end if;
  select i.annotations into result from public.screenshot_items i
    where i.id = target and i.status = 'active' and i.annotations is not null
      and (i.expires_at is null or i.expires_at > now())
      and (i.owner_id = auth.uid() or shasha_private.can_read_shared_screenshot(i.id));
  return result;
end;
$$;

-- Service-role cleanup helpers for legacy flattened objects. The public
-- wrappers are callable only by the secret-key cleanup worker.
create function shasha_private.list_screenshot_legacy_cleanup()
returns table(object_path text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.role() <> 'service_role' then raise exception 'Forbidden' using errcode = '42501'; end if;
  return query
    select l.object_path from shasha_private.screenshot_legacy_objects l
    where (
      -- A layered row may still point at its old flattened object; one-copy
      -- and migrated layered rows serve only object_path || '/base'.
      exists (
        select 1 from public.screenshot_items i
        where i.object_path = l.object_path and i.annotations is not null
      )
      -- Or the old row is gone and only its legacy object remained behind.
      or not exists (
        select 1 from public.screenshot_items i
        where i.object_path = l.object_path
      )
    )
    -- Never remove a live object belonging to a fresh staged replacement.
    and not exists (
      select 1 from shasha_private.screenshot_replacement_jobs j
      where j.object_path = l.object_path and j.status = 'staged'
        and j.created_at > now() - interval '30 minutes'
    )
    order by l.created_at limit 20;
end;
$$;
revoke all on function shasha_private.list_screenshot_legacy_cleanup() from public, anon, authenticated;
grant execute on function shasha_private.list_screenshot_legacy_cleanup() to service_role;
create function public.list_screenshot_legacy_cleanup()
returns table(object_path text)
language sql stable security invoker set search_path = '' as $$
  select * from shasha_private.list_screenshot_legacy_cleanup()
$$;
revoke all on function public.list_screenshot_legacy_cleanup() from public, anon, authenticated;
grant execute on function public.list_screenshot_legacy_cleanup() to service_role;

create function shasha_private.finish_screenshot_legacy_cleanup(target text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if auth.role() <> 'service_role' then raise exception 'Forbidden' using errcode = '42501'; end if;
  delete from shasha_private.screenshot_legacy_objects l
    where l.object_path = target
      and (
        exists (
          select 1 from public.screenshot_items i
          where i.object_path = l.object_path and i.annotations is not null
        )
        or not exists (
          select 1 from public.screenshot_items i
          where i.object_path = l.object_path
        )
      )
      and not exists (
        select 1 from shasha_private.screenshot_replacement_jobs j
        where j.object_path = l.object_path and j.status = 'staged'
          and j.created_at > now() - interval '30 minutes'
      );
  return found;
end;
$$;
revoke all on function shasha_private.finish_screenshot_legacy_cleanup(text) from public, anon, authenticated;
grant execute on function shasha_private.finish_screenshot_legacy_cleanup(text) to service_role;
create function public.finish_screenshot_legacy_cleanup(target text)
returns boolean language sql security invoker set search_path = '' as $$
  select shasha_private.finish_screenshot_legacy_cleanup(target)
$$;
revoke all on function public.finish_screenshot_legacy_cleanup(text) from public, anon, authenticated;
grant execute on function public.finish_screenshot_legacy_cleanup(text) to service_role;

-- Per-account quota: 268435456 bytes (256 MiB) and 250 items. Layered rows
-- count their single base PNG once; flat rows count their single image.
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
  select count(*), coalesce(sum(byte_size), 0) into n, total from public.screenshot_items where owner_id = uid;
  if n >= 250 or total + size_bytes > 268435456 then raise exception 'Screenshot quota exceeded' using errcode = '54000'; end if;
  path := uid::text || '/' || item_id::text;
  insert into public.screenshot_items(id, owner_id, object_path, byte_size, mime_type, status) values (item_id, uid, path, size_bytes, image_type, 'pending');
  return path;
end;
$$;

create or replace function shasha_private.reserve_layered_screenshot(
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
    if existing.owner_id = uid and existing.byte_size = base_size and existing.base_bytes = base_size
      and existing.mime_type = image_type and existing.annotations = layers
      and (existing.status = 'active' or (existing.status = 'pending' and existing.created_at > now() - interval '20 minutes'))
      and (existing.expires_at is null or existing.expires_at > now()) then
      return existing.object_path;
    end if;
    raise exception 'Unavailable' using errcode = '42501';
  end if;
  select count(*), coalesce(sum(byte_size), 0) into n, total
    from public.screenshot_items where owner_id = uid;
  if n >= 250 or total + base_size > 268435456 then
    raise exception 'Screenshot quota exceeded' using errcode = '54000';
  end if;
  path := uid::text || '/' || item_id::text;
  insert into public.screenshot_items(id, owner_id, object_path, byte_size, mime_type, status, base_bytes, annotations)
    values (item_id, uid, path, base_size, image_type, 'pending', base_size, layers);
  return path;
end;
$$;

create or replace function shasha_private.finalize_screenshot(item_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); updated boolean;
begin
  if uid is null or not shasha_private.is_approved() then raise exception 'Forbidden' using errcode = '42501'; end if;
  update public.screenshot_items i set status = 'active'
  where i.id = item_id and i.owner_id = uid and i.status in ('pending', 'active')
    and (i.expires_at is null or i.expires_at > now())
    and (
      (i.annotations is null and exists(select 1 from storage.objects o where o.bucket_id = 'shasha-media'
        and o.name = i.object_path and (o.metadata->>'size')::bigint = i.byte_size
        and o.metadata->>'mimetype' = i.mime_type))
      or
      (i.annotations is not null and i.base_bytes = i.byte_size and exists(select 1 from storage.objects o
        where o.bucket_id = 'shasha-media' and o.name = i.object_path || '/base'
        and (o.metadata->>'size')::bigint = i.byte_size and o.metadata->>'mimetype' = 'image/png'))
    );
  updated := found;
  -- During a rolling deploy an older upload worker may still write the
  -- redundant flattened copy. Track it for durable cleanup and never serve it.
  if updated then
    insert into shasha_private.screenshot_legacy_objects(object_path)
      select i.object_path from public.screenshot_items i
      where i.id = item_id and i.annotations is not null
        and exists(select 1 from storage.objects o
          where o.bucket_id = 'shasha-media' and o.name = i.object_path)
      on conflict do nothing;
  end if;
  return updated;
end;
$$;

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
  select count(*), coalesce(sum(byte_size), 0) into n, total
    from public.screenshot_items where owner_id = uid;
  if n < 1 or total - current_size + new_size > 268435456 then return false; end if;
  return true;
end;
$$;

create or replace function shasha_private.prepare_layered_screenshot_replace(target uuid, new_size integer, base_size integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); current_size integer; total bigint; n integer;
begin
  if uid is null or not shasha_private.is_approved() then raise exception 'Forbidden' using errcode = '42501'; end if;
  if target is null or new_size is null or new_size not between 1 and 5242880
    or base_size is null or base_size not between 1 and 5242880 then
    raise exception 'Invalid screenshot' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text, 4144));
  select byte_size into current_size from public.screenshot_items
    where id = target and owner_id = uid and status = 'active'
      and (expires_at is null or expires_at > now());
  if not found then return false; end if;
  select count(*), coalesce(sum(byte_size), 0) into n, total
    from public.screenshot_items where owner_id = uid;
  if n < 1 or total - current_size + base_size > 268435456 then return false; end if;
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

create or replace function shasha_private.finalize_layered_screenshot_replace(
  target uuid, new_size integer, base_size integer, layers jsonb
) returns boolean language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); updated boolean;
begin
  if uid is null or not shasha_private.is_approved() then raise exception 'Forbidden' using errcode = '42501'; end if;
  if target is null or new_size is null or new_size not between 1 and 5242880
    or base_size is null or base_size not between 1 and 5242880
    or layers is null or jsonb_typeof(layers) <> 'object' or octet_length(layers::text) > 262144 then
    raise exception 'Invalid screenshot' using errcode = '22023';
  end if;
  update public.screenshot_items i set byte_size = base_size, base_bytes = base_size,
    annotations = layers, mime_type = 'image/png'
  where i.id = target and i.owner_id = uid and i.status = 'active'
    and (i.expires_at is null or i.expires_at > now())
    and exists(select 1 from storage.objects o where o.bucket_id = 'shasha-media'
      and o.name = i.object_path || '/base' and (o.metadata->>'size')::bigint = base_size
      and o.metadata->>'mimetype' = 'image/png');
  updated := found;
  -- A legacy flattened object may sit at object_path; it is no longer served.
  if updated then
    insert into shasha_private.screenshot_legacy_objects(object_path)
      select i.object_path from public.screenshot_items i
      where i.id = target
        and exists(select 1 from storage.objects o
          where o.bucket_id = 'shasha-media' and o.name = i.object_path)
      on conflict do nothing;
  end if;
  return updated;
end;
$$;

create or replace function shasha_private.prepare_staged_screenshot_replace(
  target uuid, replacement_id uuid, new_size integer, base_size integer
) returns text language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); row public.screenshot_items; job shasha_private.screenshot_replacement_jobs;
  expected_path text; total bigint; stored_size integer;
begin
  if uid is null or not shasha_private.is_approved() then raise exception 'Forbidden' using errcode = '42501'; end if;
  if target is null or replacement_id is null or new_size is null or new_size not between 1 and 5242880
    or (base_size is not null and base_size not between 1 and 5242880) then
    raise exception 'Invalid screenshot' using errcode = '22023';
  end if;
  stored_size := coalesce(base_size, new_size);
  expected_path := uid::text || '/' || target::text || '/' || replacement_id::text;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text, 4144));
  select * into row from public.screenshot_items where id = target and owner_id = uid and status = 'active'
    and (expires_at is null or expires_at > now()) for update;
  if not found then return null; end if;
  if row.object_path = expected_path and row.byte_size = stored_size
    and row.base_bytes is not distinct from base_size then return expected_path; end if;
  select * into job from shasha_private.screenshot_replacement_jobs where id = replacement_id;
  if found then
    if job.owner_id = uid and job.item_id = target and job.object_path = expected_path
      and job.byte_size = stored_size and job.base_bytes is not distinct from base_size
      and job.status = 'staged' and job.created_at > now() - interval '30 minutes' then
      return expected_path;
    end if;
    return null;
  end if;
  if exists(select 1 from shasha_private.screenshot_replacement_jobs
    where item_id = target and status = 'staged') then return null; end if;
  select coalesce(sum(byte_size), 0) into total
    from public.screenshot_items where owner_id = uid;
  select total + coalesce(sum(byte_size), 0) into total
    from shasha_private.screenshot_replacement_jobs
    where owner_id = uid and status = 'staged';
  if total - row.byte_size + stored_size > 268435456 then
    raise exception 'Screenshot quota exceeded' using errcode = '54000';
  end if;
  insert into shasha_private.screenshot_replacement_jobs(id,item_id,owner_id,object_path,byte_size,base_bytes,status)
    values(replacement_id,target,uid,expected_path,stored_size,base_size,'staged');
  return expected_path;
end;
$$;
revoke all on function shasha_private.prepare_staged_screenshot_replace(uuid,uuid,integer,integer) from public,anon,authenticated;
grant execute on function shasha_private.prepare_staged_screenshot_replace(uuid,uuid,integer,integer) to authenticated;

create or replace function shasha_private.finalize_staged_screenshot_replace(
  target uuid, replacement_id uuid, new_size integer, base_size integer, layers jsonb
) returns boolean language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); row public.screenshot_items; job shasha_private.screenshot_replacement_jobs;
  expected_path text; old_path text; old_base integer; total bigint; stored_size integer;
begin
  if uid is null or not shasha_private.is_approved() then raise exception 'Forbidden' using errcode = '42501'; end if;
  if target is null or replacement_id is null or new_size is null or new_size not between 1 and 5242880
    or (base_size is null) <> (layers is null)
    or (base_size is not null and (base_size not between 1 and 5242880
      or jsonb_typeof(layers) <> 'object' or octet_length(layers::text) > 262144)) then
    raise exception 'Invalid screenshot' using errcode = '22023';
  end if;
  stored_size := coalesce(base_size, new_size);
  expected_path := uid::text || '/' || target::text || '/' || replacement_id::text;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text, 4144));
  select * into row from public.screenshot_items where id = target and owner_id = uid and status = 'active'
    and (expires_at is null or expires_at > now()) for update;
  if not found then return false; end if;
  if row.object_path = expected_path and row.byte_size = stored_size
    and row.base_bytes is not distinct from base_size
    and row.annotations is not distinct from layers then
    if base_size is not null then
      insert into shasha_private.screenshot_legacy_objects(object_path)
        select expected_path where exists(select 1 from storage.objects o
          where o.bucket_id = 'shasha-media' and o.name = expected_path)
        on conflict do nothing;
    end if;
    return true;
  end if;
  select * into job from shasha_private.screenshot_replacement_jobs where id = replacement_id
    and item_id = target and owner_id = uid and object_path = expected_path and status = 'staged'
    and byte_size = stored_size and base_bytes is not distinct from base_size for update;
  if not found or job.created_at <= now() - interval '30 minutes' then return false; end if;
  select coalesce(sum(byte_size), 0) into total
    from public.screenshot_items where owner_id = uid;
  if total - row.byte_size + stored_size > 268435456 then return false; end if;
  if base_size is not null then
    if not exists(select 1 from storage.objects o where o.bucket_id = 'shasha-media'
      and o.name = expected_path || '/base' and (o.metadata->>'size')::bigint = base_size
      and o.metadata->>'mimetype' = 'image/png') then return false; end if;
  else
    if not exists(select 1 from storage.objects o where o.bucket_id = 'shasha-media'
      and o.name = expected_path and (o.metadata->>'size')::bigint = new_size
      and o.metadata->>'mimetype' = 'image/png') then return false; end if;
  end if;
  old_path := row.object_path; old_base := row.base_bytes;
  if base_size is not null then
    -- An older upload worker may have staged a flattened object too. The new
    -- layout serves only expected_path || '/base'; keep the extra copy queued
    -- for the durable legacy cleanup instead of serving it.
    insert into shasha_private.screenshot_legacy_objects(object_path)
      select expected_path where exists(select 1 from storage.objects o
        where o.bucket_id = 'shasha-media' and o.name = expected_path)
      on conflict do nothing;
  end if;
  update public.screenshot_items set object_path = expected_path, byte_size = stored_size,
    base_bytes = base_size, annotations = layers, mime_type = 'image/png' where id = target;
  update shasha_private.screenshot_replacement_jobs set object_path = old_path,
    base_bytes = old_base, byte_size = row.byte_size, status = 'orphan' where id = replacement_id;
  return true;
end;
$$;
revoke all on function shasha_private.finalize_staged_screenshot_replace(uuid,uuid,integer,integer,jsonb) from public,anon,authenticated;
grant execute on function shasha_private.finalize_staged_screenshot_replace(uuid,uuid,integer,integer,jsonb) to authenticated;

commit;
