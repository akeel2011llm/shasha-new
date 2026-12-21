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
   if existing.owner_id=uid and existing.byte_size=size_bytes and existing.mime_type=image_type and existing.status='pending' then return existing.object_path; end if;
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
 where i.id=item_id and i.owner_id=uid and i.status='pending'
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
-- Storage access remains denied until read, sharing and cleanup policies are complete.
commit;
