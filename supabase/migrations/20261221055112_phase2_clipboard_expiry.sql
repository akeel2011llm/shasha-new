-- Draft: expiry is optional and must be selected by the item owner.
begin;
create function shasha_private.set_clipboard_expiry(target uuid, expiry timestamptz)
returns boolean language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();
begin
 if uid is null or not shasha_private.is_approved() then raise exception 'Forbidden' using errcode='42501'; end if;
 if expiry is not null and (expiry<=now() or expiry>now()+interval '10 years') then raise exception 'Invalid expiry' using errcode='22023'; end if;
 update public.clipboard_items set expires_at=expiry
  where id=target and owner_id=uid and (expires_at is null or expires_at>now());
 return found;
end;
$$;
revoke all on function shasha_private.set_clipboard_expiry(uuid,timestamptz) from public,anon,authenticated;
grant execute on function shasha_private.set_clipboard_expiry(uuid,timestamptz) to authenticated;
create function public.set_clipboard_expiry(target uuid,expiry timestamptz) returns boolean
language sql security invoker set search_path='' as $$ select shasha_private.set_clipboard_expiry(target,expiry) $$;
revoke all on function public.set_clipboard_expiry(uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.set_clipboard_expiry(uuid,timestamptz) to authenticated;
-- The user explicitly selects expiry. RLS blocks reads immediately; cron later removes expired data.
select cron.schedule('shasha-clipboard-expiry','17 3 * * *',
 'delete from public.clipboard_items where expires_at is not null and expires_at<=now()');
commit;
