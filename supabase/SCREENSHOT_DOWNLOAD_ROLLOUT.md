# Authenticated screenshot downloads

## Reason

Direct private Storage GETs intermittently returned cached HTTP 200 responses
after share revocation. Neither zero object cache lifetime nor request
`Cache-Control: no-cache` reliably prevented this. A query nonce alone is not
an authorization boundary.

## New boundary

Clients POST an item ID and `image`/`base` selector to `screenshot-download`.
The endpoint verifies the ordinary identity, resolves the current database
grant, privately fetches the metadata-derived object, and resolves the grant
again before responding. Every response has browser/CDN no-store directives.
No signed URLs, public buckets, caller-provided paths or direct-Storage fallback.
The database resolver enforces approval, ownership/share, expiry, active status
and a per-user rate limit. Flat rows serve their single object at `object_path`.
One-copy layered rows store only the redacted base at `object_path/base`; the
resolver serves that base for both `image` and `base` selectors because every
active share of a layered row grants its redacted base and editable layers
(copy-on-edit only). Legacy flattened objects of layered rows are never served.

The second migration adds a restrictive Storage SELECT policy blocking direct
reads for anonymous/authenticated clients in `shasha-media`. It changes no data
and leaves other buckets alone. The backend service role still fetches bytes
only after the ordinary caller's authorization succeeds.

## Ordered rollout

1. Confirm project/account/branch and count existing screenshot/share rows.
   The currently connected project is labelled **Shasha-Dev**, production branch,
   and is still shared by the public app; no separate production project exists.
2. Apply only `20261227090000_screenshot_download_authorization.sql`, record it
   in migration history, and deploy the JWT-verified `screenshot-download`.
3. Live-test ordinary owner/recipient authorization, layer denial/grants,
   suspension, expiry, revocation, repeat identical POSTs and response cache
   headers. Do not use service-role requests as authorization evidence.
4. Deploy updated web client and build the Windows client. Confirm no direct
   Storage downloads remain. Old already-open web tabs will need a reload.
5. Apply `20261227090100_screenshot_download_lockdown.sql` and record history.
6. Verify direct Storage GET/list/sign attempts fail for ordinary users,
   the new endpoint still works, and screenshot/share counts are unchanged.
   Prewarmed legacy URLs can remain in the managed CDN for their previous
   lifetime: they cannot be treated as revoked until their caches are drained
   or invalidated and the old URL is retested. Previously downloaded copies
   cannot be recalled.
7. Repeat exact-EXE capture/annotation/share/revocation checks before public
   Windows replacement. Do not claim all release/security gates are complete.

## One-copy layered storage (applied 29 December 2026)

`20261229090000_phase2_screenshot_single_copy.sql` redefines
`resolve_screenshot_download` after dropping the old layer-share helper and
column. Layered rows count only their redacted base PNG, expose only
`object_path || '/base'` through the endpoint for the owner or any active
share recipient, and keep legacy flattened objects in the private
`screenshot_legacy_objects` cleanup queue. `screenshot-download` v2,
`screenshot-upload` v12 and `screenshot-cleanup` v6 were deployed with the
migration; production serves the merged frontend from commit `528e381`.

## Recovery

No data or objects are moved or deleted by these three endpoint migrations.
Keep the previous web deployment reference and published local-only Windows
0.1.4 artifact. Before stage 5, the previous web build remains operational.
After stage 5, do not roll back to a client that uses direct Storage downloads:
fix the endpoint/client forward. Keep the restrictive policy in place on errors.
The authorization resolver can remain installed unused without changing data.
Do not reset the database or undo staged replacement/cleanup migrations.
For the one-copy migration, legacy flattened objects remain listed in the
private cleanup queue until the cleanup worker removes them; do not restore
old Storage policies or manually overwrite live paths.

Any decision to reopen legacy Storage reads is a security downgrade and needs
explicit owner confirmation; it is not the normal rollback procedure.

## Cleanup timeout (applied 29 December 2026)

`20261229100000_phase2_screenshot_cleanup_timeout.sql` increases pgsql-http's
request timeout to 20 seconds in `shasha_private.run_screenshot_cleanup()`. Before
this change, cron failures consistently stopped at about 5.04 seconds, matching
the extension's default timeout; successful cleanup calls took about 4.0-4.8
seconds. Direct authenticated calls to `screenshot-cleanup` returned 204, and
the six queued legacy flattened objects were drained. Local and remote migration
history match through `20261229100000`. Confirm later cron runs after this
migration before treating scheduled cleanup reliability as proven.
