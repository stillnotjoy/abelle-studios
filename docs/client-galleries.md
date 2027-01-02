# Abelle Studios — private gallery pilot

This is an isolated, opt-in feature. Existing booking, payment, mail, calendar and folder-creation handlers are unchanged. The gallery is dispatched via the existing admin-tools function to avoid adding to Vercel’s function count. It is not enabled by default. Do not launch with real clients until the pilot succeeds.

## Test environment setup

1. With approval, apply `supabase/client_galleries_pilot.sql` to the existing Abelle Studio Supabase project. This creates only the separate pilot table, with RLS and no public policies; only the server service role may access it. Preview and local deployments always select the pilot table; production selects `client_galleries`, which must not be created or enabled until production approval. Do not modify any booking, customer or payment tables.
2. In the dedicated Google Cloud project, enable Google Drive, IAM, Security Token Service, and IAM Service Account Credentials APIs. Create a dedicated service account with no project-wide roles; share only the dedicated **test** gallery root with it as Viewer. Do not enable public link sharing or grant domain-wide access. Keep Google’s policy disabling permanent service account keys enforced.
3. Configure keyless Workload Identity Federation for the Vercel preview. Create a global pool `abelle-vercel` and OIDC provider `vercel-oidc`. Use the team issuer `https://oidc.vercel.com/gabrielle-gamboas-projects`, Default audience, mapping `google.subject = assertion.sub`, and an attribute condition that restricts the project and preview environment: `assertion.owner_id == 'team_uuDv2dzX8mW4bQlpyWrXL8HV' && assertion.project_id == 'prj_qgbkuKRgPZytWZKRGM7Y61s0KgDk' && assertion.environment == 'preview'`. On **only** the dedicated service account, grant Workload Identity User to the single principal `principal://iam.googleapis.com/projects/PROJECT_NUMBER/locations/global/workloadIdentityPools/abelle-vercel/subject/owner:gabrielle-gamboas-projects:project:abelle-studios:environment:preview`. Verify the actual project number and principal in the console. No project-wide grant or owner/editor role is needed. Configure server-only preview variables:
   - `GALLERY_ENABLED=true` (only after all other setup).
   - `GALLERY_SESSION_SECRET`: independent random secret of at least 32 characters.
   - `GALLERY_DRIVE_SERVICE_ACCOUNT_EMAIL`: dedicated service-account email.
   - `GALLERY_WIF_AUDIENCE`: provider resource URL, `https://iam.googleapis.com/projects/PROJECT_NUMBER/locations/global/workloadIdentityPools/abelle-vercel/providers/vercel-oidc`.
   - `GALLERY_DRIVE_ROOT_FOLDER_ID`: the dedicated root folder's Drive ID.
   - Existing `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` must point to the existing approved Supabase instance, and its admin login must have the existing admin app_metadata role. Existing VITE Supabase values for the preview must match that instance. No gallery metadata from real clients should be entered in the pilot table.
   - Never add a service account private key. The app obtains a Vercel token for the provider audience, exchanges it through Google STS, and obtains a 15-minute OAuth token scoped to Drive read-only through IAM Credentials. Production requires a separately scoped, approved identity configuration.
4. In the test admin dashboard, open Client galleries, enter a title and paste the **direct child folder** link. A newly created gallery is a draft and access code is shown once. Store the code securely. Publish when ready, then try the preview's `/gallery/<random-slug>` in an incognito window.
5. Verify: wrong code rejected, correct code opens only its own photos; test mobile layout; original download hash equals source photo hash; cross-gallery file ID denied; direct file URL without session denied; lock, unpublish, rotate code, and expiry deny subsequent requests. Test large files within runtime and bandwidth limits. Never share real client's code on public channels.
6. Confirm Google Drive API usage/terms and hosting plan/transfer costs before production. No paid tier or domain change is required by this code itself. Verify preview's deployment access configuration if sharing with a tester. Only after approval, apply migration and set secrets to production, publish a single consented pilot gallery, and then optionally map the subdomain.

## Design choices

- Access codes use 144 bits of randomness; stored as hashes only. Gallery URLs contain random identifiers, not customer names. HTTP-only, Secure, same-site cookies expire after 8 hours or gallery expiry, whichever is sooner; rotating the access code or unpublishing changes the session version. Admin actions use existing authenticated admin API. Every photo request revalidates gallery status, session and folder membership. Private responses are no-store. The app rejects non-image files and shortcuts. Client image previews are Drive thumbnails (where available), and download responses stream original bytes; no re-encoding.
- The pilot is deliberately flat: only the direct child folders of one explicitly shared Drive root and the image files directly inside them. A service account with keyless workload identity is used so the client never needs a Google account. Check that organization policies allow this sharing.
- Full-gallery ZIP, custom cover choice, delivery-email integration, persistent favourites and gallery metadata editing are not part of this first pilot. Favourites are per browser session in memory and reset on lock/reload. The first image is the cover; images are loaded in pages. If Google does not provide a usable thumbnail, clients can still download the original.
- The gallery route uses the existing domain initially. Subdomain/DNS configuration is a later step; no existing production settings have been changed.
- Do not use Drive as a large-scale CDN or to evade storage quotas. Monitor actual API requests, errors, and download transfer. Use dedicated object storage if throughput or policy limitations make Drive unsuitable.

## Local checks

`node --test tests/gallery*.test.js` tests access-code creation, session binding/revocation, date expiry, cookies, parent-folder checks and mocked workload identity exchanges. Live Drive authentication and real photo streaming require the pilot setup above.

