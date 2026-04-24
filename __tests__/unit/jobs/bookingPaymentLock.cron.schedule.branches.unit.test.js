jest.mock("node-cron", () => ({
  schedule: jest.fn(),
}));

jest.mock("../../../src/services/redisLock.service", () => ({
  acquireLock: jest.fn(),
  releaseLock: jest.fn(),
}));

jest.mock("../../../src/models/booking.model", () => ({
  find: jest.fn(),
  findOne: jest.fn(),
  countDocuments: jest.fn(),
}));

const cron = require("node-cron");
const mongoose = require("mongoose");
const Booking = require("../../../src/models/booking.model");
const { logger } = require("../../../src/utils/logger");
const { acquireLock, releaseLock } = require("../../../src/services/redisLock.service");
const { scheduleBookingPaymentLockExpiry } = require("../../../src/jobs/bookingPaymentLock.cron");

describe("bookingPaymentLock.cron schedule branches", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.NODE_ENV = "development";
    mongoose.connection.readyState = 1;
    acquireLock.mockResolvedValue({ acquired: false, token: "t-1" });
    releaseLock.mockResolvedValue(undefined);
    Booking.countDocuments.mockResolvedValue(0);
    Booking.find.mockReturnValue({
      select: () => ({
        limit: () => ({
          lean: jest.fn().mockResolvedValue([]),
        }),
      }),
    });
  });

  test("tick exits early when leader lock not acquired", async () => {
    scheduleBookingPaymentLockExpiry();
    const tick = cron.schedule.mock.calls[0][1];

    await tick();

    expect(Booking.countDocuments).not.toHaveBeenCalled();
    expect(releaseLock).not.toHaveBeenCalled();
  });

  test("tick swallows releaseLock errors after successful run", async () => {
    acquireLock.mockResolvedValue({ acquired: true, token: "token-ok" });
    releaseLock.mockRejectedValue(new Error("unlock failed"));
    scheduleBookingPaymentLockExpiry();
    const tick = cron.schedule.mock.calls[0][1];

    await expect(tick()).resolves.toBeUndefined();
    expect(Booking.countDocuments).toHaveBeenCalled();
    expect(releaseLock).toHaveBeenCalledWith("lock:cron:booking-payment-lock-expiry", "token-ok");
  });

  test("logs schedule info outside production", () => {
    jest.spyOn(logger, "info").mockImplementation(() => {});

    scheduleBookingPaymentLockExpiry();

    expect(logger.info).toHaveBeenCalledWith(
      "[cron] booking payment_pending lock expiry scheduled",
      expect.objectContaining({ ttlMinutes: 10 })
    );
  });
});
