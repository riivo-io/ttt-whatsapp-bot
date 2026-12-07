# The shareable claim link (TTTFG-5935)

One link for every client: `https://<Tina's host>/claim`. TTT can put it on the website, in an email signature or in a
broker's message. A client proves who they are with their SA ID number and a one-time code sent by SMS to the mobile number
already on their CRM contact. Then they pick the claim type and the policy, and carry on in the same guided claim form Tina
sends on WhatsApp.

Not to be confused with `docs/claim-link.md`: that is the WhatsApp (`wa.me`) link the insurance team sends a client, which
opens a chat with Tina.

## What the client sees

1. **ID number.** The only field on the first page. Nothing about anyone is shown.
2. **Code page.** When the ID number matches one active contact with a mobile number: "We're sending a one-time code to
   your mobile number ending in •••887 …". Only the last 3 digits are shown. The page has **Send a new code** and
   **This isn't my number**.
3. **No code.** When nothing matches, two contacts share the ID number, or the contact has no mobile number that takes an
   SMS: one shared page, "We can't send you a code. Leave your name and mobile number and someone from TTT will contact you."
4. **Name and number** (from 2 or 3): the same thank-you every time. One email goes to the broker who owns the client's
   most recent active policy (the WhatsApp claim's owner rule), else to `CLAIMS_IA_TEAM_EMAIL`. At most one email per ID
   number in 24 hours. No code goes to the new number, the CRM isn't changed and no claim is made.
5. **Claim type** (Car accident, Car stolen or hijacked, Windscreen, Household), then **the policy**: only the client's
   active policies that fit, as `insurer · cover type · ••••last4`. None fit: "Please contact TTT" (with
   `CLAIMS_CONTACT_NUMBER` when set) and nothing is created.
6. **Open claim on that policy:** the only way on is **Carry on with CLM-…**, a fresh link to that claim's guided form.
7. **Start my claim:** the claims package's `openLinkClaim` opens the claim (FNOL logged, channel **Claim link**, the
   WhatsApp owner rule), and the browser goes straight to `/claim-form/<token>`. From there it is a Tina claim: answers,
   uploads, signing, the claim pack and the broker's My Day.

## The limits

| Rule | Value | Where |
|---|---|---|
| Code | 6 digits, single use, 10 minutes | `src/shareclaim/otp.ts` |
| Wrong codes | 3 end the session; 6 in an hour for one ID number end every session for it | `otp.ts`, `shareClaim.route.ts` |
| Codes per ID number | 3 an hour, 60 seconds apart (a failed SMS counts) | `codeAllowance` |
| ID numbers per IP address | 10 an hour | `ipLimitReached` |
| Name-and-number emails | 1 per ID number per 24 hours | `emailAllowed` |
| Session | 30 minutes, an httpOnly SameSite=Strict cookie on `/claim`; only its SHA-256 is stored | `shareClaim.route.ts` |

A reload or second tab within the code's 10 minutes reuses the code already sent. A new code, or a code that worked,
clears the code in every session for that ID number.

The SMS reads exactly: `Your TTT code is 123456. It expires in 10 minutes. TTT will never ask you for this code.` No link.

## What is stored

Supabase, migration `supabase/migrations/20261207120000_claim_link_otp.sql`, service role only (RLS on, no policies):

- `claim_link_sessions`: one browser's visit. The ID number and the code are HMACs with `CLAIM_LINK_SECRET`, never the
  values.
- `claim_link_events`: the audit (AC 11) and what the limits count. Every ID number entered, code sent (and whether
  BulkSMS took it), wrong code, session ended, name-and-number request (with `emailTo`), claim opened or continued, each
  with its time, IP address and matched contact. Never an ID number, a code or a number the person typed.

## Settings

The link is off unless all of these are set. When `CLAIMS_CLAIM_LINK` is set but something else is missing, Tina logs
`[ClaimLink] the claim link is OFF: <which setting>` once, and `/claim` says it isn't available.

| Setting | Value |
|---|---|
| `CLAIMS_CLAIM_LINK` | `dev` to test against the claims CRM (TTT DEV by default); `on` for real clients, which also needs claims live (`CLAIMS_LIVE=on` on Tina's own CRM) |
| `CLAIM_LINK_SECRET` | a random value of 32 characters or more (`openssl rand -base64 48`). Changing it makes every stored hash useless, so the limits start again |
| `BULKSMS_USERNAME`, `BULKSMS_PASSWORD` | the BulkSMS account the CRM's flows use (`riivo_BulkSMS_Username` / `riivo_BulkSMS_Password`) |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | already set for Tina |
| `SIGNING_PUBLIC_URL` | already set for the guided form: the link is `<SIGNING_PUBLIC_URL>/claim` |
| `CLAIMS_GUIDED_FORM` | `on` (a list of numbers isn't enough: the link has no WhatsApp number to check) |
| `CLAIMS_IA_TEAM_EMAIL` | the Insurance and Advice team's mailbox, for a request with no broker |
| `CLAIMS_CONTACT_NUMBER` | optional: shown on the "please contact TTT" page |

The emails go out through Tina's Graph mailbox (`graphMailService`), as the relay emails do.

## Before it works (once per environment)

1. Add the **Claim link** option to `riivo_claim.riivo_channel` (2Tables) with value **463630002**.
2. Apply the migration to the environment's Supabase (SQL editor, paste the file, Run). It is safe to run again.
3. Merge the agent repo's `feature/TTTFG-5935-claim-link-opener` first, then re-sync the claims package into Tina
   (`scripts/sync-insurance-package.sh`), so `openLinkClaim` is there.
4. Set the settings above, restart Tina, and open `/claim`.

## Code

- `src/routes/shareClaim.route.ts`: the pages' routes (mounted at `/claim` in `src/server.ts`, before `express.json()`).
- `src/shareclaim/`: `otp.ts` (ID check, codes, limits), `sms.ts` (BulkSMS), `page.ts` (no-script HTML), `email.ts`,
  `settings.ts`, `store.ts`, `switch.ts`.
- `src/services/claimLink.service.ts`: builds the route's dependencies from the settings.
- `src/services/claimsDemo.service.ts`: `claimLinkCrm()` (the CRM side) and `openClaimFromLink()` (opens the claim and
  its guided form with WhatsApp sends suppressed, and keeps the follow-on on the client's number so the form's Submit
  reaches the claim pack and My Day).
- Tests: `test/unit/claimLinkOtp.test.ts`, `test/unit/shareClaim.test.ts`.

## Later

- WhatsApp first, SMS as the fallback (a later story).
- How claim-link claims count in metric 01 (pack accept/reject).
