-- Stage 2: apply only after the endpoint and web/Windows clients are deployed.
-- Preserve existing permissive policies for reference/recovery, but intersect
-- them with a deny for this bucket. The service-role backend bypasses RLS.
-- Recovery: fix the endpoint forward; do not reopen cached direct downloads.
begin;
create policy screenshot_download_endpoint_only
  on storage.objects as restrictive for select to anon, authenticated
  using (bucket_id <> 'shasha-media');
commit;
