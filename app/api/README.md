# app/api

Next.js route handlers. Every route is a thin adapter:

**Route = Auth + Parse + Fassade (`server/<area>`) + Statusmapping.**

1. Auth: `isAuthenticated` / `getAuthenticatedUserId` from `server/auth/auth.ts`; answer 401 otherwise.
2. Parse: read the body or query, reject malformed input with 400.
3. Fassade: call one function of the owning area in `server/<area>/`. Persistence, provider code and domain rules stay there.
4. Statusmapping: translate returned values and thrown errors to HTTP statuses (201, 400, 404, 500).

Examples:

- `app/api/automations/route.ts`: auth, parse via `requiredScheduleFromBody` from `server/automations/schedule-body.ts` (one body parser shared by three routes), `createAutomation(...)` from `server/automations/automations.ts`, 201 or 400.
- `app/api/projects/route.ts`: `listProjects` / `createProject` from `server/projects/projects.ts`, `InvalidProjectModel` mapped to 400, other errors to 500.

Conventions:

- Keep route paths, methods and response shapes stable; clients and installed services depend on them.
- If a route grows its own logic (parsing helpers, loops, permission rules), move it into `server/<area>/` and keep the route as the adapter.
- Routes import from `server/` and `shared/`, never from `features/`.
- Export `runtime = "nodejs"` and `dynamic = "force-dynamic"` as the neighbouring routes do.
