-- Dedicated development project. Keep the Resend sending-only key in Vault.
begin;
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;
-- pg_net stores pending HTTP headers temporarily. Never allow client roles to read them.
revoke all on schema net from public, anon, authenticated;
revoke all on all tables in schema net from public, anon, authenticated;
revoke all on all functions in schema net from public, anon, authenticated;
-- testable worker begins
create table shasha_private.approval_notifications (
  id uuid not null default gen_random_uuid() unique,
  applicant_id uuid not null references public.profiles(id) on delete cascade,
  admin_id uuid not null references public.profiles(id) on delete cascade,
  state text not null default 'queued' check (state in ('queued','sending','accepted','failed','cancelled')),
  created_at timestamptz not null default now(),
  attempts integer not null default 0 check (attempts between 0 and 3),
  first_attempt_at timestamptz,
  last_attempt_at timestamptz,
  next_attempt_at timestamptz not null default now(),
  request_id bigint,
  last_http_status integer,
  primary key (applicant_id, admin_id),
  check (applicant_id <> admin_id)
);
alter table shasha_private.approval_notifications enable row level security;
revoke all on shasha_private.approval_notifications from public, anon, authenticated;
create index approval_notifications_admin_idx on shasha_private.approval_notifications(admin_id);
create index approval_notifications_queue_idx on shasha_private.approval_notifications(next_attempt_at) where state = 'queued';

-- Invoker-only scheduled job; no client-controlled destination or public RPC.
create function shasha_private.process_approval_notifications() returns void
language plpgsql security invoker set search_path = '' as $$
declare
  notice shasha_private.approval_notifications;
  api_key text;
  recipient text;
  request bigint;
begin
  if not pg_try_advisory_xact_lock(729871210) then return; end if;

  -- A verified identity still needs explicit approval. Discover pending registrations
  -- independently of Auth (no network call or new trigger in the signup transaction).
  insert into shasha_private.approval_notifications(applicant_id,admin_id)
  select p.id, a.id from public.profiles p
  join auth.users u on u.id=p.id and u.email_confirmed_at is not null and u.email is not null
  cross join public.profiles a
  join auth.users au on au.id=a.id and au.email_confirmed_at is not null and au.email is not null
  where p.status='pending' and p.role='user' and a.status='approved' and a.role='admin'
  on conflict (applicant_id,admin_id) do nothing;

  -- Record provider acceptance, not inbox delivery. No response body or secret is retained.
  update shasha_private.approval_notifications n
  set state=case when r.status_code between 200 and 299 and not coalesce(r.timed_out,false) then 'accepted'
      when (r.status_code is null or r.status_code=429 or r.status_code>=500 or r.timed_out)
        and n.attempts<3 and n.first_attempt_at>now()-interval '20 hours' then 'queued'
      else 'failed' end,
      last_http_status=r.status_code, next_attempt_at=now()+interval '15 minutes', request_id=null
  from net._http_response r where n.state='sending' and n.request_id=r.id;

  -- A lost response is retried only within Resend's 24-hour idempotency window.
  update shasha_private.approval_notifications n set
    state=case when attempts<3 and first_attempt_at>now()-interval '20 hours' then 'queued' else 'failed' end,
    next_attempt_at=now()+interval '15 minutes', request_id=null
  where state='sending' and last_attempt_at<now()-interval '10 minutes';
  update shasha_private.approval_notifications set state='failed'
    where state='queued' and first_attempt_at<=now()-interval '20 hours';

  update shasha_private.approval_notifications n set state='cancelled'
  where n.state='queued' and (not exists (
    select 1 from public.profiles p join auth.users u on u.id=p.id
    where p.id=n.applicant_id and p.status='pending' and p.role='user'
      and u.email_confirmed_at is not null and u.email is not null
  ) or not exists (
    select 1 from public.profiles p join auth.users u on u.id=p.id
    where p.id=n.admin_id and p.status='approved' and p.role='admin'
      and u.email_confirmed_at is not null and u.email is not null
  ));

  select decrypted_secret into api_key from vault.decrypted_secrets where name='shasha_approval_resend_key';
  if api_key is null or length(api_key)<10 then return; end if;
  -- Pilot cap: four notification attempts in a rolling 24h. Reserve most free email capacity for OTP.
  if (select coalesce(sum(attempts),0) from shasha_private.approval_notifications
      where last_attempt_at>now()-interval '24 hours')>=4 then return; end if;

  select n.* into notice from shasha_private.approval_notifications n
  where n.state='queued' and n.next_attempt_at<=now() and n.attempts<3
  order by n.created_at,n.id limit 1 for update skip locked;
  if not found then return; end if;
  -- Resolve the recipient from current verified Auth data, never from a client or message payload.
  select u.email into recipient from public.profiles p join auth.users u on u.id=p.id
  where p.id=notice.admin_id and p.status='approved' and p.role='admin' and u.email_confirmed_at is not null;
  if recipient is null then return; end if;
  request := net.http_post(
    url := 'https://api.resend.com/emails',
    headers := jsonb_build_object('Authorization','Bearer '||api_key,'Content-Type','application/json',
      'Idempotency-Key','shasha-approval/'||notice.id::text),
    body := jsonb_build_object('from','Shasha <noreply@shasha.gulfit.me>','to',jsonb_build_array(recipient),
      'subject','Shasha: New account awaiting approval',
      'text','A new user has verified their email and is awaiting approval. Sign in to Shasha as an administrator and open User approvals. For security, this email contains no approval link. No action is taken automatically.'),
    timeout_milliseconds := 10000
  );
  update shasha_private.approval_notifications set
    state='sending', attempts=attempts+1, first_attempt_at=coalesce(first_attempt_at,now()),
    last_attempt_at=now(), request_id=request
  where id=notice.id;
end;
$$;
revoke all on function shasha_private.process_approval_notifications() from public, anon, authenticated;
-- cron setup
select cron.schedule('shasha-approval-notifications','*/2 * * * *',
  'select shasha_private.process_approval_notifications()');
commit;
