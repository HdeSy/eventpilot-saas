# EventPilot
**All-in-One Event Management and Competition Platform**

EventPilot is a cloud-based, multi-tenant SaaS platform designed to help universities, colleges, student organizations, government institutions, and event organizers manage events and competitions in one centralized system.

The platform provides event creation and management, participant registration, QR-based attendance, competition management, judge assignment, scoring, results publication, certificate generation, and organization subscription management.

## 1. Live Application

**Live Application URL:**  
https://eventpilot-api-test.eventpilot-saas.workers.dev/

## 2. Technology Stack

| Component | Technology |
|---|---|
| Frontend | React, TypeScript, Vite, Tailwind CSS |
| Backend | Cloudflare Workers, Hono |
| Authentication | Better Auth |
| Database | Cloudflare D1 |
| Validation | Zod |
| Testing | Vitest, Playwright |
| CI/CD | GitHub Actions |
| Hosting and Deployment | Cloudflare Workers |
| Version Control | Git and GitHub |

## 3. System Architecture Summary

EventPilot follows a client-server architecture with an organization-based multi-tenant SaaS design.

1. **Frontend:** React-based web application for administrators, event managers, judges, and participants.
2. **Backend:** Cloudflare Workers hosts the application backend, with Hono handling API routes.
3. **Authentication:** Better Auth manages user authentication and sessions.
4. **Database:** Cloudflare D1 stores application data, including organizations, users, events, registrations, competitions, scores, and subscriptions.
5. **Security:** The backend enforces authentication, role-based permissions, and organization-level data access restrictions.
6. **Deployment:** GitHub Actions runs automated checks, while Cloudflare provides application hosting.

## 4. Local Installation and Setup

### Prerequisites
- Node.js 22 or later
- npm
- Git

### Installation

Clone the repository:

```bash
git clone https://github.com/HdeSy/eventpilot-saas.git
cd eventpilot-saas
```

Install dependencies:

```bash
npm install
```

Configure local environment variables using `.env.example` as a reference. For local Worker secrets, use `.dev.vars` and do not commit it to the repository.

Start the development environment:

```bash
npm run dev
```

### Available Commands

| Command | Description |
|---|---|
| `npm run dev` | Starts the frontend and API development processes. |
| `npm run build` | Builds the project. |
| `npm run lint` | Runs code linting. |
| `npm run typecheck` | Checks TypeScript types. |
| `npm test` | Runs automated tests. |

## 5. Environment Variables

The project includes an `.env.example` file containing environment variable references for local development.

| Variable | Description |
|---|---|
| `VITE_API_BASE_URL` | API base URL used by the frontend. |
| `APP_ENV` | Application environment. |
| `APP_ORIGIN` | Frontend application origin. |
| `AUTH_BASE_URL` | Authentication service base URL. |
| `BETTER_AUTH_SECRET` | Secret used by Better Auth. |

**Security Reminder:** Never commit production secrets, API keys, or private credentials to the repository.

## 6. Deployment Instructions

EventPilot uses GitHub and Cloudflare for its development and deployment workflow.

1. Source code is maintained in the private GitHub repository.
2. Changes are committed and pushed to the repository.
3. GitHub Actions executes automated CI checks, including migration validation, dependency auditing, type checking, linting, testing, and building.
4. Changes are reviewed before merging into the main branch.
5. The application is hosted through Cloudflare Workers.
6. Cloudflare D1 provides the application's database service.

**Repository:**  
https://github.com/HdeSy/eventpilot-saas

**Live Application:**  
https://eventpilot-api-test.eventpilot-saas.workers.dev/

## 7. Demo Accounts

The following accounts are provided for academic demonstration and system evaluation.

| Account Type | Email | Password |
|---|---|---|
| Free Organization | FreeAccount@gmail.com | 
| Standard Organization | StandardAccount@gmail.com | 
| Premium Organization | PremiumAccount@gmail.com | 
| Participant | participant1@gmail.com | 
| Judge | JudgeAccount@gmail.com | 

**Note:** These are demonstration credentials. Account permissions and subscription access depend on the roles and organization assignments configured in the application.

## 8. Team Members and Contributors

**Master of Science in Computer Science (MSCS)**

| Name | Role |
|---|---|
| Niño Franz D. Limsiaco | Project Lead and Full-Stack Developer |
| Rey H. Ilangos | Project Development Team Member, Researcher and UI/UX Engineer |
| Gene Caleb C. Carbonilla | Project Development Team Member, Researcher and UI/UX Engineer ||

## 9. Project Notes

- EventPilot uses an organization-based multi-tenant architecture.
- Organization-owned data is protected through server-side authorization.
- Subscription management is restricted to the Organization Owner.
- Subscription billing is simulated for academic demonstration purposes. No actual payment processing is performed.
- The system considers security and data privacy requirements, including the Philippine Data Privacy Act of 2012 (RA 10173).
- Generated demonstration data should be used during academic testing.

---

**Project:** EventPilot – All-in-One Event Management and Competition Platform  
**Course:** MCS 534 – Cloud Computing  
**Repository:** https://github.com/HdeSy/eventpilot-saas
