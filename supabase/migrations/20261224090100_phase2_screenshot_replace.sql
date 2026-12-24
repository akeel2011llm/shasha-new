-- In-place annotation replacement for an existing active screenshot.
-- The upload Edge Function prepares the replacement (ownership, active state and
-- quota), overwrites the owner's existing private object, then finalizes the
-- metadata only after Storage confirms the new size. Item id, creation time,
-- sharing and retention are unchanged; no public access is granted.
begin;

create function shasha_private.prepare_screenshot_replace(target uuid, new_size integer)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  current_size integer;
  total bigint;
  n integer;
begin
  if uid is null or not shasha_private.is_approved() then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if target is null or new_size is null or new_size not between 1 and 5242880 then
    raise exception 'Invalid screenshot' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text, 4144));
  select byte_size into current_size from public.screenshot_items
    where id = target and owner_id = uid and status = 'active'
      and (expires_at is null or expires_at > now());
  if not found then return false; end if;
  select count(*), coalesce(sum(byte_size), 0) into n, total
    from public.screenshot_items where owner_id = uid;
  if n < 1 or total - current_size + new_size > 26214400 then return false; end if;
  return true;
end;
$$;

revoke all on function shasha_private.prepare_screenshot_replace(uuid, integer) from public, anon, authenticated;
grant execute on function shasha_private.prepare_screenshot_replace(uuid, integer) to authenticated;

create function public.prepare_screenshot_replace(target uuid, new_size integer)
returns boolean
language sql stable security invoker set search_path = '' as $$
  select shasha_private.prepare_screenshot_replace(target, new_size)
$$;

revoke all on function public.prepare_screenshot_replace(uuid, integer) from public, anon, authenticated;
grant execute on function public.prepare_screenshot_replace(uuid, integer) to authenticated;

create function shasha_private.finalize_screenshot_replace(target uuid, new_size integer)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null or not shasha_private.is_approved() then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if target is null or new_size is null or new_size not between 1 and 5242880 then
    raise exception 'Invalid screenshot' using errcode = '22023';
  end if;
  update public.screenshot_items i set byte_size = new_size, mime_type = 'image/png'
  where i.id = target and i.owner_id = uid and i.status = 'active'
    and (i.expires_at is null or i.expires_at > now())
    and exists (
      select 1 from storage.objects o
      where o.bucket_id = 'shasha-media' and o.name = i.object_path
        and (o.metadata->>'size')::bigint = new_size
        and o.metadata->>'mimetype' = 'image/png'
    );
  return found;
end;
$$;

revoke all on function shasha_private.finalize_screenshot_replace(uuid, integer) from public, anon, authenticated;
grant execute on function shasha_private.finalize_screenshot_replace(uuid, integer) to authenticated;

create function public.finalize_screenshot_replace(target uuid, new_size integer)
returns boolean
language sql security invoker set search_path = '' as $$
  select shasha_private.finalize_screenshot_replace(target, new_size)
$$;

revoke all on function public.finalize_screenshot_replace(uuid, integer) from public, anon, authenticated;
grant execute on function public.finalize_screenshot_replace(uuid, integer) to authenticated;

commit;
