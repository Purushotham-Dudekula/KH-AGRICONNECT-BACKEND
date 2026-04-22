# Contributing Guide

Thanks for contributing to this project.

## Prerequisites

- Node.js 20+
- MongoDB
- Redis

### Install prerequisites

- **Node.js 20**: download from [nodejs.org](https://nodejs.org/) (or use `nvm` and run `nvm install 20`).
- **MongoDB**:
  - Windows: install MongoDB Community Server and run the MongoDB service.
  - macOS (Homebrew): `brew install mongodb-community` then `brew services start mongodb-community`.
  - Linux: install `mongodb-org` using MongoDB's official repo and start `mongod`.
- **Redis**:
  - Windows: use Redis for Windows-compatible distribution or Docker.
  - macOS (Homebrew): `brew install redis` then `brew services start redis`.
  - Linux: install `redis-server` and start the service.

## Local setup

1. Clone the repository.
2. Copy env template:
   - Windows PowerShell: `Copy-Item .env.example .env`
   - macOS/Linux: `cp .env.example .env`
3. Fill required values in `.env`.
4. Install dependencies: `npm install`
5. Start dev server: `npm run dev`

## Running tests

- Run full suite:

```bash
npm test
```

- Run a single test file:

```bash
npm test -- __tests__/controllers/booking.controller.integration.test.js
```

## Branching strategy

- `feature/xxx` for new features
- `fix/xxx` for bug fixes
- `chore/xxx` for maintenance tasks

Open pull requests to `main`.

## PR checklist

- [ ] `npm test` passes
- [ ] `npm run lint` passes
- [ ] New endpoints have Joi validation
- [ ] New endpoints use `sendSuccess` / `sendError` helpers
- [ ] No `console.log` calls

## Security

When Dependabot opens a PR, review the changelog and vulnerability details, run `npm test` and `npm run lint` locally, and merge only after confirming no runtime or API regressions; if a fix cannot be applied immediately, document the risk and create a tracked follow-up issue.

## Load testing

Run k6 load tests with:

```bash
k6 run load-tests/smoke.js
```

If your project uses a different script path, update the command accordingly (for example: `k6 run tests/load/basic.js`).
