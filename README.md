# Feasibility-Study-App

An open-source (MIT), **Arabic-first** web and desktop application for preparing complete,
integrated economic feasibility studies — agriculture, agro-industry, and renewable energy.
Arabic is the default interface language; complete English (LTR) support is built in.

- **Status:** v1.1.1 (resubmission release for SoftwareX SOFTX-D-26-01641R1)
- **Licence:** MIT
- **Archival:** Zenodo version DOI <https://doi.org/10.5281/zenodo.25556227> (concept DOI <https://doi.org/10.5281/zenodo.23430652>)
- **دليل التشغيل بالعربية:** [START-HERE-AR.md](START-HERE-AR.md)

---

## What it does

The application walks the analyst through the **eight conventional study components**
(establishment, social, environmental, legal, marketing, technical, financial, economic)
in a single project record, and computes the full appraisal layer from the same inputs:
NPV, IRR (verified Newton–Raphson with bracketing/bisection fallback), MIRR, simple and
discounted payback, profitability index, ROI, WACC, break-even, Monte Carlo simulation
with VaR/CVaR (seeded and reproducible), tornado sensitivity, a risk register with
heatmap, and SWOT / Porter's Five Forces. Results export to PDF, PowerPoint, Word, Excel,
JSON, HTML, and CSV.

Embedded reference libraries for the Yemeni context ship with the application:
**34 crops**, **30 agro-processing factory profiles**, **10 renewable-energy projects**
(with solar / wind / hydropower / tariff calculators), and **12 editable model projects**.

---

## Quick start

### Option A — Windows installer (recommended; no prerequisites)

1. Download `Feasibility-Study-App-Setup-<version>.exe` from the
   [Releases](https://github.com/darwishdasty-oss/feasibility-study-app/releases) page
   (SHA256 checksums are published alongside it in `SHA256SUMS.txt`).
2. Run the installer and follow the wizard (Arabic or English).
3. Start the app from the desktop or Start-menu shortcut.

The installer bundles the server runtime itself — **a clean Windows 10/11 machine needs
only the installer** (no Node.js, no database setup). The first launch creates the SQLite
database automatically.

### Option B — from source (any platform)

Requirements: [Bun](https://bun.sh) (recommended) or Node.js 20+, any OS.

```bash
git clone https://github.com/darwishdasty-oss/feasibility-study-app.git
cd feasibility-study-app
bun install                # or: npm install
bun run db:push            # create the SQLite database (db/custom.db)
bun run dev                # development server on http://localhost:3000
```

Production build:

```bash
bun run build              # strict type-check + standalone output
bun run start              # serve the production build
```

One-command helpers: `run-windows.bat` / `run-mac-linux.sh`.

### Option C — progressive web app (browser)

Serve the app (Option B) and open it in any modern browser. The service worker caches
the application shell; **project read/write operations require the backend process**
(local or server) — offline use means your own machine hosts the backend, not that the
application is backend-free.

---

## First launch (3 steps)

1. **Register the local account.** The first registered account becomes the
   administrator of this instance (the documented deployment model is a
   single-user, locally-run application). After the bootstrap, only the
   administrator can create further accounts.
2. **Open the sample project.** A bundled sample project opens on first launch so
   every reported indicator can be reproduced in minutes without data entry; the
   12 embedded model projects are available from the samples browser.
3. **Compute and export.** The dashboard shows the indicator cards
   (NPV / IRR / MIRR / payback / ROI / PI / WACC / equity view), and the export
   menu produces the report in seven formats.

---

## Verification recipe

The numerical core is covered by an executable verification harness:

```bash
bun test                     # 99 tests, 793 assertions (engines + API routes)
bunx tsc --noEmit            # strict type check: 0 errors
bun run build                # the production build enforces the same check
python3 verification/recompute_indicators.py
                             # independent pure-Python re-computation of all
                             # indicators; reads/writes verification/reference_outputs.json
```

The test suite covers: analytical reference values for every indicator, the reviewed
defect regressions (zero discount rate, IRR convergence/multiple roots, equity view,
negative-NPV robustness), Monte Carlo statistical invariants, seeded-run determinism,
API route behaviour (CRUD, authentication, ownership, roles), payload schema validation,
deterministic rejection of malformed imports, and export→import round trips.

---

## REST API notes

The application exposes a REST API under `/api` (Next.js route handlers).

- **Authentication is required** for every project-data route. Obtain a session token
  via `POST /api/auth/login` (or `POST /api/auth/register` during first-run bootstrap),
  then pass it as `Authorization: Bearer <token>`, `x-api-key: <token>`,
  `?key=<token>`, or the `session_token` cookie. **Only tokens actually issued by the
  server are accepted** — arbitrary non-empty strings are rejected with 401.
- **Ownership** is enforced server-side: users see and modify only their own projects;
  the administrator role (`admin`) can access all projects of the instance.
- **Roles**: `viewer` is read-only; `analyst` creates and manages own projects;
  `admin` manages everything, including further accounts.
- Example:

```bash
TOKEN=$(curl -s -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"owner@local.test","password":"secret"}' | sed -E 's/.*"token":"([^"]+)".*/\1/')
curl -s "http://localhost:3000/api/v1/projects" -H "x-api-key: $TOKEN"
```

- A public hosted demo is intentionally **out of scope**; see the deployment scope below.

---

## Deployment scope (important)

The supported deployment model of this release is a **single-user, locally-run
application** (the Windows desktop build, or a personal instance of the web app on
your own machine). It is **not designed for untrusted multi-user hosting** as shipped:
session-key verification, server-side ownership checks, and route-level role
enforcement are implemented (and tested), but a public hosted deployment would also
require HTTPS termination, backups, and an operational security review before it is
contemplated.

---

## Data provenance

The embedded reference libraries carry their institutional origin at block level
(Ministry of Agriculture and Irrigation price bulletins; Central Statistical
Organization production indicators; Central Bank of Yemen financing conditions;
published renewable-energy project documentation and national tariff schedules).
Per-record source annotations are exposed in the library dialogs so any embedded
constant can be traced without reading the paper. The libraries are plain data
modules (`src/lib/*-library.ts`) and can be replaced per country without touching
the engines.

---

## Project history note

All historical commits were authored by the corresponding author
(Abbas Ahmed Mohammed Hebah). One early development phase used a personal secondary
git configuration under the name "Mohammed Mahdi Abdo"
(`mhmdmhdybdh07@gmail.com`), which maps to the same author; see `.mailmap`
(3 email-only rules; commit hashes are intentionally **not** rewritten, because the
Zenodo version records anchor to the original commit hashes — v1.0.0 → `96d70fd`,
v1.1.0 → `2bbb403` — and preserving them preserves the DOI chain).

---

## Citation

If you use the application in research, please cite the Zenodo record:

> Hebah, A. A. M. (2026). *Feasibility-Study-App* (version v1.1.1). Zenodo.
> <https://doi.org/10.5281/zenodo.25556227>

`CITATION.cff` in the repository root carries the machine-readable metadata.

## Licence

MIT — see [LICENSE](LICENSE).
