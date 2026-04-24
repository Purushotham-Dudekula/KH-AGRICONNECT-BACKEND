# Deployment Guide

This guide covers production deployment strategies for the KH Agriconnect Backend, designed to handle 500-2,000 concurrent users with horizontal scalability.

## PM2 Cluster Mode (Production)

PM2 cluster mode runs multiple Node.js processes to utilize all CPU cores and provide high availability.

### Prerequisites

- Node.js 20+
- PM2 installed globally
- Redis instance (required for distributed locks and queue workers)
- MongoDB Atlas or managed MongoDB

### Setup

1. Install PM2 globally:

```bash
npm install -g pm2
```

2. Configure production environment variables:

   - **Option A:** Export them in your host environment (recommended for security)
   - **Option B:** Update `ecosystem.config.js` with actual values (not recommended for secrets)

3. Start the API in cluster mode:

```bash
npm run start:prod
```

This runs:

```bash
pm2 start ecosystem.config.js --env production
```

The configuration in `ecosystem.config.js` sets:
- **instances:** `max` (or set `PM2_INSTANCES` env var for specific count)
- **exec_mode:** `cluster` (enables load balancing across processes)
- **max_memory_restart:** `512M` (auto-restart if memory exceeds limit)

### Zero-downtime reload

When deploying updates, use reload instead of restart:

```bash
pm2 reload ecosystem.config.js --env production
```

This gracefully restarts instances one at a time, maintaining availability.

### Useful PM2 commands

```bash
pm2 status                    # View all processes
pm2 logs kha-backend          # Stream logs
pm2 logs kha-backend --lines 100  # View last 100 lines
pm2 restart kha-backend       # Hard restart (brief downtime)
pm2 stop kha-backend          # Stop all instances
pm2 delete kha-backend        # Remove from PM2
pm2 save                      # Save current process list
pm2 startup                   # Generate startup script
```

### Monitoring

```bash
pm2 monit                     # Real-time monitoring dashboard
pm2 describe kha-backend      # Detailed process info
```

## Docker Compose Deployment

The project includes a `Dockerfile` for containerized deployment.

### Typical Production Setup

- 2+ API containers (for redundancy)
- 1 Redis container/service
- MongoDB Atlas (recommended) or managed MongoDB

### Basic Flow

1. Build image:

```bash
docker compose build
```

2. Start services:

```bash
docker compose up -d
```

3. Scale API containers:

```bash
docker compose up -d --scale kha-backend=3
```

4. Verify health:

```bash
docker compose ps
curl http://localhost:5000/api/health
```

5. Check application logs:

```bash
docker compose logs -f kha-backend
```

6. Stop services:

```bash
docker compose down
```

## Queue Configuration

BullMQ workers run in each process/container instance. Concurrency is configured per queue type:

| Queue | Env Variable | Default | Purpose |
|-------|--------------|---------|---------|
| Notifications | `QUEUE_CONCURRENCY_NOTIFICATIONS` | `10` | High-volume user notifications; fast processing |
| Webhooks | `QUEUE_CONCURRENCY_WEBHOOKS` | `5` | External provider calls; rate-limited |
| Payments | `QUEUE_CONCURRENCY_PAYMENTS` | `3` | Financial operations; conservative for safety |
| Reconciliation | `QUEUE_CONCURRENCY_RECONCILIATION` | `2` | Batch processing; resource-heavy |

**Recommended starting values for 500-2,000 users:** notifications `10`, webhooks `5`, payments `3`, reconciliation `2`.

**Tuning guidance:**
- Monitor queue lag in Redis (BullMQ metrics)
- Watch MongoDB connection pool usage
- Increase concurrency gradually if queues back up
- Decrease if seeing database connection exhaustion

Each worker logs its concurrency at startup:
```
[queue] Notification worker started { queue: 'notificationQueue', concurrency: 10 }
```

## Multi-instance Cron Safety

The backend uses **Redis distributed cron locks** to prevent duplicate execution of scheduled jobs across multiple processes/containers.

### How it works

- Scheduled jobs (booking reminders, payment reconciliation) acquire a Redis lock before execution
- Lock TTL: `CRON_LOCK_TTL_MS` (default: 55000ms / 55 seconds)
- Only one instance across the entire cluster can hold the lock at a time
- If the lock holder crashes, the lock expires automatically and another instance takes over

### Cron jobs protected by distributed locks

1. **Booking reminders** - Sends notifications for upcoming bookings
2. **Payment lock expiry** - Releases expired payment locks
3. **Payment reconciliation** - Syncs pending payments with Razorpay

### Configuration

Set the lock TTL (optional):

```bash
CRON_LOCK_TTL_MS=55000
```

The TTL should be slightly less than the cron interval to prevent overlap.

### Verification

Check logs for lock acquisition:

```
[cron] Acquired lock for booking reminders
[cron] Lock contention (skip) - another instance is running
```

## Horizontal Scaling Considerations

### Socket.IO Multi-instance Support

When running multiple instances, enable Redis adapter for Socket.IO:

```bash
ENABLE_SOCKET_IO_REDIS=true
```

This ensures real-time notifications reach users regardless of which instance they're connected to.

### MongoDB Connection Pooling

Each process maintains its own connection pool. With 4 PM2 instances and default pool size of 50:
- Total connections: 4 × 50 = 200 connections

Monitor MongoDB Atlas connection metrics and adjust `MONGO_MAX_POOL_SIZE` if needed.

### Redis Connection Management

Each process creates:
- 1 Redis client for general operations
- 1 Redis client per BullMQ queue (4 queues = 4 connections)
- 1 Redis client for Socket.IO adapter (if enabled)

Total per process: ~6-7 connections

## Health Checks

Configure your load balancer to use:

```
GET /api/health
```

Returns `200 OK` with:
```json
{
  "status": "ok",
  "timestamp": "2026-04-23T10:30:00.000Z",
  "uptime": 3600,
  "mongodb": "connected",
  "redis": "connected"
}
```

## Deployment Checklist

Before deploying to production:

- [ ] All required environment variables set (see `.env.example`)
- [ ] `NODE_ENV=production`
- [ ] Redis instance running and accessible
- [ ] MongoDB Atlas connection string configured
- [ ] `REDIS_URL` configured (required for queue workers)
- [ ] `ENABLE_SOCKET_IO_REDIS=true` (for multi-instance)
- [ ] Queue concurrency values tuned for expected load
- [ ] PM2 startup script configured (`pm2 startup`)
- [ ] Log rotation configured (PM2 handles this automatically)
- [ ] Health check endpoint tested
- [ ] Zero-downtime reload tested (`pm2 reload`)

## Troubleshooting

### Workers not starting

Check logs for:
```
[queue] BullMQ not available; webhook worker not started
[queue] REDIS_URL not configured; webhook worker not started
```

**Solution:** Ensure `REDIS_URL` is set and Redis is accessible.

### Duplicate cron execution

If you see duplicate cron logs across instances:

**Solution:** Verify `REDIS_URL` is configured. Distributed locks require Redis.

### High memory usage

If processes exceed `max_memory_restart`:

**Solution:** 
- Check for memory leaks in application code
- Increase `max_memory_restart` in `ecosystem.config.js`
- Reduce queue concurrency to lower memory footprint

### Queue lag

If jobs are backing up in queues:

**Solution:**
- Increase concurrency for the affected queue
- Scale horizontally (add more instances)
- Check if external services (Razorpay, MSG91) are slow
