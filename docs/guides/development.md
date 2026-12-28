# Development checks

Use Node **24.21.0** (`.nvmrc`), npm and PostgreSQL server/client tools and [Gitleaks 8.30.1](https://github.com/gitleaks/gitleaks/releases/tag/v8.30.1) on macOS or Linux. Production remains on its existing hosted release; these commands do not deploy or use production credentials.

From a fresh checkout:

```sh
npm ci --ignore-scripts
npm ci --prefix backend --ignore-scripts
npm ci --prefix database --ignore-scripts
npm ci --prefix mobile --ignore-scripts
npm run verify
```

`npm run verify` scans all available Git history and staged and unstaged tracked edits with fully redacted Gitleaks output. Use a full clone for complete history coverage. The shared `verify:checks` command checks formatting, lint, backend types, isolated database tests, mobile types/tests and offline Expo compatibility, packaging/publication tests, and all four lockfiles against the npm advisory registry. Expo skips dotenv loading. The original `npm run check` remains available for fast checks without isolated PostgreSQL, registry audits or Gitleaks.

`check:database` creates a disposable loopback cluster on 55432, runs the full backend and guarded installer suites with no database skips, and stops and removes its cluster even if tests fail. An occupied port is a hard stop. PostgreSQL tools are discovered through `pg_config --bindir`. Set `FITQUEST_PG_BIN` if your installation keeps them elsewhere. Keep existing application databases out of verification.

Production serves conversational coaching. For local development, set `FITQUEST_LOCAL_COACHING=1` in a nonproduction API connected to a loopback database with the coaching migration. The app uses the API's coaching availability response and preserves guided intake drafts. Use isolated synthetic accounts and a mocked provider. `npm run check:database` exercises the routes, conversion and journal handoff without credentials or paid calls. The plain week is saved before the separate formatting request, and an interrupted request can be checked without resending.

Real-user data deletion/reset for testing is stopped under the owner's October 10 clarification in [AGENTS.md](../../AGENTS.md); earlier standing owner-only test-reset authority is revoked. Use synthetic fixtures and read-only verification instead. Cleanup of the disposable test cluster above remains allowed; explicit user-requested product deletions and established unrelated retention policies remain unchanged.

`npm run format` applies pinned Prettier formatting. `npm run format:check` and `npm run lint` enforce formatting plus practical TypeScript and React hook rules; production explicit `any` is rejected. SQL migrations, private evaluations, historical documents and design assets are excluded from automatic formatting. Keep formatting-only commits separate from logic changes. Git ignores private artifacts but cannot protect a deliberate `git add -f`.

From the repository root, `npm run build --prefix backend` cleans and compiles the production graph rooted at `src/server.ts` into `backend/dist`. It excludes tests, fixtures and paid evaluation tools. `npm run build:test --prefix backend` produces a separate `backend/dist-test` graph. The Docker runtime still starts `dist/server.js`; its context and hosting configuration are unchanged. The platform-neutral contracts live in [backend/src/shared](../../backend/src/shared/README.md), with no server/native dependencies. Tests enforce both the production artifact and shared-import boundaries. The shared-import configuration is already present. Restart Metro only when a development configuration/environment change actually requires it, and leave that decision to its owner. The standalone preview needs no Metro; agents must not replace an owner-managed server.

GitHub Actions is the project's sole supported CI service. Its Checks workflow runs on pushes and pull requests with read-only repository permission, immutable action revisions, locked npm dependencies and no application secrets. The backend, mobile and repository jobs run the checks from `npm run verify:checks` in parallel. The quality job requires all three to succeed. The isolated secrets job runs checksum-pinned Gitleaks across all fetched history. It does not build a native app, call paid AI, deploy, or change branch protections. No `pull_request_target` workflow executes untrusted code with privileged credentials.

The dependency gate fails closed on unavailable audit data, new advisories, changed affected ranges and expired exceptions. The four lockfiles pass with zero findings and use no exceptions. The historical mobile exceptions expired on November 9, 2026. The mobile overrides pin patched versions of glob and minimatch for Expo tooling within the existing SDK. Gitleaks uses only six exact historical false-positive fingerprints in `.gitleaksignore`; it does not suppress whole secret rules or source directories.

The completed October 7 format/preference comparison harnesses were removed during repository organization because they target a retired planner shape. Their provenance remains in Git at `a297e2d`; private artifacts and accounting remain unchanged. Active request-format/accounting regressions live in `backend/src/tests`, and mobile regressions in `mobile/tests`. Remaining separately authorized evaluation support lives in `backend/src/evaluation` and compiles only into `dist-test`. None of it is a normal setup or CI dispatch path.
