-- The scheduled cleanup HTTP call previously used pgsql-http's default 5 second
-- libcurl timeout. Normal cleanup (including draining legacy flattened copies)
-- can approach or exceed 5 seconds from pg_cron, which produced intermittent
-- 'Screenshot cleanup failed' errors even though cleanup is idempotent and
-- retried every 10 minutes. Raise the session timeout before the request. The
-- secret and headers still never appear in logs.
begin;
create or replace function shasha_private.run_screenshot_cleanup() returns void
language plpgsql security invoker set search_path='' as $$
declare secret text; project_url text; result_status integer;
begin
 select decrypted_secret into secret from vault.decrypted_secrets where name='shasha_storage_cleanup_service_key';
 select decrypted_secret into project_url from vault.decrypted_secrets where name='shasha_project_url';
 if secret is null or secret not like 'sb_secret_%' or project_url is null or project_url !~ '^https://[a-z0-9-]+\.supabase\.co$' then return; end if;
 begin
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS','20000');
  select r.status into result_status from extensions.http((
   'POST',project_url||'/functions/v1/screenshot-cleanup',
   array[extensions.http_header('apikey',secret)],'application/json','{}'
  )::extensions.http_request) r;
  if result_status<>204 then raise exception 'Screenshot cleanup failed'; end if;
 exception when others then
  raise exception 'Screenshot cleanup failed';
 end;
end;
$$;
revoke all on function shasha_private.run_screenshot_cleanup() from public,anon,authenticated;
commit;
