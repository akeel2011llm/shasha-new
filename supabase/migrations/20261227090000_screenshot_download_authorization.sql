-- Stage 1: install before deploying the download endpoint and clients.
-- No screenshot/object data is changed. Stage 2 closes direct Storage reads.
begin;

create table shasha_private.screenshot_download_rate_limits (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  window_start timestamptz not null,
  attempts integer not null check (attempts > 0)
);
revoke all on shasha_private.screenshot_download_rate_limits from public, anon, authenticated;

create function shasha_private.resolve_screenshot_download(target uuid, asset text)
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

  select i.object_path || case when asset = 'base' then '/base' else '' end into result
    from public.screenshot_items i
    where i.id = target and i.status = 'active'
      and (i.expires_at is null or i.expires_at > now())
      and (i.owner_id = uid or shasha_private.can_read_shared_screenshot(i.id))
      and (asset = 'image' or (i.annotations is not null and
        (i.owner_id = uid or shasha_private.can_read_shared_screenshot_layers(i.id))));
  return result;
end;
$$;
revoke all on function shasha_private.resolve_screenshot_download(uuid,text) from public, anon, authenticated;
grant execute on function shasha_private.resolve_screenshot_download(uuid,text) to authenticated;

create function public.resolve_screenshot_download(target uuid, asset text)
returns text language sql security invoker set search_path = '' as $$
  select shasha_private.resolve_screenshot_download(target, asset)
$$;
revoke all on function public.resolve_screenshot_download(uuid,text) from public, anon, authenticated;
grant execute on function public.resolve_screenshot_download(uuid,text) to authenticated;

commit;
