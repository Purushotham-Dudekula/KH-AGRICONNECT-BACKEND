const request = require("supertest");
const mongoose = require("mongoose");

const { createApp } = require("../../src/app");
const Booking = require("../../src/models/booking.model");
const Payment = require("../../src/models/payment.model");
const {
  connectMongoMemory,
  disconnectMongoMemory,
  resetDatabase,
  seedBookingFixtures,
  createPendingBookingForFarmer,
} = require("../helpers/mongoMemoryHarness");

describe("booking.controller financial hardening", () => {
  let app;
  const originalEnv = { ...process.env };

  beforeAll(async () => {
    await connectMongoMemory();
    app = createApp();
  }, 120000);

  afterAll(async () => {
    await disconnectMongoMemory();
  });

  beforeEach(async () => {
    await resetDatabase();
    process.env.NODE_ENV = "development";
    process.env.ALLOW_DEV_PAYMENT = "true";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  test("cancel before 24h-equivalent window yields full refund snapshot", async () => {
    const { farmerToken, farmer, operator, tractor } = await seedBookingFixtures();
    const booking = await createPendingBookingForFarmer({
      farmerId: farmer._id,
      operatorId: operator._id,
      tractorId: tractor._id,
    });
    booking.status = "pending";
    booking.totalAmount = 1000;
    booking.startTime = new Date(Date.now() + 26 * 60 * 60 * 1000);
    await booking.save();

    const res = await request(app)
      .post(`/api/v1/bookings/${booking._id}/cancel`)
      .set("Authorization", `Bearer ${farmerToken}`)
      .send({ reason: "before window" });

    expect(res.status).toBe(200);
    const row = await Booking.findById(booking._id).lean();
    expect(row.status).toBe("cancelled");
    expect(row.refundAmount).toBe(1000);
    expect(row.cancellationCharge).toBe(0);
  });

  test("cancel within short window yields partial refund + penalty", async () => {
    const { farmerToken, farmer, operator, tractor } = await seedBookingFixtures();
    const booking = await createPendingBookingForFarmer({
      farmerId: farmer._id,
      operatorId: operator._id,
      tractorId: tractor._id,
    });
    booking.status = "accepted";
    booking.paymentStatus = "advance_due";
    booking.totalAmount = 1000;
    booking.startTime = new Date(Date.now() + 60 * 60 * 1000);
    await booking.save();

    const res = await request(app)
      .post(`/api/v1/bookings/${booking._id}/cancel`)
      .set("Authorization", `Bearer ${farmerToken}`)
      .send({ reason: "within window" });

    expect(res.status).toBe(200);
    const row = await Booking.findById(booking._id).lean();
    expect(row.status).toBe("cancelled");
    expect(row.refundAmount).toBe(500);
    expect(row.cancellationCharge).toBe(500);
  });

  test("cancel after job started yields no refund", async () => {
    const { farmerToken, farmer, operator, tractor } = await seedBookingFixtures();
    const booking = await createPendingBookingForFarmer({
      farmerId: farmer._id,
      operatorId: operator._id,
      tractorId: tractor._id,
    });
    booking.status = "in_progress";
    booking.paymentStatus = "advance_paid";
    booking.totalAmount = 1000;
    booking.startTime = new Date(Date.now() - 30 * 60 * 1000);
    await booking.save();

    const res = await request(app)
      .post(`/api/v1/bookings/${booking._id}/cancel`)
      .set("Authorization", `Bearer ${farmerToken}`)
      .send({ reason: "started" });

    expect(res.status).toBe(200);
    const row = await Booking.findById(booking._id).lean();
    expect(row.status).toBe("cancelled");
    expect(row.refundAmount).toBe(0);
    expect(row.cancellationCharge).toBe(1000);
  });

  test("cancel already cancelled booking returns 409", async () => {
    const { farmerToken, farmer, operator, tractor } = await seedBookingFixtures();
    const booking = await createPendingBookingForFarmer({
      farmerId: farmer._id,
      operatorId: operator._id,
      tractorId: tractor._id,
    });
    booking.status = "cancelled";
    await booking.save();

    const res = await request(app)
      .post(`/api/v1/bookings/${booking._id}/cancel`)
      .set("Authorization", `Bearer ${farmerToken}`)
      .send({ reason: "duplicate cancel" });

    expect(res.status).toBe(409);
  });

  test("advance payment duplicate attempt remains idempotent (single DB payment)", async () => {
    const { farmerToken, farmer, operator, tractor } = await seedBookingFixtures();
    const booking = await createPendingBookingForFarmer({
      farmerId: farmer._id,
      operatorId: operator._id,
      tractorId: tractor._id,
    });
    booking.status = "accepted";
    booking.paymentStatus = "advance_due";
    booking.advanceAmount = 200;
    await booking.save();

    const r1 = await request(app)
      .post(`/api/v1/bookings/${booking._id}/pay-advance`)
      .set("Authorization", `Bearer ${farmerToken}`)
      .send({ paymentMethod: "upi", transactionId: "txn-first" });
    const r2 = await request(app)
      .post(`/api/v1/bookings/${booking._id}/pay-advance`)
      .set("Authorization", `Bearer ${farmerToken}`)
      .send({ paymentMethod: "upi", transactionId: "txn-second" });

    expect([200, 409]).toContain(r1.status);
    expect([200, 409]).toContain(r2.status);
    const count = await Payment.countDocuments({ bookingId: booking._id, type: "advance" });
    expect(count).toBe(1);
    const row = await Booking.findById(booking._id).lean();
    expect(row.paymentStatus).toBe("advance_paid");
  });

  test("refund attempt on non-refundable status (completed) is rejected", async () => {
    const { farmerToken, farmer, operator, tractor } = await seedBookingFixtures();
    const booking = await createPendingBookingForFarmer({
      farmerId: farmer._id,
      operatorId: operator._id,
      tractorId: tractor._id,
    });
    booking.status = "completed";
    booking.paymentStatus = "balance_due";
    await booking.save();

    const res = await request(app)
      .post(`/api/v1/bookings/${booking._id}/cancel`)
      .set("Authorization", `Bearer ${farmerToken}`)
      .send({ reason: "non refundable attempt" });

    expect(res.status).toBe(400);
    const row = await Booking.findById(booking._id).lean();
    expect(row.status).toBe("completed");
  });
});
