-- Dedicated Shasha project only. All new identities are pending even after email verification.
begin;
create schema shasha_private;
revoke all on schema shasha_private from public, anon, authenticated;
grant usage on schema shasha_private to authenticated;
create type public.account_status as enum ('pending', 'approved', 'rejected', 'suspended', 'removed');
create type public.account_role as enum ('user', 'admin');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  status public.account_status not null default 'pending',
  role public.account_role not null default 'user',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.account_audit (
  id bigint generated always as identity primary key,
  actor_id uuid not null references public.profiles(id) on delete restrict,
  target_id uuid not null references public.profiles(id) on delete restrict,
  previous_status public.account_status not null,
  new_status public.account_status not null,
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
alter table public.account_audit enable row level security;
revoke all on public.profiles, public.account_audit from public, anon, authenticated;
grant select on public.profiles to authenticated;

-- Current identity confirmation and approval, never user-editable JWT metadata.
create function shasha_private.is_approved() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p join auth.users u on u.id = p.id
    where p.id = auth.uid() and p.status = 'approved'
      and u.email_confirmed_at is not null and u.email is not null
  );
$$;
create function shasha_private.is_active_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select shasha_private.is_approved() and exists (
    select 1 from public.profiles where id = auth.uid() and role = 'admin'
  );
$$;
-- Only invoker wrappers are exposed via PostgREST. Privileged implementations remain in an unexposed schema.
revoke all on function shasha_private.is_approved(), shasha_private.is_active_admin() from public, anon, authenticated;
grant execute on function shasha_private.is_approved(), shasha_private.is_active_admin() to authenticated;
create function public.is_approved() returns boolean language sql stable security invoker set search_path = '' as $$ select shasha_private.is_approved() $$;
create function public.is_active_admin() returns boolean language sql stable security invoker set search_path = '' as $$ select shasha_private.is_active_admin() $$;
revoke all on function public.is_approved(), public.is_active_admin() from public, anon, authenticated;
grant execute on function public.is_approved(), public.is_active_admin() to authenticated;

-- Pending users may read only their own account status. No direct client writes.
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or ((select public.is_active_admin()) and role = 'user'));

create function shasha_private.sync_identity_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id,email) values (new.id,new.email)
  on conflict (id) do update set email = excluded.email, updated_at = now();
  return new;
end;
$$;
revoke all on function shasha_private.sync_identity_profile() from public, anon, authenticated;
create trigger shasha_identity_profile after insert or update of email on auth.users
  for each row execute function shasha_private.sync_identity_profile();

-- A dedicated project may already contain the owner's newly created auth account.
insert into public.profiles (id,email) select id,email from auth.users on conflict (id) do nothing;

create function shasha_private.set_account_status(target_id uuid, new_status public.account_status)
returns public.profiles
language plpgsql security definer set search_path = '' as $$
declare
  target public.profiles;
  previous public.account_status;
begin
  if not shasha_private.is_active_admin() then raise exception 'Forbidden' using errcode='42501'; end if;
  select * into target from public.profiles where id = target_id for update;
  if not found or target.role = 'admin' or target.id = auth.uid() then
    raise exception 'Account unavailable or protected' using errcode='42501';
  end if;
  previous := target.status;
  -- Removed is terminal; approval requires a verified email. Duplicate updates do not create audit entries.
  if previous = new_status then return target; end if;
  if not (
    (previous = 'pending' and new_status in ('approved','rejected','removed')) or
    (previous = 'approved' and new_status in ('suspended','removed')) or
    (previous in ('rejected','suspended') and new_status in ('approved','removed'))
  ) then raise exception 'Invalid account transition' using errcode='22023'; end if;
  if new_status = 'approved' and not exists (
    select 1 from auth.users where id = target.id and email_confirmed_at is not null and email is not null
  ) then raise exception 'Verified email required' using errcode='22023'; end if;
  update public.profiles set status = new_status, updated_at = now() where id = target.id returning * into target;
  insert into public.account_audit (actor_id,target_id,previous_status,new_status)
  values (auth.uid(),target.id,previous,new_status);
  return target;
end;
$$;
revoke all on function shasha_private.set_account_status(uuid,public.account_status) from public, anon, authenticated;
grant execute on function shasha_private.set_account_status(uuid,public.account_status) to authenticated;
create function public.set_account_status(target_id uuid,new_status public.account_status)
returns public.profiles language sql security invoker set search_path = '' as $$ select shasha_private.set_account_status(target_id,new_status) $$;
revoke all on function public.set_account_status(uuid,public.account_status) from public, anon, authenticated;
grant execute on function public.set_account_status(uuid,public.account_status) to authenticated;

-- No user file access until Phase 2 implements ownership/quotas and tested object policies.
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('shasha-media','shasha-media',false,5242880,array['image/png','image/jpeg','image/webp'])
on conflict (id) do nothing;
commit;
