const mockAdd = jest.fn();
const mockQueueCtor = jest.fn().mockImplementation(() => ({ add: mockAdd }));
const workerInstances = [];
const mockWorkerCtor = jest.fn().mockImplementation((name, processor) => {
  const handlers = {};
  const instance = {
    name,
    processor,
    on: jest.fn((event, cb) => {
      handlers[event] = cb;
    }),
    _handlers: handlers,
  };
  workerInstances.push(instance);
  return instance;
});

jest.mock("bullmq", () => ({
  Queue: mockQueueCtor,
  Worker: mockWorkerCtor,
}));

jest.mock("../../../src/queues/redis.connection", () => ({
  createBullConnection: jest.fn(),
}));

jest.mock("../../../src/services/paymentFinalizerInvoke.service", () => ({
  invokeFinalizeRazorpayPaymentCaptured: jest.fn().mockResolvedValue({ ok: true }),
}));

jest.mock("../../../src/config/env", () => ({
  env: { enablePayments: true },
}));

function load() {
  const logger = require("../../../src/utils/logger").logger;
  const { createBullConnection } = require("../../../src/queues/redis.connection");
  const {
    invokeFinalizeRazorpayPaymentCaptured,
  } = require("../../../src/services/paymentFinalizerInvoke.service");
  const { startWebhookWorker } = require("../../../src/queues/webhook.queue");
  return { logger, createBullConnection, invokeFinalizeRazorpayPaymentCaptured, startWebhookWorker };
}

describe("webhook.queue worker branches", () => {
  beforeEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
    workerInstances.length = 0;
    process.env.NODE_ENV = "development";
  });

  test("startWebhookWorker returns singleton worker and processes job", async () => {
    const { startWebhookWorker, createBullConnection, invokeFinalizeRazorpayPaymentCaptured } = load();
    createBullConnection.mockReturnValue({});

    const first = startWebhookWorker();
    const second = startWebhookWorker();
    expect(first).toBe(second);

    await first.processor({
      name: "razorpay.payment.captured",
      data: { paymentId: "pay_1", webhookEvent: "payment.captured", eventId: "evt_1" },
    });

    expect(invokeFinalizeRazorpayPaymentCaptured).toHaveBeenCalledWith(
      expect.objectContaining({ paymentId: "pay_1", source: "webhook" })
    );
  });

  test("worker failed handler enqueues to DLQ on final attempt", async () => {
    const { startWebhookWorker, createBullConnection } = load();
    createBullConnection.mockReturnValue({});
    const worker = startWebhookWorker();
    const failed = worker._handlers.failed;

    await failed(
      {
        id: "job-1",
        name: "razorpay.payment.captured",
        attemptsMade: 5,
        opts: { attempts: 5 },
        data: { paymentId: "pay_2", webhookEvent: "payment.captured" },
      },
      new Error("hard fail")
    );

    expect(mockQueueCtor).toHaveBeenCalled();
    expect(mockAdd).toHaveBeenCalledWith(
      "razorpay.payment.captured",
      expect.objectContaining({ paymentId: "pay_2", originalQueue: "webhookQueue" }),
      expect.any(Object)
    );
  });

  test("worker failed handler logs DLQ enqueue error branch", async () => {
    mockAdd.mockRejectedValueOnce(new Error("dlq down"));
    const { startWebhookWorker, createBullConnection, logger } = load();
    jest.spyOn(logger, "error").mockImplementation(() => {});
    createBullConnection.mockReturnValue({});
    const worker = startWebhookWorker();

    await worker._handlers.failed(
      {
        id: "job-2",
        name: "razorpay.payment.captured",
        attemptsMade: 2,
        opts: { attempts: 2 },
        data: { paymentId: "pay_3" },
      },
      new Error("final fail")
    );

    expect(logger.error).toHaveBeenCalledWith(
      "[queue] Webhook DLQ enqueue failed",
      expect.objectContaining({ queue: "webhookQueueDLQ" })
    );
  });
});
