# Security Policy

## Supported versions

Security fixes are developed for the current `main` branch. Older revisions,
unmaintained branches, and private forks may not receive security updates.
Self-hosters should keep their deployment on a current, reviewed revision and
follow the release and upgrade guidance in the repository documentation.

## Reporting a vulnerability

Please do not disclose suspected vulnerabilities in public issues, discussions,
or pull requests.

Use [GitHub's private vulnerability reporting form](https://github.com/JetsamTorrents/Jetsam/security/advisories/new)
to contact the maintainers confidentially. If private reporting is unavailable,
contact the maintainers through the organization profile and ask for a secure
reporting channel. Do not include credentials, personal data, or information
from systems you do not own or have permission to test.

Include, when possible:

- The affected component and revision or version.
- The security impact and any prerequisites.
- A concise reproduction with a minimal proof of concept.
- Any mitigations that reduce impact.

The maintainers aim to acknowledge reports within seven calendar days and share
an initial triage or status update within 30 days. Resolution time depends on
severity, reproducibility, and the work needed to produce a safe fix. Please
coordinate public disclosure with the maintainers; do not publish exploit
details while a report is being investigated.

## Scope

Reports may cover the Jetsam server, frontend, Cloudflare worker, deployment
configuration, and repository automation. For a vulnerability in an upstream
dependency or service, report it to that project's maintainers as well, and
describe any Jetsam-specific impact in the private report.
