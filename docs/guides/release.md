# Release procedure and boundaries

The [October 26 food and session-recovery correction](../archive/releases/2026-10-26.md#food-interpretation-and-session-recovery) is delivered from `20a5fae`: exact-source CI passed, the existing API is Live and preview OTA group `701038a5-17d1-41f7-ab05-780eec272498` matches build 5. Prior migrations remain applied; no new migration, hosted Auth policy or native build was required. [Phone instructions](phone-preview.md) distinguish publication from acceptance. Records, drafts, accounting and production mapping remain protected. Follow the owner's current assignment and [agent rules](../../AGENTS.md); historical releases do not grant further build, OTA, migration or reset authority.

## Local release command

`npm run release` previews cached `origin/main`, outgoing commits and staged, unstaged and untracked paths offline. Its scopes are provisional until execution reads the actual Render Live revision and the iOS update served to build 5. Shared production code affects both delivery graphs. Docs, tests and repository tooling are source-only.

For an owner-authorized routine release, review the exact preview and the current GitHub workflows/hooks, Render service and Blueprint auto-sync, EAS GitHub/workflow triggers and hosted preview client settings. Confirm applicable schema, grants and client/server compatibility. Refresh the cached main ref when needed and review again. Use the preview token with the intended staged edits or a clean checkout. Add `--message` for staged edits. Include `--backend` or `--ota` only when the owner authorized that delivery.

```sh
npm run release -- --execute --reviewed REVIEW_TOKEN --backend --ota
```

Execution uses authenticated `gh`, `RENDER_API_KEY` from the existing credential context, and the existing Expo login or token with EAS CLI pinned to 24.9.0. It runs local verification, scans outgoing commit messages, and publishes by normal fast-forward to `nsoterop/FitQuest` main. Protected branches follow the regular PR process. Exact-SHA GitHub quality and secrets jobs must pass before delivery. Render receives an explicit commit deploy on the existing linked service. EAS publishes from a clean disposable checkout only when the iOS fingerprint matches build 5, and verifies the served manifest and asset hashes. Mobile dependency changes require the fingerprint check. Migration, native configuration and unknown release paths stop for separate handling.

The command reports completed stages and leaves an ignored attempt file under `.cache/fitquest-release/` if a deploy or OTA fails or has an ambiguous result. Check provider state and the exact revision or group before clearing the attempt manually. The same applies to a stale lock after interruption. Current main can still have undelivered changes. Keep provider reconciliation and physical-phone acceptance separate from the command's checks.

## Source publication

1. Check the working tree, actual remote/default branch, divergence, protection requirements and existing matching PRs. Preserve other writers' changes and Git history. Use a normal fast-forward/integration under the owner's publication authority; no force-push or protection/visibility change.
2. Inspect the actual linked service branch, Auto-Deploy, previews, Blueprint file/branch/auto-sync and EAS GitHub/workflow triggers. Do not infer safety from a branch name. The last verified source-only main push changed no Blueprint YAML; Render Auto-Deploy was disabled and EAS had no GitHub connection. Recheck when publishing, without changing settings to get past a blocker.
3. Run proportionate [development checks](development.md), inspect the diff and keep keys/private records/logs out of source and PRs. Reuse a matching PR if one is required; attach any created PR. Verify the pushed exact commit's CI and distinguish source publication from application delivery.

## Application delivery when assigned

Compare the target backend/database graph with the actual Live revision. If unchanged, do not redeploy merely to match a newer documentation/mobile commit. Engineering handles assigned routine application delivery after checks and compatibility review; the docs-only scope is not a new blanket no-deploy or HQ-review gate. A hosted migration, setting/policy change, credential/trust/signing change, new resource/billing or native build needs its applicable owner authority.

For an authorized backend release, verify required hosted schema/grants and migration history before deploying the exact tested source to the existing service. The already-applied security-account-policy, recurring-enrollment and birthday migrations are recorded in the archive, including differing hosted version identifiers. Do not replay them, push the entire migration directory, or use the [fresh installer](../../database/setup/README.md) on an existing database. A healthy `/health` alone does not prove authenticated schema compatibility. Verify runtime identity, health, auth/no-store and appropriate read-only saved-work behavior without paid regeneration or real-data resets.

For mobile delivery, distinguish development JavaScript served by owner Metro from embedded preview JavaScript/assets. A Git push does not update an installed preview. Build 5 is configured for compatible preview EAS Update; [OTA publication](mobile-updates.md) requires deliberate release and runtime verification. Future authorized preview builds must check current source/CI, hosted public client settings and included allowance; preserve app/keychain identity, signing and registered devices; inspect the successful artifact and give a verified install link. The completed one-build approval is not standing authority for another build. Use [phone instructions](phone-preview.md) for the existing build.

## Preservation and rollback

Preserve saved records, recoverable drafts, source snapshots, receipts, enrollment, consent and settled or uncertain accounting. Use isolated fixtures and read-only checks for verification. Real-user test resets are prohibited. Keep the optional account quotas disabled. The monthly allowance and its migration stay local, including their source commits. Hosted admission uses a $7 shared lifetime cap with a $0.50 cumulative evaluation sublimit. Preserve all historical and pending charges. Paid retries require separate approval.

Coordinate in-flight provider work if an assigned change affects response contracts. A rollback restores compatible application artifacts, retaining forward schema and all financial liabilities; never delete schema, rewrite migration history or reset spending. Do not switch runtimes blindly while a new-format request is in flight. Stop only agent-owned test processes and preserve owner Metro.

## Evidence and remaining limits

Report source/CI, actual backend revision, mobile build/source and owner phone observations separately. The owner reports installing the standalone preview and seeing saved data without another sign-in. Full Mac-off cold launch, comprehensive saved-data/layout acceptance, VoiceOver, actual Sunday dispatch and live coaching quality remain unverified. Historical simulator fixtures and artifact checks establish their stated scope only.

Public-release readiness is separate from private publication. The historical Actions log/artifact review and confidential vulnerability-reporting channel remain outstanding; reviewed dependency limitations remain in [SECURITY.md](../../SECURITY.md). No repository visibility or reporting setting is changed by this guide.
