# Supabase migration workflow

The two migrations in `supabase/migrations/` define VVA Core and Timekeeper. They have not been deployed to the hosted project. The local CLI configuration is for development and must not be pushed wholesale to the existing project.

## Local verification

The same disposable Supabase tests can run on a GitHub Actions runner using
`.github/workflows/database-tests.yml`. The workflow needs no hosted Supabase
credentials and never deploys migrations. It runs on relevant pull requests,
pushes to main, or manual dispatch. GitHub Actions usage may count toward the
repository's available minutes. A successful CI run can replace running the
stack on a developer's computer.

Use Supabase CLI 3.7.0 or a compatible version that supports `config.jsonc`, with Docker or Podman running. Run these commands from the VVA repository root.

```cmd
supabase start
supabase migration list
supabase db lint --schema public,vva_private --fail-on error
supabase test db
```

The first start applies the migrations to the local stack. For a clean repeat on a **disposable local stack only**, run `supabase db reset`, then repeat lint and tests. Never add a remote target to reset. The test fixtures are transaction-scoped and roll back. Local seeding is disabled. Add any future development fixtures separately under `supabase/seed.sql` and enable local seeding deliberately.

The SQL was also exercised on PostgreSQL 17 with simulated Auth tables and a temporary TAP-compatible assertion shim. That check passed. It does not replace the Supabase CLI test run against real Auth and pgTAP. Test real username login, password changes and bans against the local Auth service before deployment. Exercise simultaneous session starts and project closure with separate clients.

## Existing hosted project

Confirm the intended project reference and CLI account before linking. Linking records local CLI state. It does not create application tables. Use the CLI to inspect the existing migration history and application objects with read-only access.

```cmd
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase migration list --remote
supabase db query --remote --read-only "select schemaname, tablename from pg_tables where schemaname = 'public' order by tablename"
supabase db query --remote --read-only "select version()"
```

Do not assume an empty public schema means an empty migration history. Stop and reconcile unexpected history or objects before proceeding. Do not run `migration repair` to make a mismatch disappear. Confirm the hosted PostgreSQL major version and adjust the local development configuration if needed.

After local verification, review the exact committed SQL and the deployment preview.

```cmd
supabase db push --remote --dry-run
```

Apply with `supabase db push --remote` only after explicit deployment approval. Check `supabase migration list --remote` afterward. Do not use `supabase config push` as part of migration deployment. Existing Auth settings remain unchanged until separately reviewed and configured. Disable public signup before enabling account provisioning.

## Trusted Auth integration

The migrations provide database authorization and RPCs. The application still needs trusted server routes and an Auth synchronization worker before account management is ready for use.

- Create Auth accounts through the Admin API with a random internal email identifier, a generated initial password and email confirmation. Validate the placeholder domain against the local Auth version. Provision the matching profile through `vva_provision_profile`. Handle partial failures without leaving usable orphan accounts.
- Resolve usernames using the service-only `vva_login_identifier` RPC and perform password sign-in through Supabase Auth. Use generic failure responses, rate limits and TLS. Never log passwords or return internal identifiers in the login response.
- Use the caller's JWT with `vva_current_identity` to check the live session. Require a ready identity for protected server operations. Pass its verified ID to service-only RPCs. Never accept an actor ID from the browser.
- After a successful password update through Auth, call `vva_password_state` with the verified user ID as both actor and target and `false`. This invalidates protected access for existing sessions and requires a fresh sign-in. For an Owner reset, mark the target pending with `true` before applying the new password through the Admin API. Keep the account pending if the Auth update fails.
- Use `vva_set_account` only from a trusted server after verifying the caller. Disabled accounts immediately lose database access. Process `vva_auth_sync_pending` jobs through the Auth Admin API to ban or unban accounts, then acknowledge the matching revision with `vva_auth_sync_complete`. Serialize jobs per account, retry failures and reconcile periodically. A ban alone does not revoke existing JWTs. The database checks the session and revocation timestamp on every protected operation.
- Revoke Auth sessions through supported Auth operations when a user's JWT is available. Supabase's admin sign-out API requires that JWT. Do not directly modify managed Auth tables. Ensure reenabled accounts must sign in again.
- Bootstrap the first Owner once through an operator-controlled process. Create the Auth identity with the Admin API, then call `vva_private.bootstrap_owner` through a privileged SQL connection using the verified user ID. The Owner must change the initial password. This function is not available to ordinary API clients.

Store service credentials only in server-side secret storage. Do not put secrets in SQL, Git, browser bundles or command history. Account deletion and audit restoration are intentionally unavailable through ordinary operations.
