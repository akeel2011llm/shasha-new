-- Development draft. Review and test before applying to Shasha-Dev.
begin;
create table public.clipboard_items (
  id uuid primary key,
  owner_id uuid not null references public.profiles(id) on delete restrict,
  content text not null check (octet_length(content) between 1 and 65536),
  created_at timestamptz not null default now(),
  expires_at timestamptz
);
create index clipboard_items_owner_created_idx on public.clipboard_items(owner_id, created_at desc);
create index clipboard_items_expiry_idx on public.clipboard_items(expires_at);
alter table public.clipboard_items enable row level security;
revoke all on public.clipboard_items from public, anon, authenticated;
grant select, delete on public.clipboard_items to authenticated;
create policy clipboard_read on public.clipboard_items for select to authenticated
  using (owner_id = (select auth.uid()) and (select public.is_approved()) and (expires_at is null or expires_at > now()));
create policy clipboard_delete on public.clipboard_items for delete to authenticated
  using (owner_id = (select auth.uid()) and (select public.is_approved()));
create table shasha_private.clipboard_rate_limits (
  owner_id uuid primary key references public.profiles(id) on delete cascade,
  window_start timestamptz not null,
  attempts integer not null check (attempts between 1 and 30)
);
revoke all on shasha_private.clipboard_rate_limits from public,anon,authenticated;
-- A per-owner lock serializes quota checks and retries use the same client ID.
create function shasha_private.save_clipboard(item_id uuid, item_content text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); existing public.clipboard_items; n integer; bytes bigint;
begin
  if uid is null or not shasha_private.is_approved() then raise exception 'Forbidden' using errcode='42501'; end if;
  if item_id is null or item_content is null or octet_length(item_content) not between 1 and 65536 then
    raise exception 'Invalid clipboard text' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text, 4142));
  select * into existing from public.clipboard_items where id=item_id;
  if found then
    if existing.owner_id=uid and existing.content=item_content and (existing.expires_at is null or existing.expires_at>now()) then return item_id; end if;
    raise exception 'Item unavailable' using errcode='42501';
  end if;
  select count(*),coalesce(sum(octet_length(content)),0) into n,bytes
    from public.clipboard_items where owner_id=uid;
  if n>=500 or bytes+octet_length(item_content)>5242880 then raise exception 'Clipboard quota reached' using errcode='54000'; end if;
  insert into shasha_private.clipboard_rate_limits(owner_id,window_start,attempts) values(uid,now(),1)
  on conflict (owner_id) do update set
    window_start=case when shasha_private.clipboard_rate_limits.window_start<=now()-interval '1 minute' then now() else shasha_private.clipboard_rate_limits.window_start end,
    attempts=case when shasha_private.clipboard_rate_limits.window_start<=now()-interval '1 minute' then 1 else shasha_private.clipboard_rate_limits.attempts+1 end
  where shasha_private.clipboard_rate_limits.window_start<=now()-interval '1 minute' or shasha_private.clipboard_rate_limits.attempts<30;
  if not found then raise exception 'Too many clipboard items' using errcode='54000'; end if;
  insert into public.clipboard_items(id,owner_id,content) values(item_id,uid,item_content);
  return item_id;
end;
$$;
revoke all on function shasha_private.save_clipboard(uuid,text) from public,anon,authenticated;
grant execute on function shasha_private.save_clipboard(uuid,text) to authenticated;
create function public.save_clipboard(item_id uuid,item_content text) returns uuid
language sql security invoker set search_path = '' as $$ select shasha_private.save_clipboard(item_id,item_content) $$;
revoke all on function public.save_clipboard(uuid,text) from public,anon,authenticated;
grant execute on function public.save_clipboard(uuid,text) to authenticated;
commit;
