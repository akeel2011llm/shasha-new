-- Sharing editable marks is independent of the existing flattened-image share.
-- All existing shares remain image-only. Recipients never receive owner write
-- permissions; saved edits become new private screenshots in their accounts.
begin;

alter table shasha_private.screenshot_shares
  add column share_layers boolean not null default false;

-- A later flat replacement removes the editable source; do not silently
-- restore a stale layer-sharing grant if the owner adds layers again.
create function shasha_private.clear_screenshot_layer_grants()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.annotations is null then
    update shasha_private.screenshot_shares set share_layers = false
      where item_id = new.id and share_layers;
  end if;
  return new;
end;
$$;
revoke all on function shasha_private.clear_screenshot_layer_grants() from public,anon,authenticated;
create trigger screenshot_clear_layer_grants
  after update of annotations on public.screenshot_items
  for each row when (old.annotations is not null and new.annotations is null)
  execute function shasha_private.clear_screenshot_layer_grants();

create function shasha_private.can_read_shared_screenshot_layers(target uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null
    and shasha_private.can_read_shared_screenshot(target)
    and exists (
      select 1 from shasha_private.screenshot_shares s
      join public.screenshot_items i on i.id = s.item_id
      where s.item_id = target and s.recipient_id = auth.uid()
        and s.share_layers and i.annotations is not null
        and i.status = 'active' and (i.expires_at is null or i.expires_at > now())
    )
$$;
revoke all on function shasha_private.can_read_shared_screenshot_layers(uuid) from public, anon, authenticated;
grant execute on function shasha_private.can_read_shared_screenshot_layers(uuid) to authenticated;

-- The base PNG contains only the image with destructive redactions baked in.
-- Explicitly shared recipients may download it only while the same fresh
-- approval, ownership, share, expiry and status checks allow the layer RPC.
create policy screenshot_shared_base_object_read on storage.objects for select to authenticated
  using (bucket_id = 'shasha-media' and exists (
    select 1 from public.screenshot_items i
    where i.object_path || '/base' = storage.objects.name
      and (select shasha_private.can_read_shared_screenshot_layers(i.id))
  ));

create or replace function shasha_private.get_screenshot_layers(target uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if auth.uid() is null or not shasha_private.is_approved() then return null; end if;
  select i.annotations into result from public.screenshot_items i
    where i.id = target and i.status = 'active' and i.annotations is not null
      and (i.expires_at is null or i.expires_at > now())
      and (i.owner_id = auth.uid() or shasha_private.can_read_shared_screenshot_layers(i.id));
  return result;
end;
$$;

-- A separate owner-only toggle, never inferred from the image share. Reuse
-- the existing share rate limit and advisory lock to prevent toggle abuse.
create function shasha_private.set_screenshot_layer_share(
  target uuid, recipient_email text, allow_layers boolean
) returns boolean language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); recipient uuid;
begin
  if uid is null or not shasha_private.is_approved() then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if target is null or recipient_email is null or length(recipient_email) > 254 or allow_layers is null then
    raise exception 'Invalid request' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text, 4143));
  if not exists(select 1 from public.screenshot_items i
    where i.id = target and i.owner_id = uid and i.status = 'active'
      and i.annotations is not null and (i.expires_at is null or i.expires_at > now())) then
    return false;
  end if;
  insert into shasha_private.clipboard_share_rate_limits(owner_id,window_start,attempts)
    values(uid,now(),1)
    on conflict(owner_id) do update set
      window_start = case when shasha_private.clipboard_share_rate_limits.window_start <= now()-interval '1 minute'
        then now() else shasha_private.clipboard_share_rate_limits.window_start end,
      attempts = case when shasha_private.clipboard_share_rate_limits.window_start <= now()-interval '1 minute'
        then 1 else shasha_private.clipboard_share_rate_limits.attempts+1 end
    where shasha_private.clipboard_share_rate_limits.window_start <= now()-interval '1 minute'
      or shasha_private.clipboard_share_rate_limits.attempts < 30;
  if not found then return false; end if;
  select p.id into recipient from public.profiles p
    join auth.users u on u.id = p.id
    where lower(u.email) = lower(trim(recipient_email)) and p.id <> uid
      and (not allow_layers or (p.status = 'approved' and u.email_confirmed_at is not null));
  if recipient is null then return false; end if;
  update shasha_private.screenshot_shares s set share_layers = allow_layers
    where s.item_id = target and s.recipient_id = recipient;
  return found;
end;
$$;
revoke all on function shasha_private.set_screenshot_layer_share(uuid,text,boolean) from public,anon,authenticated;
grant execute on function shasha_private.set_screenshot_layer_share(uuid,text,boolean) to authenticated;
create function public.set_screenshot_layer_share(target uuid,recipient_email text,allow_layers boolean)
returns boolean language sql security invoker set search_path = '' as $$
  select shasha_private.set_screenshot_layer_share(target,recipient_email,allow_layers)
$$;
revoke all on function public.set_screenshot_layer_share(uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.set_screenshot_layer_share(uuid,text,boolean) to authenticated;

-- Changing a table-returning function's columns requires replacing both
-- wrappers in one transaction. Only the owner can enumerate their recipients.
drop function public.list_screenshot_shares();
drop function shasha_private.list_screenshot_shares();
create function shasha_private.list_screenshot_shares()
returns table(item_id uuid, recipient_email text, recipient_status text, shared_at timestamptz, share_layers boolean)
language plpgsql stable security definer set search_path = '' as $$
declare owner uuid := auth.uid();
begin
  if owner is null or not shasha_private.is_approved() then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  return query
    select s.item_id, u.email::text, p.status::text, s.created_at, s.share_layers
    from shasha_private.screenshot_shares s
    join public.screenshot_items i on i.id = s.item_id
    join public.profiles p on p.id = s.recipient_id
    join auth.users u on u.id = s.recipient_id
    where i.owner_id = owner and i.status = 'active'
      and (i.expires_at is null or i.expires_at > now())
    order by s.created_at, lower(u.email);
end;
$$;
revoke all on function shasha_private.list_screenshot_shares() from public,anon,authenticated;
grant execute on function shasha_private.list_screenshot_shares() to authenticated;
create function public.list_screenshot_shares()
returns table(item_id uuid, recipient_email text, recipient_status text, shared_at timestamptz, share_layers boolean)
language sql stable security invoker set search_path = '' as $$
  select * from shasha_private.list_screenshot_shares()
$$;
revoke all on function public.list_screenshot_shares() from public,anon,authenticated;
grant execute on function public.list_screenshot_shares() to authenticated;

commit;
