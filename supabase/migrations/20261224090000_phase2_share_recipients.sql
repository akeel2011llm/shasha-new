-- Approved-recipient directory for the owner share picker.
-- Approved callers may see verified, approved accounts' emails (never pending,
-- rejected, suspended, removed or unverified identities) and never themselves.
-- Sharing itself is still performed and validated by manage_*_share RPCs.
begin;

create function shasha_private.list_share_recipients()
returns table(email text)
language plpgsql stable security definer set search_path = '' as $$
declare caller uuid := auth.uid();
begin
  if caller is null or not shasha_private.is_approved() then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  return query
    select u.email::text
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.status = 'approved'
      and u.email_confirmed_at is not null
      and u.email is not null
      and p.id <> caller
    order by lower(u.email)
    limit 1000;
end;
$$;

revoke all on function shasha_private.list_share_recipients() from public, anon, authenticated;
grant execute on function shasha_private.list_share_recipients() to authenticated;

create function public.list_share_recipients()
returns table(email text)
language sql stable security invoker set search_path = '' as $$
  select * from shasha_private.list_share_recipients()
$$;

revoke all on function public.list_share_recipients() from public, anon, authenticated;
grant execute on function public.list_share_recipients() to authenticated;

commit;
