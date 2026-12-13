# F11 — Dashboard

Branch: `feat/f11-dashboard`

## Backend

All dashboard endpoints require a valid Bearer token.

- `GET /dashboard/summary`: total nuclei (or selected nucleus), active sectors, non-removed plants, represented species, activities in the selected period, and sectors with irrigation settings.
- `GET /dashboard/plants`: for the global admin view, plant totals by nucleus; for a nucleus view, totals by species, sector, and monthly creation trend.
- `GET /dashboard/activities`: up to 10 most recent activities in the selected period and totals by activity type.
- `GET /dashboard/irrigation`: sector counts by irrigation system and plant counts by irrigation status.

### Scope and authorization

- System administrator (`system_role = admin`) can request a consolidated view across all active nuclei or select one using `nucleusId`.
- Monitor and collaborator can only access nuclei where they have an active membership.
- If a non-admin belongs to exactly one active nucleus, it is selected automatically.
- If a non-admin belongs to more than one active nucleus, `nucleusId` is required.
- A non-admin cannot request the global consolidated view.

### Filters

Optional query parameters:

- `nucleusId`: UUID; global admin can omit it for all nuclei.
- `from` and `to`: ISO dates used by summary activity counts and activity reports. Default is the current month through today.

## Frontend

The frontend now includes:

- Root route redirects to the dashboard when a valid session exists, otherwise to login.
- Login page connected to `POST /auth/login`.
- A same-origin Next.js route handler proxies requests to the API and stores the JWT in an HttpOnly cookie; the browser does not receive the token.
- Dashboard validates the session through `GET /auth/me` and loads the four dashboard endpoints.
- Global administrators can switch between consolidated data and a selected nucleus.
- Monitor and collaborator receive the dashboard scope resolved by the backend, without a nucleus selector.
- Responsive layout for desktop and mobile.

### Local configuration

The Next.js server uses `API_URL` to reach Fastify. If unset, it defaults to `http://127.0.0.1:3333`.

### Validation

Frontend typecheck and browser testing must be run in the local development environment before opening the PR.

## Notes

No database migration is required. The endpoints aggregate existing tables: `nuclei`, `nucleus_members`, `sectors`, `plants`, `plant_species`, `care_activities`, and `sector_irrigation_settings`.
