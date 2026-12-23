# PATCH NOTES — Feasibility-Study-App

Manuscript: **SOFTX-D-26-01641R1** (SoftwareX, revision rounds)

---

## v1.1.1 — resubmission release (hardening + tests + installer + docs)

Scope: the code items promised for the resubmission release — access-control
hardening, API-boundary schema validation, the API/import/round-trip test
suites, the self-contained Windows installer, the English README, per-record
library provenance, the dependency audit, and the commit-history note.

Verification commands and their current results:

```bash
bun test           →  99 pass / 0 fail / 793 expect() calls
                     (71 engine tests + 28 API-route tests)
python3 verification/recompute_indicators.py
                   →  11/11 self-test OK; 10/10 numpy-financial cross-check OK
bunx tsc --noEmit  →  0 errors
bun run build      →  success, TypeScript checking enforced
```

### Changed files

| # | File | Reviewer point | Change |
|---|------|----------------|--------|
| 1 | `prisma/schema.prisma` | R2#3, R2#8 | `Project.ownerId` (+ relation to `User`) and `Project.schemaVersion` — ownership and payload-versioning become material, migratable schema facts |
| 2 | `src/lib/auth.ts` | R2#3 | **new** — session verification against the `Session` table (tokens accepted from cookie / `Authorization: Bearer` / `x-session-token` / `x-api-key` / `?key=`; **only really-issued, unexpired tokens pass** — the audited "any non-empty string" defect is closed), role capability helpers (`viewer` read-only, `analyst` own projects, `admin` full access) and the server-side ownership guard used by every project route |
| 3 | `src/lib/study-schema.ts` | R2#8 | **new** — deterministic API-boundary validation: field whitelist (unknown fields rejected), per-field type checks (study sections must be JSON objects), status/language/currency enums, `schemaVersion` gate (newer-than-supported payloads rejected, not silently reinterpreted); backup-payload validator |
| 4 | `src/lib/prisma-json.ts` | R2#11 | **new** — `jsonOrNull` helper (`null` → `Prisma.JsonNull` for nullable JSON columns) |
| 5 | `src/app/api/projects/route.ts` | R2#3, R2#8 | session required; list scoped to the owner (admin sees all); create requires a write role, validates the payload, stamps `ownerId` + `schemaVersion`, and logs the actor |
| 6 | `src/app/api/projects/[id]/route.ts` | R2#3, R2#8 | read/update/delete require session + ownership (403 for non-owners); update validates the partial payload and rejects empty/unknown updates; activity log records the actor |
| 7 | `src/app/api/projects/[id]/duplicate/route.ts` | R2#3 | session + write role + ownership; the copy belongs to the duplicating user |
| 8 | `src/app/api/projects/[id]/attachments/route.ts` | R2#3 | GET scoped to owner/admin; upload/delete require write role + ownership |
| 9 | `src/app/api/projects/[id]/export-pptx/route.ts`, `export-xlsx/route.ts` | R2#3 | exports require session + ownership |
| 10 | `src/app/api/projects/import/route.ts` | R2#3, R2#8 | session + write role; currency code validated; 10 MB size cap; imported project owned by the importer |
| 11 | `src/app/api/backup/export/route.ts` | R2#3 | session required; admins export all, others own projects only; `ownerId` stripped from the portable artefact; `schemaVersion` + exporter recorded |
| 12 | `src/app/api/backup/import/route.ts` | R2#3, R2#8, R2#10 | session + write role; deterministic payload validation; **"replace" mode deletes only what the caller may delete** (own projects; admin all) — the unauthenticated wipe is impossible; merge updates only own colliding ids, otherwise imports under a fresh id; imports owned by the importer |
| 13 | `src/app/api/auth/register/route.ts` | R2#3 | bootstrap rule: the first account (open registration) becomes the admin; afterwards only an authenticated admin may register accounts, and only an admin may create admin/viewer roles; the session token is returned in the body so API clients work without cookies |
| 14 | `src/app/api/auth/login/route.ts` | R2#3 | returns the token in the body (API/script clients); cookie handling is best-effort |
| 15 | `src/app/api/v1/projects/route.ts` | R2#3 | the developer API now verifies **real issued session tokens** (the `?key=`/`x-api-key` any-string acceptance removed); listing scoped server-side; create requires a write role + validates the payload |
| 16 | `src/app/api/v1/stats/route.ts` | R2#3 | admin session required |
| 17 | `src/app/api/compare/route.ts`, `ai-analyze/route.ts`, `activity-logs/route.ts`, `settings/*` | R2#3 | session required; comparisons/analyses restricted to accessible (own) projects; activity logs scoped; settings mutations require a write role |
| 18 | `electron/main.js` | R2#9 | the production server is spawned with the **Electron binary itself** (`ELECTRON_RUN_AS_NODE=1`) — **no external Node.js prerequisite**; free-port selection starting at 3000 removes the port-conflict failure mode |
| 19 | `electron-builder.yml` | R2#13 | ASCII-safe installer filename (`Feasibility-Study-App-Setup-<version>.exe`) for international users; Arabic product name kept for the installed app |
| 20 | `.github/workflows/build-exe.yml` | R2#13 | SHA256 checksum file generated and attached to the GitHub Release alongside the installer |
| 21 | `.github/workflows/tests.yml` | R2#10, hygiene | branch-filter typo fixed (`ain]` → `[ main ]`); the full suite (engines + API routes) runs in CI |
| 22 | `tests/api-routes.test.ts` | R2#3, R2#8, R2#10 | **new** — 28 API tests: unauthenticated access → 401 on every route; forged keys → 401; bootstrap registration; role enforcement (viewer 403); ownership (403 cross-user, incl. duplicate); admin access; v1 real-key verification; unknown/mistyped/future-version payload rejection; malformed backup rejection; export→wipe→import round trip with identical values; scoped replace-import |
| 23 | `package.json` + `bun.lock` | R2#17 | dependency audit (`scripts/dep-audit.mjs`, static import-graph analysis): 15 unused declarations removed (`@dnd-kit/*`, `@hookform/resolvers`, `@mdxeditor/editor`, `@reactuses/core`, `@tanstack/react-table`, `framer-motion`, `next-auth`, `next-intl`, `react-markdown`, `react-syntax-highlighter`, `sharp`, `uuid`, `zod`); `react-dom` kept (Next.js runtime requirement); lockfile regenerated |
| 24 | `README.md` | R2#15, R2#18, R2#3, R2#9 | **English README as the primary document**: per-platform install (installer / source / PWA), first-launch guide, verification recipe, REST API notes with the new auth model, deployment-scope statement, data provenance, and the commit-history note; the Arabic quick-start is retained in `START-HERE-AR.md` |
| 25 | `START-HERE-AR.md` | R2#15 | Arabic quick-start retained and updated with the v1.1.1 changes |
| 26 | `.mailmap` | R2#18 | maps every historical commit identity to the canonical author `Abbas Ahmed Mohammed Hebah <darwichdasty@gmail.com>` — **no history rewrite** (Zenodo anchors preserved: v1.0.0 → `96d70fd`, v1.1.0 → `2bbb403`) |
| 27 | `src/lib/crops-library.ts`, `factories-library.ts`, `energy-library.ts` | R1#4, R2#16 | every record now carries a `source` annotation (`institution`, `document`, optional `period`/`adjustment`), filled at block level from the manuscript's provenance table; record-level overrides win |
| 28 | `src/components/crops-library-dialog.tsx`, `factories-library-dialog.tsx`, `energy-library-dialog.tsx` | R1#4, R2#16 | the source annotation is displayed in the library dialogs (institution — document (period) — adjustment) so any embedded constant can be traced in the UI |
| 29 | `src/hooks/use-projects.ts`, `src/i18n/translations.ts`, `src/lib/sample-projects.ts`, 10 component files | R2#11 | strict type-check sweep completed on the published tree: `ProjectFull` extended with the 7 advanced Prisma fields (the root cause of ~33 errors), missing `toast` import restored, 2 value-identical duplicate translation keys + 8 duplicate sample-data keys removed (the two overlapping `sensitivity`/`riskAnalysis` values were consolidated to the values already in effective use), `Prisma.JsonNull` typing, `readOnly` removed from Radix checkboxes, `valAxisLabelFormatCode` for the pptx chart axis, `Uint8Array` response bodies — **`bunx tsc --noEmit` = 0 errors on the full tree** |
| 30 | `next.config.ts` | R2#11 | `ignoreBuildErrors` stays removed; the strict production build is verified (`bun run build` passes) |
| 31 | `CITATION.cff`, `package.json`, `src/components/about-dialog.tsx`, `electron/preload.js` | R2#14 (continuity) | version strings consistent at **1.1.1** |

### Deployment-scope statement (R2#3)

The supported deployment model of this release is a single-user, locally-run
application (desktop build or personal instance). Server-side session-key
verification, ownership checks and role enforcement are implemented and tested,
but a public hosted demo remains out of scope.

### Provenance note (R1#4 / R2#16)

Block-level institutional attribution follows the manuscript's provenance table.
Per-record `period` / `adjustment` refinements are open optional fields on
every record: the structure, UI display and override mechanism are shipped;
filling the per-record collection periods requires the author's field records.

---

## v1.1.0 — financial-engine correctness release (23 December 2026)

Published as GitHub release `v1.1.0` (tag → commit `2bbb403`) and archived on
Zenodo (version DOI 10.5281/zenodo.25556227 under concept DOI
10.5281/zenodo.23430652). Contents: the five financial-engine corrections
(R2#4 zero discount rate; R2#5 verified IRR with bracketing/bisection,
multiple-roots warning, no-root → no IRR; R2#6 equity view integrating loans
and income tax; R2#12 seeded, histogram-complete Monte Carlo; R3#1 ROI net of
the initial investment), the independent Python verification harness
(R2#7, R1#3), and the test suite growth 48 → 71 tests. Details are preserved
in the v1.1.0 release notes and in the response letter.

Behaviour changes introduced by v1.1.0 (numbers move by design):

- **ROI is net of the initial investment** (R3#1) — the illustrative project
  reports 95.31 %, not 195.31 %.
- **IRR returns no root** for flows without a verified root (R2#5) — the
  reviewer's example [−1000, 6, −37.3] shows an explicit notice instead of
  11 162 %.
- **0 % discount rate is honoured** (R2#4) — investment 1000 with three flows
  of 500 at 0 % returns NPV = 500 exactly.
- Equity NPV/IRR are **new** columns; unlevered project indicators are
  unchanged by design.
