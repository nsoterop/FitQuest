# Security

Do not put credentials, real health records, tokens, exploit details or private logs in an issue, PR or screenshot.

## Reporting

The verified project channel is [GitHub Issues](https://github.com/nsoterop/FitQuest/issues), maintained by [nsoterop](https://github.com/nsoterop). Use it **only for a sanitized request to arrange confidential contact**, without vulnerability details or sensitive attachments. Wait for the maintainer to establish a private channel before sharing the report. A private repository issue is still visible to collaborators and may become public if repository visibility changes.

No dedicated security email or GitHub private-vulnerability-reporting channel was verified during this cleanup. This document does not invent one or promise a response time. Establish a confidential reporting channel before public release; that account-setting decision remains with the owner.

## Current evidence and limits

The October 10 checks use redacted Gitleaks history/file scans and synthetic privacy/account-isolation tests. The standalone preview additionally received scoped upload-archive and compiled-bundle inspection; see [release evidence](docs/archive/releases/2026-10-10.md#main-integration-and-standalone-personal-preview). Those checks do not prove absence of vulnerabilities, cover inaccessible history or constitute a native binary/third-party service audit. Keep ignored secrets and private evaluations out of Git; never force-add them.

All four current lockfiles pass the dependency audit with zero findings. The two mobile tooling exceptions from the [batch-1 assessment](docs/archive/audits/publication-safety-2026-10-09.md#dependency-triage) expired on November 9, 2026. The audit gate fails on new or changed findings, missing registry results and expired exceptions. Do not force an Expo downgrade or suppress entire severity levels.

Use the restricted database role, verified TLS and explicit OpenAI-sharing permissions. Preserve the permanent spending ledger and uncertain charges. Deleting/resetting training content does not imply deleting source health records, accounting, provider retention or backups. Real-user deletion/reset for testing remains prohibited; use fixtures or read-only checks. Existing operational data and hosted settings are outside this documentation task. Historical GitHub Actions logs/artifacts and confidentiality of retained screenshots require their own public-release review; private-source CI is not blanket clearance to change visibility.
