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

function load() {
  const logger = require("../../../src/utils/logger").logger;
  const { createBullConnection } = require("../../../src/queues/redis.connection");
  const { startNotificationWorker } = require("../../../src/queues/notification.queue");
  return { logger, createBullConnection, startNotificationWorker };
}

describe("notification.queue worker branches", () => {
  beforeEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
    workerInstances.length = 0;
    process.env.NODE_ENV = "development";
  });

  test("startNotificationWorker invokes processFn for jobs", async () => {
    const processFn = jest.fn().mockResolvedValue(undefined);
    const { startNotificationWorker, createBullConnection } = load();
    createBullConnection.mockReturnValue({});
    const worker = startNotificationWorker(processFn);

    await worker.processor({ data: { kind: "retry", id: "n-1" } });

    expect(processFn).toHaveBeenCalledWith({ kind: "retry", id: "n-1" });
  });

  test("failed handler sends to DLQ when attempts exhausted", async () => {
    const { startNotificationWorker, createBullConnection } = load();
    createBullConnection.mockReturnValue({});
    const worker = startNotificationWorker(jest.fn());

    await worker._handlers.failed(
      {
        id: "job-1",
        name: "notification.retry",
        attemptsMade: 3,
        opts: { attempts: 3 },
        data: { userId: "u1" },
      },
      new Error("notify fail")
    );

    expect(mockAdd).toHaveBeenCalledWith(
      "notification.retry",
      expect.objectContaining({ originalQueue: "notificationQueue" }),
      expect.any(Object)
    );
  });

  test("failed handler logs when DLQ add throws", async () => {
    mockAdd.mockRejectedValueOnce(new Error("dlq broken"));
    const { startNotificationWorker, createBullConnection, logger } = load();
    jest.spyOn(logger, "error").mockImplementation(() => {});
    createBullConnection.mockReturnValue({});
    const worker = startNotificationWorker(jest.fn());

    await worker._handlers.failed(
      {
        id: "job-2",
        name: "notification.retry",
        attemptsMade: 2,
        opts: { attempts: 2 },
        data: { userId: "u2" },
      },
      new Error("hard fail")
    );

    expect(logger.error).toHaveBeenCalledWith(
      "[queue] Notification DLQ enqueue failed",
      expect.objectContaining({ queue: "notificationQueueDLQ" })
    );
  });
});
