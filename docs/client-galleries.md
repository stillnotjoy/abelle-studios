# Abelle Studios — private gallery pilot

This is an isolated, opt-in feature. Existing booking, payment, mail, calendar and folder-creation handlers are unchanged. The gallery is dispatched via the existing admin-tools function to avoid adding to Vercel’s function count. It is not enabled by default. Do not launch with real clients until the pilot succeeds.

## Test environment setup

1. Apply `supabase/client_galleries.sql` to a **test** Supabase project. The table has RLS and no public policies; only the server service role may access it.
2. In an existing or new Google Cloud project, enable Google Drive API and create a dedicated service account. No domain-wide delegation, no broad account access. Keep credentials out of Git, client bundles, logs and email. Use a separate test folder on Drive. Share only the dedicated gallery root with the service account as **Viewer**, and place a folder containing synthetic/test photos directly inside it. Do not turn on “anyone with the link”; existing client folders are untouched.
3. Set the following server-only **preview** environment variables. Never prefix these with VITE_:
   - `GALLERY_ENABLED=true` (only after all other setup).
   - `GALLERY_SESSION_SECRET`: independent random secret of at least 32 characters (e.g. output of `openssl rand -hex 32`).
   - `GALLERY_DRIVE_SERVICE_ACCOUNT_EMAIL`: service account email.
   - `GALLERY_DRIVE_PRIVATE_KEY`: private key, preserving PEM line breaks or literal escaped newlines.
   - `GALLERY_DRIVE_ROOT_FOLDER_ID`: the dedicated root folder's Drive ID.
   - Existing `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` must point to the correct **test** Supabase instance, and its admin login must have the existing admin app_metadata role. Existing VITE Supabase values for the preview must match that environment.
4. In the test admin dashboard, open Client galleries, enter a title and paste the **direct child folder** link. A newly created gallery is a draft and access code is shown once. Store the code securely. Publish when ready, then try the preview's `/gallery/<random-slug>` in an incognito window.
5. Verify: wrong code rejected, correct code opens only its own photos; test mobile layout; original download hash equals source photo hash; cross-gallery file ID denied; direct file URL without session denied; lock, unpublish, rotate code, and expiry deny subsequent requests. Test large files within runtime and bandwidth limits. Never share real client's code on public channels.
6. Confirm Google Drive API usage/terms and hosting plan/transfer costs before production. No paid tier or domain change is required by this code itself. Verify preview's deployment access configuration if sharing with a tester. Only after approval, apply migration and set secrets to production, publish a single consented pilot gallery, and then optionally map the subdomain.

## Design choices

- Access codes use 144 bits of randomness; stored as hashes only. Gallery URLs contain random identifiers, not customer names. HTTP-only, Secure, same-site cookies expire after 8 hours or gallery expiry, whichever is sooner; rotating the access code or unpublishing changes the session version. Admin actions use existing authenticated admin API. Every photo request revalidates gallery status, session and folder membership. Private responses are no-store. The app rejects non-image files and shortcuts. Client image previews are Drive thumbnails (where available), and download responses stream original bytes; no re-encoding.
- The pilot is deliberately flat: only the direct child folders of one explicitly shared Drive root and the image files directly inside them. A service account is used so the client never needs a Google account. Check that organization policies allow this sharing.
- Full-gallery ZIP, custom cover choice, delivery-email integration, persistent favourites and gallery metadata editing are not part of this first pilot. Favourites are per browser session in memory and reset on lock/reload. The first image is the cover; images are loaded in pages. If Google does not provide a usable thumbnail, clients can still download the original.
- The gallery route uses the existing domain initially. Subdomain/DNS configuration is a later step; no existing production settings have been changed.
- Do not use Drive as a large-scale CDN or to evade storage quotas. Monitor actual API requests, errors, and download transfer. Use dedicated object storage if throughput or policy limitations make Drive unsuitable.

## Local checks

`node --test tests/gallery.test.js` tests access-code creation, session binding/revocation, date expiry, cookies, and parent-folder checks. Live Drive authentication and real photo streaming require the pilot setup above.
