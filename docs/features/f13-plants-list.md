# F13.1 — Listagem de plantas (backend)

Branch: `feat/f13-plants-list`

## Endpoint

`GET /plants`

Requires a valid Bearer token.

### Query parameters

- `nucleusId`: optional UUID. Required for non-admin users with more than one active nucleus membership. Admins may omit it to query across all active nuclei.
- `sectorId`: optional UUID.
- `speciesId`: optional UUID.
- `status`: optional `active`, `needs_attention`, `deceased`, or `removed`.
- `search`: optional text (up to 160 characters), searches plant name, code, and species common name.
- `page`: page number, default 1.
- `limit`: page size, default 20, maximum 100.

Removed plants are excluded by default. They can be explicitly requested with `status=removed`.

### Authorization and scope

- System administrators can list plants across all active nuclei or filter by one nucleus.
- Monitors and collaborators can only list plants from nuclei where they have an active membership.
- If a non-admin has one active nucleus membership, it is selected automatically.
- If a non-admin has multiple active nucleus memberships, `nucleusId` must be supplied.
- Inactive users and users without an active nucleus membership cannot access the listing.
- Sector and nucleus joins exclude inactive sectors and nuclei.

### Response

Returns `data` and `pagination` with `page`, `limit`, `total`, and `totalPages`. Each plant includes its sector, nucleus, species, identification, planting date, irrigation status, status, and timestamps.

## Validation

Run API typecheck and test the endpoint locally with admin, monitor, and collaborator tokens before opening the PR.
