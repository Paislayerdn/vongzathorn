# VVA Core and Timekeeper database review

Status: proposed for approval. No database changes have been applied.

## Scope and deployment

Use Supabase Auth for identities and PostgreSQL for application authorization and records. Keep the existing hosted project and its configuration. First inspect its migration history and application schemas using read-only access once the project reference and CLI credentials are available. An empty application schema does not establish that migration history is empty. Do not reset the hosted database, run migration repair, or push changes during discovery.

After approval, create timestamped SQL files under `supabase/migrations/` using the Supabase CLI. Apply them to a disposable local Supabase stack, run authorization and lifecycle tests, and commit the files. Review the exact SQL and a deployment dry run before any hosted push. Keep development fixtures in `supabase/seed.sql`, with no production credentials or personal data. Never edit a migration once it has been applied to a shared database.

## Proposed tables

All IDs are UUIDs. Use `timestamptz` for instants and display them in the project timezone. Foreign keys preserve history and prevent ordinary account or project deletion.

| Table | Contents and constraints |
| --- | --- |
| `profiles` | Auth user ID as primary key referencing `auth.users`, normalized unique username, display name, global role (`owner`, `admin`, `user`), disabled flag, password-change-required flag, creation and update timestamps. A partial unique index permits at most one owner. |
| `module_access` | User ID, module key, access flag. Composite primary key. Module visibility is a separate setting from access. |
| `global_permissions` | User ID and permission key, initially `create_project`. Composite primary key. Owner authority is implicit. |
| `projects` | ID, name, description, optional cover reference, creator ID, creation time, validated IANA timezone, status (`ongoing`, `recontinued`, `abandoned`, `finished`), closure timestamp when closed. No scheduling fields. |
| `project_memberships` | Project ID, user ID, role (`viewer`, `member`, `manager`), creation time. Composite primary key. |
| `work_sessions` | ID, project ID, user ID, start and nullable end time, optional description, creation and update times, deletion time and actor. End cannot precede start. A partial unique index on project and user where end and deletion time are null prevents duplicate active sessions. |
| `session_audit` | ID, session ID, actor ID, operation, timestamp, old and new values as JSON, optional correction reason. Append-only for application roles. |
| `project_activity` | ID, project ID, actor ID, event type, timestamp and event details. Separate from session audit. |

Use database-generated timestamps for official events. Index membership by user, sessions by project and start time, and audit and activity records by parent ID and timestamp. Validate nonempty names and supported role and status values. Historical records remain when membership is removed or an account is disabled.

## Authorization

Enable RLS on every application table. Revoke direct writes from browser roles and expose narrowly scoped database functions for mutations. Read policies check the current authenticated identity, an enabled profile, completion of the initial password change, module access and project membership where applicable. The owner has global oversight. Global admins do not automatically gain project data access. Admin membership administration is a separate authorized operation that returns only the information needed to manage membership.

Users can read their own profile and change their display name through a dedicated function. Admins can inspect account information and manage ordinary users through trusted server operations. Owner role assignment, removal and disablement are unavailable to ordinary administration. A one-time, operator-controlled bootstrap assigns the owner to an existing Auth user after verifying the identity. The unique index prevents duplication, and a protected operation prevents owner removal or replacement.

Project viewers can read project details and non-deleted sessions. Members can also start and end their own sessions and soft-delete their own sessions. Managers can manage project operations and sessions, with historical corrections reserved for authorized admins and the owner. Admin project operations still require membership except for narrowly scoped membership administration. Users can belong to multiple projects. Only the owner initially has project creation authority, with explicit grants available for others. Project creation inserts the creator as manager in the same transaction. Management transfer must leave at least one manager and requires the owner to appoint a replacement before the current manager leaves.

Use tightly scoped security-definer functions with a fixed empty search path and fully qualified references where elevated access is necessary. Revoke default public execution and grant only required entry points. Derive the actor from verified Auth context, never from client-supplied roles or actor IDs. Use database checks for enabled status and password-change state on every protected operation. Check the JWT session ID against the matching Auth session for immediate revocation of protected access after sign-out. Verify session checks against the local Auth version during testing.

## Auth and account lifecycle

Disable public signup in the existing project's Auth settings only after review and authorization. Account creation and password resets use trusted server-side Supabase Auth admin calls. Never store passwords in application tables. Use an internal, non-deliverable email identifier for password-based Auth when no email is supplied, with an explicit username lookup on the trusted login endpoint. Validate this approach against the deployed Auth version before implementation. Keep any optional contact email separate from the login identifier. Rate-limit login and return generic authentication failures.

Create accounts with password change required. A successful trusted password-change flow clears the flag only after Auth confirms the change. Owner resets set the flag before changing the password. Disablement first blocks database access, then bans the Auth account and revokes its sessions using supported Auth operations. Handle failures with retries and keep the account blocked until reconciliation. Re-enabling must not restore previous sessions. Password reset and disablement operations must be audited without logging secrets.

## Timekeeper operations

Use transactional functions for project creation, membership changes, status changes, session start, end, correction and soft deletion. Lock the project row consistently during session creation and closure. Only ongoing and recontinued projects accept sessions. Closing a project ends every active session at the same database-generated closure timestamp and records the corresponding audit events in the same transaction. Reopening sets recontinued status. Closed projects are otherwise read-only, with authorized historical corrections handled separately.

Use a database uniqueness constraint for concurrent duplicate starts and translate its violation to `You have an ongoing session in this project, close that first to create new session.` Session creation and ending use server time. Authorized historical entry and correction accept validated timestamps and record the reason and before/after values. Soft deletion retains the record and appends an audit event. Restoration is outside this version. Project activity records creation, membership and manager changes, status changes, reopening and timezone changes. Changing timezone never rewrites session timestamps.

## Review and testing

Confirm the proposed authorization boundaries, username login approach and owner bootstrap before implementation. Local tests must exercise direct API access with anonymous, disabled, password-pending, viewer, member, manager, admin and owner identities. Test role escalation, removed membership, session revocation, concurrent duplicate starts, closure races, reopening, soft deletion, audit immutability, timezone changes and sessions spanning midnight. Test that an admin without membership cannot read project data and that no ordinary role can create or replace an owner. Statistics and timeline queries must use the same project authorization and timezone rules.
