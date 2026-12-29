-- Draft. Scheduler reads the legacy service-role key from Vault only.
-- Set up the secret manually, never place the value in this migration.
begin;
create function shasha_private.run_screenshot_cleanup() returns void
language plpgsql security invoker set search_path='' as $$
declare secret text; project_url text; result_status integer;
begin
 select decrypted_secret into secret from vault.decrypted_secrets where name='shasha_storage_cleanup_service_key';
 select decrypted_secret into project_url from vault.decrypted_secrets where name='shasha_project_url';
 if secret is null or secret not like 'eyJ%' or project_url is null or project_url !~ '^https://[a-z0-9-]+\.supabase\.co$' then return; end if;
 begin
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS','20000');
  select r.status into result_status from extensions.http((
   'POST',project_url||'/functions/v1/screenshot-cleanup',
   array[extensions.http_header('Authorization','Bearer '||secret),extensions.http_header('apikey',secret)],
   'application/json','{}'
  )::extensions.http_request) r;
  if result_status<>204 then raise exception 'Screenshot cleanup failed'; end if;
 exception when others then
  -- Never include headers, tokens, paths or user content in logs.
  raise exception 'Screenshot cleanup failed';
 end;
end;
$$;
revoke all on function shasha_private.run_screenshot_cleanup() from public,anon,authenticated;
select cron.schedule('shasha-screenshot-cleanup','*/10 * * * *',
 'select shasha_private.run_screenshot_cleanup()');
commit;
