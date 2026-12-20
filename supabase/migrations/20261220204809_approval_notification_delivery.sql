-- Replace the initial pg_net transport before configuring the Vault key.
-- Hosted pg_net request-table privileges could not be fully revoked by postgres.
-- Synchronous HTTP avoids storing authorization headers in a shared request table.
begin;
create extension if not exists http with schema extensions;
-- testable worker begins
create or replace function shasha_private.process_approval_notifications() returns void
language plpgsql security invoker set search_path = '' as $$
declare
  notice shasha_private.approval_notifications;
  api_key text;
  recipient text;
  result_status integer;
begin
  if not pg_try_advisory_xact_lock(729871210) then return; end if;
  insert into shasha_private.approval_notifications(applicant_id,admin_id)
  select p.id,a.id from public.profiles p
  join auth.users u on u.id=p.id and u.email_confirmed_at is not null and u.email is not null
  cross join public.profiles a
  join auth.users au on au.id=a.id and au.email_confirmed_at is not null and au.email is not null
  where p.status='pending' and p.role='user' and a.status='approved' and a.role='admin'
  on conflict (applicant_id,admin_id) do nothing;

  update shasha_private.approval_notifications set state='failed',request_id=null
    where state in ('queued','sending') and first_attempt_at<=now()-interval '20 hours';
  update shasha_private.approval_notifications n set state='cancelled',request_id=null
  where n.state in ('queued','sending') and (not exists (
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

  -- The reservation must have been committed by a previous invocation, so the
  -- random idempotency ID and first-attempt timestamp survive a crash during HTTP.
  select n.* into notice from shasha_private.approval_notifications n
  where n.state='sending' and n.request_id is null and n.first_attempt_at>now()-interval '20 hours'
  order by n.last_attempt_at,n.id limit 1 for update skip locked;
  if found then
    select u.email into recipient from public.profiles p join auth.users u on u.id=p.id
    where p.id=notice.admin_id and p.status='approved' and p.role='admin' and u.email_confirmed_at is not null;
    if recipient is null or not exists (select 1 from public.profiles p join auth.users u on u.id=p.id
      where p.id=notice.applicant_id and p.status='pending' and p.role='user' and u.email_confirmed_at is not null and u.email is not null) then
      update shasha_private.approval_notifications set state='cancelled' where id=notice.id;
      return;
    end if;
    begin
      -- The extension's documented default timeout is five seconds; run only in Cron.
      select r.status into result_status from extensions.http((
        'POST','https://api.resend.com/emails',
        array[extensions.http_header('Authorization','Bearer '||api_key),
          extensions.http_header('Idempotency-Key','shasha-approval/'||notice.id::text)],
        'application/json',jsonb_build_object('from','Shasha <noreply@shasha.gulfit.me>',
          'to',jsonb_build_array(recipient),'subject','Shasha: New account awaiting approval',
          'text','A new user has verified their email and is awaiting approval. Sign in to Shasha as an administrator and open User approvals. For security, this email contains no approval link. No action is taken automatically.')::text
      )::extensions.http_request) r;
    exception when others then
      -- Do not log request headers, response payloads or email addresses.
      result_status := null;
    end;
    update shasha_private.approval_notifications set
      state=case when result_status between 200 and 299 then 'accepted'
        when (result_status is null or result_status=429 or result_status>=500) and attempts<3
          and first_attempt_at>now()-interval '20 hours' then 'queued' else 'failed' end,
      last_http_status=result_status,next_attempt_at=now()+interval '15 minutes'
    where id=notice.id;
    return;
  end if;

  -- Reserve just one attempt, respecting the free-plan pilot cap.
  if (select coalesce(sum(attempts),0) from shasha_private.approval_notifications
      where last_attempt_at>now()-interval '24 hours')>=4 then return; end if;
  select n.* into notice from shasha_private.approval_notifications n
  where n.state='queued' and n.next_attempt_at<=now() and n.attempts<3
  order by n.created_at,n.id limit 1 for update skip locked;
  if not found then return; end if;
  update shasha_private.approval_notifications set state='sending', attempts=attempts+1,
    first_attempt_at=coalesce(first_attempt_at,now()),last_attempt_at=now(),request_id=null
  where id=notice.id;
end;
$$;
revoke all on function shasha_private.process_approval_notifications() from public, anon, authenticated;
-- cron setup
-- Existing two-minute Cron schedule continues with the new implementation.
commit;
