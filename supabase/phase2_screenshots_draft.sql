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
-- No grants or policies yet. Objects are not automatically published.
commit;
