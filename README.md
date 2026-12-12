# EventPilot

**EventPilot – All-in-One Event Management and Competition Platform**

EventPilot is a multi-tenant SaaS platform for organizing events, managing public participant registration, tracking attendance, administering competitions, collecting judges' scores, publishing results, and issuing certificates.

## Project status

Development is in progress. Authentication and organization tenancy, core event management, public registration, and the initial subscription/billing APIs are implemented. D1 migrations and runtime integration have not yet been applied or verified in Cloudflare.

## Technology

- Frontend: React, TypeScript, Vite
- API: Cloudflare Workers, Hono, Zod
- Database: Cloudflare D1 (SQLite)
- Object storage: Cloudflare R2 when required
- Tests: Vitest; Playwright for browser-level acceptance tests
- CI/CD: GitHub Actions

## Repository layout

```text
apps/
  web/                 React web application
  api/                 Cloudflare Worker API
packages/
  shared/               Shared types and constants
database/
  migrations/           D1 SQL migrations
  seeds/                Demo-only seed data
docs/
  architecture/
  deployment/
.github/workflows/      CI workflows
```

## Local development

Requirements: Node.js 22 LTS and npm.

```bash
npm install
npm run dev
```

The web app and API run as separate workspace processes. See [Deployment](docs/deployment/README.md) for environment setup. Do not put credentials in source files.

## Safety and project constraints

- Use generated demo data only. Do not use real participant or employee personal data.
- Never commit API keys, passwords, tokens, private keys, or production environment files.
- All tenant-owned data must be authorized and scoped by the server using the authenticated user's organization membership.
- The frontend must never connect directly to D1.
- Billing is simulated only; no real payment processing or payment-card collection.
- Review the privacy notice and applicable requirements of the Philippine Data Privacy Act of 2012 (RA 10173) before any real-world use.

## Development phases

1. Repository initialization
2. Authentication and organization tenancy
3. Event management and public registration
4. Attendance, competitions, judging, results, and certificates
5. Plans, entitlements, and simulated billing (initial API implementation complete)
6. Frontend workflows and dashboards
7. Security and quality assurance
8. Monitoring, performance, backup, and recovery
9. Cloudflare deployment and CI/CD
10. Technical documentation and acceptance testing

## License

Academic project. No production-use warranty is provided.
