describe("paymentReconciliation.cron additional branches", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    jest.resetModules();
    process.env = { ...originalEnv, NODE_ENV: "development", RAZORPAY_KEY_ID: "rzp_key" };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.clearAllMocks();
  });

  test("skips tick when payments are disabled", async () => {
    jest.doMock("node-cron", () => ({ schedule: jest.fn() }));
    jest.doMock("../../../src/config/env", () => ({ env: { enablePayments: false } }));
    jest.doMock("../../../src/queues/payment.queue", () => ({
      enqueueReconcilePaymentsJob: jest.fn(),
      reconcilePaymentsOnce: jest.fn(),
    }));
    jest.doMock("../../../src/models/payment.model", () => ({ countDocuments: jest.fn().mockResolvedValue(0) }));
    jest.doMock("../../../src/models/booking.model", () => ({ countDocuments: jest.fn().mockResolvedValue(0) }));

    const cron = require("node-cron");
    const { logger } = require("../../../src/utils/logger");
    const { enqueueReconcilePaymentsJob } = require("../../../src/queues/payment.queue");
    const { schedulePaymentReconciliation } = require("../../../src/jobs/paymentReconciliation.cron");

    jest.spyOn(logger, "info").mockImplementation(() => {});
    schedulePaymentReconciliation();
    const tick = cron.schedule.mock.calls[0][1];
    await tick();

    expect(enqueueReconcilePaymentsJob).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(
      "[PAYMENT_QUEUE_SKIP] reconciliation cron tick skipped (payments disabled)",
      expect.any(Object)
    );
  });

  test("production without Razorpay key logs warning and returns", async () => {
    process.env.NODE_ENV = "production";
    delete process.env.RAZORPAY_KEY_ID;

    jest.doMock("node-cron", () => ({ schedule: jest.fn() }));
    jest.doMock("../../../src/config/env", () => ({ env: { enablePayments: true } }));
    jest.doMock("../../../src/queues/payment.queue", () => ({
      enqueueReconcilePaymentsJob: jest.fn(),
      reconcilePaymentsOnce: jest.fn(),
    }));
    jest.doMock("../../../src/models/payment.model", () => ({ countDocuments: jest.fn().mockResolvedValue(0) }));
    jest.doMock("../../../src/models/booking.model", () => ({ countDocuments: jest.fn().mockResolvedValue(0) }));

    const cron = require("node-cron");
    const { logger } = require("../../../src/utils/logger");
    const { enqueueReconcilePaymentsJob } = require("../../../src/queues/payment.queue");
    const { schedulePaymentReconciliation } = require("../../../src/jobs/paymentReconciliation.cron");
    jest.spyOn(logger, "warn").mockImplementation(() => {});

    schedulePaymentReconciliation();
    const tick = cron.schedule.mock.calls[0][1];
    await tick();

    expect(logger.warn).toHaveBeenCalledWith("[reconcile] Skipping: Razorpay not configured");
    expect(enqueueReconcilePaymentsJob).not.toHaveBeenCalled();
  });
});
