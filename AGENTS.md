# Vongzathorn's Corner

VVA is Vongzathorn's personal portfolio. The hub brings together independent modules under a shared identity.

## Project structure

- `app/` contains Next.js App Router pages, layouts, and global styles.
- `components/` contains reusable UI and CSS Modules.
- `core/` contains shared application code.
- `public/` contains static assets, including module images.

Modules may depend on shared core code. They should remain independent of one another.

## Current scope

The hub contains the diamond navigation and portal transitions. All diamonds temporarily lead to the Timekeeper placeholder.

Timekeeper's authentication, database, and session functionality have not been implemented. Supabase is planned for authentication and PostgreSQL.

## Working conventions

- Use TypeScript, React, and CSS Modules where appropriate.
- Use tabs for indentation, following `.editorconfig`.
- Reuse shared components and styles when behavior is common across pages.
- Ask before adding major dependencies or changing the agreed architecture.
- Keep secrets out of browser code and version control.
- Keep Timekeeper data access on the server and enable row-level security when the database is introduced.

## Local commands

The user runs manual commands and build verification. Provide CMD commands by default.

```cmd
npm run dev
npm run lint
npm run build
```

Use PowerShell only when necessary.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
