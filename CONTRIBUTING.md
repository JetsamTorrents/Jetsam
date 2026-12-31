# Contributing

## Development setup

Use Node.js 22.14 or newer and npm.

- Frontend: cd frontend, npm ci, npm audit --audit-level=high, npm run build
- Backend: cd server, npm ci, npm audit --audit-level=high, npm run check, npm test

The backend tests use Node.js's built-in test runner. Add regression coverage when changing configuration, persistence, or API behavior.

## Pull requests

- Keep changes focused and explain the user-visible or operational impact.
- Preserve existing API and database behavior unless the change explicitly requires otherwise.
- Do not commit .env files, credentials, databases, caches, generated output, or local runtime data.
- Update the README or environment examples when configuration changes.
- Include the commands you ran and their results in the pull request description.
- Complete the pull request template, including its security and compatibility checks.
- Expect changes to `main` to go through a pull request and pass required checks.

For media sources and integrations, only use content and services that you are authorized to access.

## Security reports

Do not report vulnerabilities in public issues or pull requests. Follow the
private reporting process in [SECURITY.md](SECURITY.md).
