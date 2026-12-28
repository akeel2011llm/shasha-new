-- Report staged-replacement quota failures distinctly so the upload service
-- can return HTTP 507 and offer a flattened retry when it fits. Stored rows,
-- objects, limits and permissions are unchanged.
begin;

create or replace function shasha_private.prepare_staged_screenshot_replace(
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
    + new_size + coalesce(base_size, 0) > 26214400 then
    raise exception 'Screenshot quota exceeded' using errcode = '54000';
  end if;
  insert into shasha_private.screenshot_replacement_jobs(id,item_id,owner_id,object_path,byte_size,base_bytes,status)
    values(replacement_id,target,uid,expected_path,new_size,base_size,'staged');
  return expected_path;
end;
$$;
revoke all on function shasha_private.prepare_staged_screenshot_replace(uuid,uuid,integer,integer) from public,anon,authenticated;
grant execute on function shasha_private.prepare_staged_screenshot_replace(uuid,uuid,integer,integer) to authenticated;

commit;
