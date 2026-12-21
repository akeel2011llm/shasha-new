-- Draft, do not apply until ordinary-session authorization tests pass.
begin;
create table shasha_private.clipboard_shares (
 item_id uuid not null references public.clipboard_items(id) on delete cascade,
 recipient_id uuid not null references public.profiles(id) on delete cascade,
 created_at timestamptz not null default now(),
 primary key(item_id,recipient_id)
);
create index clipboard_shares_recipient_idx on shasha_private.clipboard_shares(recipient_id,item_id);
revoke all on shasha_private.clipboard_shares from public,anon,authenticated;
create table shasha_private.clipboard_share_rate_limits (
 owner_id uuid primary key references public.profiles(id) on delete cascade,
 window_start timestamptz not null,
 attempts integer not null check (attempts between 1 and 30)
);
revoke all on shasha_private.clipboard_share_rate_limits from public,anon,authenticated;
create function shasha_private.can_read_shared_clipboard(target uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select shasha_private.is_approved() and exists (
   select 1 from shasha_private.clipboard_shares s
   join public.clipboard_items i on i.id=s.item_id
   join public.profiles owner on owner.id=i.owner_id
   join auth.users identity on identity.id=owner.id
   where s.item_id=target and s.recipient_id=auth.uid()
     and owner.status='approved' and identity.email_confirmed_at is not null
     and (i.expires_at is null or i.expires_at>now())
 );
$$;
revoke all on function shasha_private.can_read_shared_clipboard(uuid) from public,anon,authenticated;
grant execute on function shasha_private.can_read_shared_clipboard(uuid) to authenticated;
create policy clipboard_recipient_read on public.clipboard_items for select to authenticated
 using ((select shasha_private.can_read_shared_clipboard(id)));

create function shasha_private.manage_clipboard_share(target uuid, recipient_email text, enable_share boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare recipient uuid; uid uuid:=auth.uid();
begin
 if uid is null or not shasha_private.is_approved() then raise exception 'Forbidden' using errcode='42501'; end if;
 if enable_share is null or recipient_email is null or length(recipient_email)>254 then raise exception 'Invalid request' using errcode='22023'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text,4143));
 if not exists(select 1 from public.clipboard_items where id=target and owner_id=uid and (expires_at is null or expires_at>now())) then raise exception 'Unavailable' using errcode='42501'; end if;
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
   if (select count(*) from shasha_private.clipboard_shares where item_id=target)>=25 and not exists(select 1 from shasha_private.clipboard_shares where item_id=target and recipient_id=recipient) then return false; end if;
   insert into shasha_private.clipboard_shares(item_id,recipient_id) values(target,recipient) on conflict do nothing;
 else
   delete from shasha_private.clipboard_shares where item_id=target and recipient_id=recipient;
 end if;
 return true;
end;
$$;
revoke all on function shasha_private.manage_clipboard_share(uuid,text,boolean) from public,anon,authenticated;
grant execute on function shasha_private.manage_clipboard_share(uuid,text,boolean) to authenticated;
create function public.manage_clipboard_share(target uuid,recipient_email text,enable_share boolean) returns boolean
language sql security invoker set search_path='' as $$ select shasha_private.manage_clipboard_share(target,recipient_email,enable_share) $$;
revoke all on function public.manage_clipboard_share(uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.manage_clipboard_share(uuid,text,boolean) to authenticated;
commit;
