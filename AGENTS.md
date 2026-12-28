# FitQuest workflow

## Ownership and scope

The owner controls the roadmap and explicitly assigns feature work through HQ. [Seven-day session expiry and optional Face ID](docs/reference/session-expiry-and-face-id.md) remain planning only.

HQ scopes requests, reuses the named FitQuest Design and Engineering chats as needed, relays Design's handoff, reviews changes and evidence, requests fixes, and reports briefly. Use a role-specific subagent if its project chat is unavailable. HQ may use a read-only reviewer for risky changes.

Design (gpt-6.1-terra) owns UI/UX, accessibility and visual review, with read-only repository access and a concrete handoff. Engineering (gpt-6.2-sol) is the sole writer and owns code, tests, docs and authorized delivery. Serialize edits. Stop for concurrent-writer conflicts and preserve existing local files and design assets.

## Data and behavior

Preserve account isolation, Auth, real records, drafts, receipts, revisions, snapshots, enrollment, private evaluations and permanent accounting. Never delete or reset real-user data for testing, release, regeneration or verification. Explicit product deletions and established retention still apply. Keep credentials, private answers and health records out of Git, logs, screenshots, fixtures and PRs.

Preserve prompts/models, five intake answers, complete saved weeks, overview before acceptance, free acceptance/reopen, legacy compatibility and idempotency unless assigned otherwise. Training completion requires saved outcomes. Finish records visible scalar recommendations, including unchanged values, while autosave never records them as actuals, blanks and removals stay unlogged, and ranges require a number or clearing. Keep shared contracts in `backend/src/shared` and test, fixture and evaluation code out of production. Enforce explicit OpenAI-sharing consent for workout/weight history and health notes.

Use the existing AI ledger and preserve settled and uncertain charges. Hosted admission remains $7 shared lifetime with a $0.50 cumulative evaluation sublimit. The $4/account/UTC-calendar-month replacement and its migration stay local. Exclude its commits from unrelated releases. Keep older optional request, daily and lifetime quotas disabled. Forbid hidden paid graders and automatic paid retries or repairs. [Accounting policy](docs/reference/security.md)

## Checks and delivery

Use finite checks, mocks and isolated disposable PostgreSQL. Keep formatting separate. Use the guarded installer for fresh databases. Preserve migration and spending ledgers and never replay the historical account reset. The owner controls development servers. Leave owner processes alone and resolve conflicts without moving to another port. Record and stop temporary test processes even on failure. [Development checks](docs/guides/development.md) · [Guarded installer](database/setup/README.md)

Owner authorization governs publication, deploys, hosted migrations/settings, builds, OTAs, resource/billing changes and paid AI. Prior approvals expire with their assignments. Before pushing, inspect remote divergence, protections and deployment/Blueprint/EAS triggers. Reuse matching PRs and attach new ones. Preserve history, repository settings, MIT licensing, signing, devices, app identity and channels. Never force-push, rewrite Git history or bypass protections or blockers. Stop publication for an exposed credential, report only category and location, and seek remediation authority. Honor advisory exceptions and expiries without suppressing new findings or forcing downgrades. [Release guide](docs/guides/release.md) · [Security reference](docs/reference/security.md)

HQ reports the source commit, checks and limitations. Include exact-source CI/PR state, deployed revision, applied migrations and compatible mobile verification when relevant. Distinguish simulator evidence from phone acceptance and mocks from coaching quality. [Mobile updates](docs/guides/mobile-updates.md) · [Release archive](docs/archive/README.md)
