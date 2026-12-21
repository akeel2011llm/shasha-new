-- Draft: no client write or storage access is granted until the upload service,
-- ownership checks, quotas, cleanup and ordinary-session tests are complete.
begin;
create table public.screenshot_items (
 id uuid primary key,
 owner_id uuid not null references public.profiles(id) on delete restrict,
 object_path text not null unique,
 byte_size integer not null check(byte_size between 1 and 5242880),
 mime_type text not null check(mime_type in ('image/png','image/jpeg','image/webp')),
 status text not null check(status in ('pending','active','deleting')),
 created_at timestamptz not null default now(),
 expires_at timestamptz,
 check(object_path=owner_id::text||'/'||id::text)
);
create index screenshot_items_owner_idx on public.screenshot_items(owner_id,created_at desc);
create index screenshot_items_expiry_idx on public.screenshot_items(expires_at) where expires_at is not null;
alter table public.screenshot_items enable row level security;
revoke all on public.screenshot_items from public,anon,authenticated;
grant select on public.screenshot_items to authenticated;
create policy screenshot_owner_read on public.screenshot_items for select to authenticated
 using (owner_id=(select auth.uid()) and (select public.is_approved())
        and status='active' and (expires_at is null or expires_at>now()));
-- Reserve quota atomically. No Storage insert permission is granted to clients;
-- a validated server-side upload service must complete each reservation.
create function shasha_private.reserve_screenshot(item_id uuid, size_bytes integer, image_type text)
returns text language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); existing public.screenshot_items; total bigint; n integer; path text;
begin
 if uid is null or not shasha_private.is_approved() then raise exception 'Forbidden' using errcode='42501'; end if;
 if item_id is null or size_bytes is null or size_bytes not between 1 and 5242880 or image_type not in ('image/png','image/jpeg','image/webp') then
  raise exception 'Invalid screenshot' using errcode='22023';
 end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text,4144));
 select * into existing from public.screenshot_items where id=item_id;
 if found then
   if existing.owner_id=uid and existing.byte_size=size_bytes and existing.mime_type=image_type
     and (existing.status='active' or (existing.status='pending' and existing.created_at>now()-interval '20 minutes'))
     and (existing.expires_at is null or existing.expires_at>now()) then return existing.object_path; end if;
   raise exception 'Unavailable' using errcode='42501';
 end if;
 select count(*),coalesce(sum(byte_size),0) into n,total from public.screenshot_items where owner_id=uid;
 if n>=100 or total+size_bytes>26214400 then raise exception 'Screenshot quota exceeded' using errcode='54000'; end if;
 path:=uid::text||'/'||item_id::text;
 insert into public.screenshot_items(id,owner_id,object_path,byte_size,mime_type,status) values(item_id,uid,path,size_bytes,image_type,'pending');
 return path;
end;
$$;
revoke all on function shasha_private.reserve_screenshot(uuid,integer,text) from public,anon,authenticated;
grant execute on function shasha_private.reserve_screenshot(uuid,integer,text) to authenticated;
create function public.reserve_screenshot(item_id uuid,size_bytes integer,image_type text) returns text
language sql security invoker set search_path='' as $$ select shasha_private.reserve_screenshot(item_id,size_bytes,image_type) $$;
revoke all on function public.reserve_screenshot(uuid,integer,text) from public,anon,authenticated;
grant execute on function public.reserve_screenshot(uuid,integer,text) to authenticated;
-- A storage object becomes visible only after matching metadata is present and
-- the owner is still approved. The Storage API remains private.
create function shasha_private.finalize_screenshot(item_id uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();
begin
 if uid is null or not shasha_private.is_approved() then raise exception 'Forbidden' using errcode='42501'; end if;
 update public.screenshot_items i set status='active'
 where i.id=item_id and i.owner_id=uid and i.status in ('pending','active') and (i.expires_at is null or i.expires_at>now())
   and exists(select 1 from storage.objects o where o.bucket_id='shasha-media' and o.name=i.object_path
     and (o.metadata->>'size')::bigint=i.byte_size and o.metadata->>'mimetype'=i.mime_type);
 return found;
end;
$$;
revoke all on function shasha_private.finalize_screenshot(uuid) from public,anon,authenticated;
grant execute on function shasha_private.finalize_screenshot(uuid) to authenticated;
create function public.finalize_screenshot(item_id uuid) returns boolean
language sql security invoker set search_path='' as $$ select shasha_private.finalize_screenshot(item_id) $$;
revoke all on function public.finalize_screenshot(uuid) from public,anon,authenticated;
grant execute on function public.finalize_screenshot(uuid) to authenticated;
create table shasha_private.screenshot_shares (
 item_id uuid not null references public.screenshot_items(id) on delete cascade,
 recipient_id uuid not null references public.profiles(id) on delete cascade,
 primary key(item_id,recipient_id)
);
create index screenshot_shares_recipient_idx on shasha_private.screenshot_shares(recipient_id,item_id);
revoke all on shasha_private.screenshot_shares from public,anon,authenticated;
create function shasha_private.can_read_shared_screenshot(target uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select shasha_private.is_approved() and exists (
  select 1 from shasha_private.screenshot_shares s
  join public.screenshot_items i on i.id=s.item_id
  join public.profiles p on p.id=i.owner_id
  join auth.users u on u.id=p.id
  where s.item_id=target and s.recipient_id=auth.uid() and p.status='approved'
   and u.email_confirmed_at is not null and i.status='active'
   and (i.expires_at is null or i.expires_at>now())
 );
$$;
revoke all on function shasha_private.can_read_shared_screenshot(uuid) from public,anon,authenticated;
grant execute on function shasha_private.can_read_shared_screenshot(uuid) to authenticated;
create policy screenshot_recipient_read on public.screenshot_items for select to authenticated
 using ((select shasha_private.can_read_shared_screenshot(id)));
-- No public bucket and no direct INSERT/UPDATE/DELETE grant. Object reads
-- require the same fresh RLS checks as the corresponding active metadata.
create policy screenshot_object_read on storage.objects for select to authenticated
 using (bucket_id='shasha-media' and exists (
  select 1 from public.screenshot_items i where i.object_path=storage.objects.name
  and i.status='active' and (i.expires_at is null or i.expires_at>now())
  and (select public.is_approved())
 ));
create function shasha_private.manage_screenshot_share(target uuid,recipient_email text,enable_share boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare recipient uuid;uid uuid:=auth.uid();
begin
 if uid is null or not shasha_private.is_approved() then raise exception 'Forbidden' using errcode='42501'; end if;
 if enable_share is null or recipient_email is null or length(recipient_email)>254 then raise exception 'Invalid request' using errcode='22023'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text,4143));
 if not exists(select 1 from public.screenshot_items where id=target and owner_id=uid and status='active' and (expires_at is null or expires_at>now())) then raise exception 'Unavailable' using errcode='42501'; end if;
 insert into shasha_private.clipboard_share_rate_limits(owner_id,window_start,attempts) values(uid,now(),1)
 on conflict(owner_id) do update set
  window_start=case when shasha_private.clipboard_share_rate_limits.window_start<=now()-interval '1 minute' then now() else shasha_private.clipboard_share_rate_limits.window_start end,
  attempts=case when shasha_private.clipboard_share_rate_limits.window_start<=now()-interval '1 minute' then 1 else shasha_private.clipboard_share_rate_limits.attempts+1 end
 where shasha_private.clipboard_share_rate_limits.window_start<=now()-interval '1 minute' or shasha_private.clipboard_share_rate_limits.attempts<30;
 if not found then return false; end if;
 select p.id into recipient from public.profiles p join auth.users u on u.id=p.id
 where lower(u.email)=lower(btrim(recipient_email)) and u.email_confirmed_at is not null and (not enable_share or p.status='approved') and p.id<>uid;
 if recipient is null then return false; end if;
 if enable_share then
  if (select count(*) from shasha_private.screenshot_shares where item_id=target)>=25 and not exists(select 1 from shasha_private.screenshot_shares where item_id=target and recipient_id=recipient) then return false; end if;
  insert into shasha_private.screenshot_shares(item_id,recipient_id) values(target,recipient) on conflict do nothing;
 else delete from shasha_private.screenshot_shares where item_id=target and recipient_id=recipient; end if;
 return true;
end;
$$;
revoke all on function shasha_private.manage_screenshot_share(uuid,text,boolean) from public,anon,authenticated;
grant execute on function shasha_private.manage_screenshot_share(uuid,text,boolean) to authenticated;
create function public.manage_screenshot_share(target uuid,recipient_email text,enable_share boolean) returns boolean
language sql security invoker set search_path='' as $$ select shasha_private.manage_screenshot_share(target,recipient_email,enable_share) $$;
revoke all on function public.manage_screenshot_share(uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.manage_screenshot_share(uuid,text,boolean) to authenticated;
create function shasha_private.mark_screenshot_deleting(target uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not shasha_private.is_approved() then raise exception 'Forbidden' using errcode='42501'; end if;
 update public.screenshot_items set status='deleting' where id=target and owner_id=auth.uid() and status='active';
 return found;
end;
$$;
revoke all on function shasha_private.mark_screenshot_deleting(uuid) from public,anon,authenticated;
grant execute on function shasha_private.mark_screenshot_deleting(uuid) to authenticated;
create function public.mark_screenshot_deleting(target uuid) returns boolean
language sql security invoker set search_path='' as $$ select shasha_private.mark_screenshot_deleting(target) $$;
revoke all on function public.mark_screenshot_deleting(uuid) from public,anon,authenticated;
grant execute on function public.mark_screenshot_deleting(uuid) to authenticated;
create function shasha_private.set_screenshot_expiry(target uuid,expiry timestamptz) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not shasha_private.is_approved() then raise exception 'Forbidden' using errcode='42501'; end if;
 if expiry is not null and (expiry<=now() or expiry>now()+interval '10 years') then raise exception 'Invalid expiry' using errcode='22023'; end if;
 update public.screenshot_items set expires_at=expiry where id=target and owner_id=auth.uid() and status='active' and (expires_at is null or expires_at>now());
 return found;
end;
$$;
revoke all on function shasha_private.set_screenshot_expiry(uuid,timestamptz) from public,anon,authenticated;
grant execute on function shasha_private.set_screenshot_expiry(uuid,timestamptz) to authenticated;
create function public.set_screenshot_expiry(target uuid,expiry timestamptz) returns boolean
language sql security invoker set search_path='' as $$ select shasha_private.set_screenshot_expiry(target,expiry) $$;
revoke all on function public.set_screenshot_expiry(uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.set_screenshot_expiry(uuid,timestamptz) to authenticated;
commit;
