# Runbook

## Environment variables

- `REQUIRE_SECURE_DOCUMENTS` must be set to `true` in production.
- `STAGING_URL` GitHub secret is required for the `load-test` CI job.

## MongoDB

- Monitor pool exhaustion via MongoDB Atlas Metrics -> Connections chart. Current maxPoolSize: 50.

## BullMQ

Worker concurrency is configured via env vars. Payment worker is intentionally lower (3) to prevent financial op overload. Tune notification/webhook workers up under sustained load.

## Production Deployment

- PM2 cluster start: `pm2 start ecosystem.config.js --env production`
- PM2 reload (zero downtime): `pm2 reload kh-agriconnect`
- ECS: set task count > 1 in ECS service definition. Redis adapter already handles multi-instance WebSocket via `ENABLE_SOCKET_IO_REDIS=true`.
- Health check endpoint for ALB: `GET /health`
- Distributed cron lock is already in place via Redis, so only one instance runs cron per cluster.
