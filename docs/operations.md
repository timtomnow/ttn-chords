# TTN Chords — Operations (Supabase, Square, deploy)

How the backend is set up and how to change it safely. Data model + RLS:
[supabase-schema.md](supabase-schema.md). Design: [architecture.md](architecture.md).

## One Supabase project
There is a single Supabase project, **`ttn-chords`**. Local `npm run dev` and the
deployed site both use it. (A separate `ttn-chords-dev` project existed during the
build-out and was deleted in 2026-12 — the app is in beta with no real users.)
Local testing therefore reads and writes **live data**: use throwaway test
accounts and don't "reset" state by deleting rows.

## Frontend config
- **Local:** `.env.local` (git-ignored) holds `VITE_SUPABASE_URL` and
  `VITE_SUPABASE_ANON_KEY` for `ttn-chords`. Copy `.env.example` to start.
- **Deployed:** `.github/workflows/deploy.yml` builds on push to `main` and
  injects the same two values from GitHub repo secrets (Settings → Secrets and
  variables → Actions). Without them the site shows "Supabase not configured".
- Only the URL and the **anon/publishable** key ever go in frontend config —
  never the service-role/secret key. Optional: `VITE_ENABLE_SOCIAL_AUTH=true`
  shows Google/Apple buttons (only once those providers are enabled).
- Supabase Auth → URL Configuration must allow the GitHub Pages URL and, for
  local email links, `http://localhost:5174/ttn-chords/**`.

## Database migrations
- SQL lives in `supabase/migrations/` (`0001` … `0006` applied; **`0007_song_reviews.sql`
  then `0008_groups.sql` — submissions, groups, share links — must be run, in
  that order**, before those features work; until then no shared songs show).
  Don't re-run 0007 after 0008. **`0009_riffs.sql`** (the personal riff library,
  Drills & Skills → Riffs) must be run before signed-in users can save riffs;
  guests and riffs inside songs work without it. Then **`0010_shared_riffs.sql`**
  (admins sharing riffs with everyone); until it runs, the Shared riffs list
  logs `column riffs.shared does not exist` and stays empty, and saving a
  signed-in riff fails. Add the next number for any change.
- Migrations must be **additive and idempotent** (`if not exists`,
  `create or replace`, guarded `alter`s) and are run by hand in the `ttn-chords`
  SQL editor. Flag anything that drops or rewrites data before running it.
- Update `src/lib/supabase/types.ts` (hand-written) and
  [supabase-schema.md](supabase-schema.md) alongside any schema change.
- Admin bootstrap (one-off per user): sign up, then run the
  disable-trigger / `update profiles set role='admin'` / enable-trigger block at
  the bottom of `0001_profiles_auth.sql`.

## Edge Functions
In `supabase/functions/`: `redeem-code`, `create-checkout`, `square-webhook`.

- **Deploy via the Dashboard** (Edge Functions → Create/edit function → paste the
  file). The local `supabase` CLI hit a macOS keychain "access token not
  provided" error on `functions deploy`; `supabase/config.toml` records the
  intended JWT settings if the CLI is used (`supabase link --project-ref <ref>`).
- **Verify JWT:** ON for `redeem-code` and `create-checkout`; **OFF for
  `square-webhook`** (Square can't send a Supabase JWT — security is Square's
  HMAC signature check inside the function).
- Secrets (Settings → Edge Functions, or `supabase secrets set`), never in the repo:
  | Secret | Value |
  | --- | --- |
  | `SQUARE_ACCESS_TOKEN` | Square access token (sandbox or live) |
  | `SQUARE_LOCATION_ID` | Square location (needed by `create-checkout`) |
  | `SQUARE_WEBHOOK_SIGNATURE_KEY` | from the Square webhook subscription |
  | `SQUARE_WEBHOOK_URL` | the exact subscription URL (Square signs with it) |
  | `SQUARE_ENVIRONMENT` | `sandbox` or `production` |
  | `SQUARE_VERSION` | optional API version pin |

  `SUPABASE_URL` / `SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` are injected
  automatically.

## Square payments (CAD)
- **Dynamic per-user checkout:** "Buy" calls `create-checkout`, which mints a
  Square payment link with the buyer's `user_id` + `bundle_id` in the order
  metadata. No per-bundle links to paste (`bundles.square_link_url` is unused).
- **Webhook:** a Square subscription on **`payment.updated`** pointing at
  `https://<project-ref>.supabase.co/functions/v1/square-webhook`. On a completed
  payment it writes a `purchases` row, an `entitlements` row
  (`source='purchase'`) and a `notifications` row — idempotent on
  `square_payment_id`.
- Sandbox vs live is just which token/location/webhook key are in the secrets
  plus `SQUARE_ENVIRONMENT`. **Check which mode is active before a test
  purchase** — in live mode it charges real money.

## Testing checklist (reviews + groups, after 0007 + 0008)
- Signed-in test user: submit a song → it shows **Under review**; the admin's
  **Reviews** badge counts it. Admin requests changes with a comment → the user
  sees **Changes requested** + the comment, replies, edits, **Resubmit**s.
  Admin approves into **Everyone** → it appears under Everyone in everyone's
  Songs (guests too), and not twice for the submitter (their copy: **Shared**).
- Approve another into a restricted group → only admins and people with access
  see it. Grant access by email, or open the group's share link signed in and
  tap **Add to my Songs** → it appears for that user.
- Share link as a guest (or logged out → Continue as guest) → the group's songs
  appear in Songs on that device. **New link** → the old link says it no
  longer works.
- Set Everyone to restricted → guests no longer see its songs.
- Guest: submit → **Under review** (tracked in this browser); no comments box.
- An 11th submission under review for one user (or across all guests) is
  refused with "Too many songs under review".
- A second user can't read the first user's submissions or comments.

## Testing checklist (after payment/RLS changes)
- Buy a priced, unowned bundle → Square checkout → redirected back → purchase,
  entitlement and notification rows appear; songs unlock; Inbox badge lights up.
- Buying a bundle you already own is refused (409); no link minted.
- A webhook with a bad signature → 401, nothing written.
- A duplicate webhook (same `square_payment_id`) creates nothing new.
- Logged-out visitors see active bundles; the Buy area shows **Sign in**.
- Two users A/B: A can't read B's purchases/entitlements/notifications, can't
  read `access_codes`, and can't self-insert an entitlement, purchase or
  notification.
- The built bundle contains the anon key only — never `sb_secret_…`/service-role.

## Before a public launch (beyond beta)
- Confirm email ON in Supabase Auth, with custom SMTP (Resend: custom domain,
  SPF/DKIM/DMARC, link tracking off) so confirmation/reset emails aren't throttled.
- Square in production mode with a live webhook; one small real-money purchase.
- Consider reintroducing a separate dev project once there are real users.

## Limits to remember
- A paying user can still copy content they bought — RLS stops non-buyers, not a
  buyer extracting their own purchase.
- "Safe" = RLS on + correct + tested; the checklist above is the security review.
