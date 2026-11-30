<div align="center">

# Trip Angkutan

**Transport operations for plantation fleets — recorded in the field, billed from the office.**

Field officers capture trips with photo evidence on Android; supervisors turn
them into billing in an admin dashboard. The API runs on the office LAN, so a
shift continues without internet.

![Trip Angkutan](docs/media/trip-angkutan-launch.gif)

</div>

---

## What it does

- **Field officer (mobile):** PIN/username login, offline-first trip capture —
  condition → route → vehicles, on-device plate OCR (Tesseract.js), mandatory
  photo, geofence check. Trips and master data are stored locally.
- **Supervisor (web):** live trips, spreadsheet-style sheet, per-class recap,
  master data (tariffs, plates, officers, regions/dermaga), server telemetry,
  and `.xlsx` export.
- **Office:** Deno API + PostgreSQL + PostgREST run together in Docker Compose;
  photos and APK live in a local volume. Both shells use the same endpoint,
  switched at runtime from *Profile → Server*.

Tariffs resolve internal (Rp 0) → per-region override → master tariff → flat
regional rate → free, so a new region inherits the matrix. Sync is
officer-triggered (Sync button / daily gate) with retry; the app works all
shift with no signal.

## Screenshots

| Reports dashboard | Mobile login |
|---|---|
| ![Reports](docs/screenshots/admin-laporan.png) | ![Login](docs/screenshots/mobile-login.png) |

More in [`docs/screenshots/`](docs/screenshots/); regenerate with
`npm run docs:screenshots`.

## Architecture and flow

React 19 + TypeScript + Tailwind (one codebase, Capacitor 8 Android shell +
static admin SPA) → Deno API (JWT, bcrypt, rate limiting, cache) → PostgREST →
PostgreSQL 16. nginx serves the builds on `:8000` (admin) and `:5173`
(mobile web); the API listens on `:3000`.

![Trip Angkutan application flow](<user guide/diagram-alur-aplikasi.png>)

The flow: the officer logs in and caches master data → creates a trip (photo +
OCR + geofence) → `commitTrip()` saves locally and queues it as `pending` →
Sync calls `probeServer()`, renews the JWT, and `POST /api/trips` → the API
writes photos to `/data/storage` and rows to PostgreSQL through PostgREST →
`201` marks the trip `synced` → the admin filters reports and exports `.xlsx`.
Failed uploads back off and stay queued. Cancellations
(`POST /api/trips/cancel`) and APK updates (`GET /api/app-version`) use the
same API path but are left out of the diagram to keep it landscape.

[Component diagram](<user guide/diagram-arsitektur.png>) ·
[diagram sources and regeneration](<user guide/README-diagram.md>)

## Development

```bash
npm install
npm run dev           # mobile app, port 5173
npm run build         # production build + bundle verification
npm run test:unit     # Vitest
npm run lint
npx tsc --noEmit -p tsconfig.app.json
deno test --allow-env --allow-net --allow-read --allow-write --allow-sys --allow-run=df --allow-run=cat server/api/
```

Full stack (admin, intranet API, database, object store):

```bash
docker compose build api-intranet web
docker compose up -d
```

Ports: admin `8000`, mobile web `5173`, API `3000`. On the office machine the
services are started and health-checked by `restart-all-ubuntu.sh` — see the
[deployment guide](docs/DEPLOY-UBUNTU-LOCAL.md).

## Documentation

- [`Architecture.md`](Architecture.md) — components, data flow, endpoints
- [`PRD.md`](PRD.md) — requirements and scope
- [`OFFLINE-FIRST-ARCHITECTURE.md`](OFFLINE-FIRST-ARCHITECTURE.md) — queue and reconciliation
- [`ALUR_APLIKASI.md`](ALUR_APLIKASI.md) — screen-by-screen flow
- [`user guide/`](<user guide/>) — user docs and diagrams

---

<div align="center">
<sub>Built for field operations in low-connectivity environments.</sub>
</div>
