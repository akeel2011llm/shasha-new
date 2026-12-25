-- Replace screenshots without overwriting an object that readers can access.
-- A new private object is uploaded first; an owner-checked transaction switches
-- the metadata pointer only after Storage confirms the staged object(s). Jobs
-- retain old paths for durable cleanup and abandoned stages for later cleanup.
begin;

alter table public.screenshot_items drop constraint screenshot_items_check;
alter table public.screenshot_items add constraint screenshot_items_path_check check (
  object_path = owner_id::text || '/' || id::text
  or object_path ~ ('^' || owner_id::text || '/' || id::text ||
    '/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
);

create table shasha_private.screenshot_replacement_jobs (
  id uuid primary key,
  item_id uuid not null,
  owner_id uuid not null,
  object_path text not null unique,
  base_bytes integer,
  byte_size integer not null,
  status text not null check (status in ('staged', 'orphan', 'deleting')),
  created_at timestamptz not null default now(),
  check (byte_size between 1 and 5242880),
  check (base_bytes is null or base_bytes between 1 and 5242880)
);
create unique index screenshot_replacement_one_stage on shasha_private.screenshot_replacement_jobs(item_id)
  where status = 'staged';
create index screenshot_replacement_cleanup_idx on shasha_private.screenshot_replacement_jobs(status, created_at);
revoke all on shasha_private.screenshot_replacement_jobs from public, anon, authenticated;

create function shasha_private.prepare_staged_screenshot_replace(
  target uuid, replacement_id uuid, new_size integer, base_size integer
) returns text language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); row public.screenshot_items; job shasha_private.screenshot_replacement_jobs;
  expected_path text; total bigint;
begin
  if uid is null or not shasha_private.is_approved() then raise exception 'Forbidden' using errcode = '42501'; end if;
  if target is null or replacement_id is null or new_size is null or new_size not between 1 and 5242880
    or (base_size is not null and base_size not between 1 and 5242880) then
    raise exception 'Invalid screenshot' using errcode = '22023';
  end if;
  expected_path := uid::text || '/' || target::text || '/' || replacement_id::text;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text, 4144));
  select * into row from public.screenshot_items where id = target and owner_id = uid and status = 'active'
    and (expires_at is null or expires_at > now()) for update;
  if not found then return null; end if;
  if row.object_path = expected_path and row.byte_size = new_size
    and row.base_bytes is not distinct from base_size then return expected_path; end if;
  select * into job from shasha_private.screenshot_replacement_jobs where id = replacement_id;
  if found then
    if job.owner_id = uid and job.item_id = target and job.object_path = expected_path
      and job.byte_size = new_size and job.base_bytes is not distinct from base_size
      and job.status = 'staged' and job.created_at > now() - interval '30 minutes' then
      return expected_path;
    end if;
    return null;
  end if;
  if exists(select 1 from shasha_private.screenshot_replacement_jobs
    where item_id = target and status = 'staged') then return null; end if;
  select coalesce(sum(byte_size + coalesce(base_bytes, 0)), 0) into total
    from public.screenshot_items where owner_id = uid;
  -- Count other outstanding stages as reserved space. This is deliberately
  -- conservative because both old and staged bytes coexist until finalization.
  select total + coalesce(sum(byte_size + coalesce(base_bytes, 0)), 0) into total
    from shasha_private.screenshot_replacement_jobs
    where owner_id = uid and status = 'staged';
  if total - row.byte_size - coalesce(row.base_bytes, 0)
    + new_size + coalesce(base_size, 0) > 26214400 then return null; end if;
  insert into shasha_private.screenshot_replacement_jobs(id,item_id,owner_id,object_path,byte_size,base_bytes,status)
    values(replacement_id,target,uid,expected_path,new_size,base_size,'staged');
  return expected_path;
end;
$$;
revoke all on function shasha_private.prepare_staged_screenshot_replace(uuid,uuid,integer,integer) from public,anon,authenticated;
grant execute on function shasha_private.prepare_staged_screenshot_replace(uuid,uuid,integer,integer) to authenticated;
create function public.prepare_staged_screenshot_replace(target uuid,replacement_id uuid,new_size integer,base_size integer)
returns text language sql security invoker set search_path = '' as $$
  select shasha_private.prepare_staged_screenshot_replace(target,replacement_id,new_size,base_size)
$$;
revoke all on function public.prepare_staged_screenshot_replace(uuid,uuid,integer,integer) from public,anon,authenticated;
grant execute on function public.prepare_staged_screenshot_replace(uuid,uuid,integer,integer) to authenticated;

create function shasha_private.finalize_staged_screenshot_replace(
  target uuid, replacement_id uuid, new_size integer, base_size integer, layers jsonb
) returns boolean language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); row public.screenshot_items; job shasha_private.screenshot_replacement_jobs;
  expected_path text; old_path text; old_base integer; total bigint;
begin
  if uid is null or not shasha_private.is_approved() then raise exception 'Forbidden' using errcode = '42501'; end if;
  if target is null or replacement_id is null or new_size is null or new_size not between 1 and 5242880
    or (base_size is null) <> (layers is null)
    or (base_size is not null and (base_size not between 1 and 5242880
      or jsonb_typeof(layers) <> 'object' or octet_length(layers::text) > 262144)) then
    raise exception 'Invalid screenshot' using errcode = '22023';
  end if;
  expected_path := uid::text || '/' || target::text || '/' || replacement_id::text;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text, 4144));
  select * into row from public.screenshot_items where id = target and owner_id = uid and status = 'active'
    and (expires_at is null or expires_at > now()) for update;
  if not found then return false; end if;
  if row.object_path = expected_path and row.byte_size = new_size
    and row.base_bytes is not distinct from base_size
    and row.annotations is not distinct from layers then return true; end if;
  select * into job from shasha_private.screenshot_replacement_jobs where id = replacement_id
    and item_id = target and owner_id = uid and object_path = expected_path and status = 'staged'
    and byte_size = new_size and base_bytes is not distinct from base_size for update;
  if not found or job.created_at <= now() - interval '30 minutes' then return false; end if;
  select coalesce(sum(byte_size + coalesce(base_bytes, 0)), 0) into total
    from public.screenshot_items where owner_id = uid;
  if total - row.byte_size - coalesce(row.base_bytes, 0)
    + new_size + coalesce(base_size, 0) > 26214400 then return false; end if;
  if not exists(select 1 from storage.objects o where o.bucket_id = 'shasha-media'
    and o.name = expected_path and (o.metadata->>'size')::bigint = new_size
    and o.metadata->>'mimetype' = 'image/png') then return false; end if;
  if base_size is not null and not exists(select 1 from storage.objects o where o.bucket_id = 'shasha-media'
    and o.name = expected_path || '/base' and (o.metadata->>'size')::bigint = base_size
    and o.metadata->>'mimetype' = 'image/png') then return false; end if;
  old_path := row.object_path; old_base := row.base_bytes;
  update public.screenshot_items set object_path = expected_path, byte_size = new_size,
    base_bytes = base_size, annotations = layers, mime_type = 'image/png' where id = target;
  -- A durable orphan job is committed in the same transaction as the pointer
  -- switch, so a worker crash cannot leak the old object forever.
  update shasha_private.screenshot_replacement_jobs set object_path = old_path,
    base_bytes = old_base, byte_size = row.byte_size, status = 'orphan' where id = replacement_id;
  return true;
end;
$$;
revoke all on function shasha_private.finalize_staged_screenshot_replace(uuid,uuid,integer,integer,jsonb) from public,anon,authenticated;
grant execute on function shasha_private.finalize_staged_screenshot_replace(uuid,uuid,integer,integer,jsonb) to authenticated;
create function public.finalize_staged_screenshot_replace(target uuid,replacement_id uuid,new_size integer,base_size integer,layers jsonb)
returns boolean language sql security invoker set search_path = '' as $$
  select shasha_private.finalize_staged_screenshot_replace(target,replacement_id,new_size,base_size,layers)
$$;
revoke all on function public.finalize_staged_screenshot_replace(uuid,uuid,integer,integer,jsonb) from public,anon,authenticated;
grant execute on function public.finalize_staged_screenshot_replace(uuid,uuid,integer,integer,jsonb) to authenticated;

-- Only the secret-key cleanup worker may inspect or claim orphan objects.
grant usage on schema shasha_private to service_role;
create function shasha_private.list_screenshot_replacement_cleanup()
returns table(id uuid, object_path text, base_bytes integer)
language plpgsql security definer set search_path = '' as $$
begin
  if auth.role() <> 'service_role' then raise exception 'Forbidden' using errcode = '42501'; end if;
  return query select j.id,j.object_path,j.base_bytes from shasha_private.screenshot_replacement_jobs j
    where (j.status in ('orphan','deleting') or (j.status = 'staged' and j.created_at < now() - interval '30 minutes'))
      and not exists(select 1 from public.screenshot_items i where i.object_path = j.object_path)
    order by j.created_at limit 20;
end;
$$;
revoke all on function shasha_private.list_screenshot_replacement_cleanup() from public,anon,authenticated;
grant execute on function shasha_private.list_screenshot_replacement_cleanup() to service_role;
create function public.list_screenshot_replacement_cleanup()
returns table(id uuid, object_path text, base_bytes integer)
language sql security invoker set search_path = '' as $$
  select * from shasha_private.list_screenshot_replacement_cleanup()
$$;
revoke all on function public.list_screenshot_replacement_cleanup() from public,anon,authenticated;
grant execute on function public.list_screenshot_replacement_cleanup() to service_role;

create function shasha_private.claim_screenshot_replacement_cleanup(target uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if auth.role() <> 'service_role' then raise exception 'Forbidden' using errcode = '42501'; end if;
  update shasha_private.screenshot_replacement_jobs j set status = 'deleting'
    where j.id = target and (j.status in ('orphan','deleting')
      or (j.status = 'staged' and j.created_at < now() - interval '30 minutes'))
      and not exists(select 1 from public.screenshot_items i where i.object_path = j.object_path);
  return found;
end;
$$;
revoke all on function shasha_private.claim_screenshot_replacement_cleanup(uuid) from public,anon,authenticated;
grant execute on function shasha_private.claim_screenshot_replacement_cleanup(uuid) to service_role;
create function public.claim_screenshot_replacement_cleanup(target uuid)
returns boolean language sql security invoker set search_path = '' as $$
  select shasha_private.claim_screenshot_replacement_cleanup(target)
$$;
revoke all on function public.claim_screenshot_replacement_cleanup(uuid) from public,anon,authenticated;
grant execute on function public.claim_screenshot_replacement_cleanup(uuid) to service_role;

create function shasha_private.finish_screenshot_replacement_cleanup(target uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if auth.role() <> 'service_role' then raise exception 'Forbidden' using errcode = '42501'; end if;
  delete from shasha_private.screenshot_replacement_jobs j where j.id = target and j.status = 'deleting'
    and not exists(select 1 from public.screenshot_items i where i.object_path = j.object_path);
  return found;
end;
$$;
revoke all on function shasha_private.finish_screenshot_replacement_cleanup(uuid) from public,anon,authenticated;
grant execute on function shasha_private.finish_screenshot_replacement_cleanup(uuid) to service_role;
create function public.finish_screenshot_replacement_cleanup(target uuid)
returns boolean language sql security invoker set search_path = '' as $$
  select shasha_private.finish_screenshot_replacement_cleanup(target)
$$;
revoke all on function public.finish_screenshot_replacement_cleanup(uuid) from public,anon,authenticated;
grant execute on function public.finish_screenshot_replacement_cleanup(uuid) to service_role;

commit;
