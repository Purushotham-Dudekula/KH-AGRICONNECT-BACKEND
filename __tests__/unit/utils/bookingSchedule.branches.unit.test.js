const { getBookingScheduledAtMs } = require("../../../src/utils/bookingSchedule");

describe("getBookingScheduledAtMs branches", () => {
  it("returns midnight UTC when time is missing", () => {
    const ms = getBookingScheduledAtMs({ date: "2026-01-15", time: "" });
    expect(new Date(ms).toISOString()).toBe("2026-01-15T00:00:00.000Z");
  });

  it("returns midnight UTC when time format is invalid", () => {
    const ms = getBookingScheduledAtMs({ date: "2026-01-15", time: "not-time" });
    expect(new Date(ms).toISOString()).toBe("2026-01-15T00:00:00.000Z");
  });

  it("clamps out-of-range hour and minute values", () => {
    const ms = getBookingScheduledAtMs({ date: "2026-01-15", time: "99:77" });
    expect(new Date(ms).toISOString()).toBe("2026-01-15T23:59:00.000Z");
  });
});
