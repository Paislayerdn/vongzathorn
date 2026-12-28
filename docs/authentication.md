# VVA authentication

VVA accepts usernames and passwords. Supabase Auth stores credentials using a
random internal email identifier. Users do not need an email address.

## Configuration

Copy `.env.example` to `.env.local` and fill in the following values from the
intended Supabase project. Keep the service key and cron secret on the server.
Never commit this file or use a `NEXT_PUBLIC_` variable for these secrets.

- `SUPABASE_URL` is the project API URL.
- `SUPABASE_ANON_KEY` is the project's publishable or legacy anon key.
- `SUPABASE_SERVICE_ROLE_KEY` is the server-only secret or legacy service-role key.
- `CRON_SECRET` is a long random secret for the Auth synchronization endpoint.

Disable public signup in the hosted Auth settings before enabling accounts.
The local CLI config already disables signup. The migrations do not change
hosted Auth configuration.

## Deployment and initial Owner

Run the GitHub database workflow and review the migration SQL. Follow
`docs/supabase-migrations.md` to inspect the existing project and preview the
deployment. Apply the migrations only after deployment approval.

After deployment, an operator can bootstrap the first Owner from an interactive
terminal with Node.js 20 or later.

```cmd
node --env-file=.env.local scripts/bootstrap-owner.mjs
```

The script asks you to confirm the project host, then enter the username and
display name. It creates a random initial password and displays it once.
Store it securely and sign in to change it. If bootstrap is interrupted, inspect
the reported Auth user ID and reconcile it before retrying.

## Auth synchronization

Disabling an account immediately blocks VVA database access and queues an Auth
ban. Account updates attempt to process the queue immediately. Configure a
server-side scheduler to send an authenticated POST to
`/api/internal/auth-sync` with `Authorization: Bearer <CRON_SECRET>` regularly.
This retries pending bans and unbans. Use HTTPS and keep the header out of logs.
Monitor failed requests and retry after resolving Auth service errors.

Password changes require the current password. After a successful change,
the user signs in again. Owner resets generate a new initial password and
require another change. If Auth fails during a change or reset, the account
remains pending until the operation is reconciled.

## Verification

GitHub Actions checks database policies and runs a local Auth smoke test for
placeholder identifiers, password changes, session refresh, and bans. Test the
actual sign-in, initial password change, account creation, reset and disablement
screens against a disposable Supabase environment before enabling production
accounts.
