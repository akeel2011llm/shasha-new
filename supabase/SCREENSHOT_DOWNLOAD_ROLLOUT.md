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
The database resolver enforces approval, ownership/share, expiry, active status,
independent base-layer grants and a per-user rate limit.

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

## Recovery

No data or objects are moved or deleted by these migrations. Keep the previous
web deployment reference and published local-only Windows 0.1.4 artifact.
Before stage 5, the previous web build remains operational. After stage 5,
do not roll back to a client that uses direct Storage downloads: fix the
endpoint/client forward. Keep the restrictive policy in place on errors.
The authorization resolver can remain installed unused without changing data.
Do not reset the database or undo staged replacement/cleanup migrations.

Any decision to reopen legacy Storage reads is a security downgrade and needs
explicit owner confirmation; it is not the normal rollback procedure.
