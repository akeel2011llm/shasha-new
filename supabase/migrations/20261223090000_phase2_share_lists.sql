-- Owner-only recipient lists for text and screenshot sharing.
-- Existing add/revoke RPC contracts are unchanged. No client role receives
-- direct access to the private share tables.
begin;

-- Screenshot shares already record who and what, but not when. Existing rows
-- receive the migration timestamp; new rows receive the current time.
alter table shasha_private.screenshot_shares
  add column if not exists created_at timestamptz not null default now();

-- Both functions return only shares attached to live items owned by the
-- caller. Approved recipients and administrators get an empty list for items
-- they do not own; they never gain access to another owner's recipient list.
create function shasha_private.list_clipboard_shares()
returns table(item_id uuid, recipient_email text, recipient_status text, shared_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare owner uuid := auth.uid();
begin
  if owner is null or not shasha_private.is_approved() then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  return query
    select s.item_id, u.email::text, p.status::text, s.created_at
    from shasha_private.clipboard_shares s
    join public.clipboard_items i on i.id = s.item_id
    join public.profiles p on p.id = s.recipient_id
    join auth.users u on u.id = s.recipient_id
    where i.owner_id = owner
      and (i.expires_at is null or i.expires_at > now())
    order by s.created_at, lower(u.email);
end;
$$;

revoke all on function shasha_private.list_clipboard_shares() from public, anon, authenticated;
grant execute on function shasha_private.list_clipboard_shares() to authenticated;

create function public.list_clipboard_shares()
returns table(item_id uuid, recipient_email text, recipient_status text, shared_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select * from shasha_private.list_clipboard_shares()
$$;

revoke all on function public.list_clipboard_shares() from public, anon, authenticated;
grant execute on function public.list_clipboard_shares() to authenticated;

create function shasha_private.list_screenshot_shares()
returns table(item_id uuid, recipient_email text, recipient_status text, shared_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare owner uuid := auth.uid();
begin
  if owner is null or not shasha_private.is_approved() then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  return query
    select s.item_id, u.email::text, p.status::text, s.created_at
    from shasha_private.screenshot_shares s
    join public.screenshot_items i on i.id = s.item_id
    join public.profiles p on p.id = s.recipient_id
    join auth.users u on u.id = s.recipient_id
    where i.owner_id = owner and i.status = 'active'
      and (i.expires_at is null or i.expires_at > now())
    order by s.created_at, lower(u.email);
end;
$$;

revoke all on function shasha_private.list_screenshot_shares() from public, anon, authenticated;
grant execute on function shasha_private.list_screenshot_shares() to authenticated;

create function public.list_screenshot_shares()
returns table(item_id uuid, recipient_email text, recipient_status text, shared_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select * from shasha_private.list_screenshot_shares()
$$;

revoke all on function public.list_screenshot_shares() from public, anon, authenticated;
grant execute on function public.list_screenshot_shares() to authenticated;

commit;
