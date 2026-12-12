# Security policy

## Scope

This repository is an academic SaaS project and is not yet approved for production use.

## Reporting

Do not publish credentials, personal data, or exploitable vulnerability details in public issues. Report suspected security problems privately to the repository owner.

## Development requirements

- Never commit secrets or real personal data.
- Validate all untrusted input on the server.
- Use parameterized SQL statements.
- Enforce session, role, membership, tenant, and plan checks server-side.
- Rate-limit authentication and public endpoints.
- Keep dependencies maintained and review security advisories.
- Avoid exposing internal error details to clients.
