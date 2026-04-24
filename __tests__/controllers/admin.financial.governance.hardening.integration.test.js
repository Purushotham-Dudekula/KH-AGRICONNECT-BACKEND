const jwt = require("jsonwebtoken");
const request = require("supertest");

const { createApp } = require("../../src/app");
const Admin = require("../../src/models/admin.model");
const Booking = require("../../src/models/booking.model");
const Payment = require("../../src/models/payment.model");
const User = require("../../src/models/user.model");
const Tractor = require("../../src/models/tractor.model");
const {
  connectMongoMemory,
  disconnectMongoMemory,
  resetDatabase,
  seedBookingFixtures,
} = require("../helpers/mongoMemoryHarness");

function adminToken(admin) {
  return jwt.sign({ id: String(admin._id), scope: "admin" }, process.env.JWT_SECRET, { expiresIn: "1h" });
}

describe("admin financial + governance hardening", () => {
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
    process.env.REDIS_DISABLED = "true";
    delete process.env.REDIS_URL;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  test("refund approve updates booking + payment state", async () => {
    const admin = await Admin.create({ name: "Admin A", email: "admina@example.com", role: "admin", isActive: true });
    const token = adminToken(admin);
    const { farmer, operator, tractor } = await seedBookingFixtures();
    const booking = await Booking.create({
      farmer: farmer._id,
      operator: operator._id,
      tractor: tractor._id,
      status: "cancelled",
      cancelledBy: "operator",
      refundStatus: "pending",
      paymentStatus: "advance_paid",
      serviceType: "int_test_svc",
      date: new Date(Date.now() + 86400000),
      time: "10:00",
      totalAmount: 1000,
      platformFee: 100,
    });
    await Payment.create({
      bookingId: booking._id,
      userId: farmer._id,
      amount: 500,
      type: "advance",
      status: "SUCCESS",
      paymentMethod: "cash",
    });

    const res = await request(app)
      .post(`/api/v1/admin/refunds/${booking._id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ action: "approve", refundReason: "approved" });

    expect(res.status).toBe(200);
    const updatedBooking = await Booking.findById(booking._id).lean();
    const updatedPayment = await Payment.findOne({ bookingId: booking._id }).lean();
    expect(updatedBooking.refundStatus).toBe("approved");
    expect(updatedPayment.status).toBe("REFUNDED");
  });

  test("refund reject stores reason and status", async () => {
    const admin = await Admin.create({ name: "Admin B", email: "adminb@example.com", role: "admin", isActive: true });
    const token = adminToken(admin);
    const { farmer, operator, tractor } = await seedBookingFixtures();
    const booking = await Booking.create({
      farmer: farmer._id,
      operator: operator._id,
      tractor: tractor._id,
      status: "cancelled",
      cancelledBy: "operator",
      refundStatus: "pending",
      paymentStatus: "advance_paid",
      serviceType: "int_test_svc",
      date: new Date(Date.now() + 86400000),
      time: "10:00",
      totalAmount: 1000,
      platformFee: 100,
    });

    const res = await request(app)
      .post(`/api/v1/admin/refunds/${booking._id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ action: "reject", refundReason: "policy reject" });

    expect(res.status).toBe(200);
    const updatedBooking = await Booking.findById(booking._id).lean();
    expect(updatedBooking.refundStatus).toBe("rejected");
    expect(updatedBooking.refundReason).toBe("policy reject");
  });

  test("refund already processed returns 409", async () => {
    const admin = await Admin.create({ name: "Admin C", email: "adminc@example.com", role: "admin", isActive: true });
    const token = adminToken(admin);
    const { farmer, operator, tractor } = await seedBookingFixtures();
    const booking = await Booking.create({
      farmer: farmer._id,
      operator: operator._id,
      tractor: tractor._id,
      status: "cancelled",
      cancelledBy: "operator",
      refundStatus: "pending",
      paymentStatus: "advance_paid",
      serviceType: "int_test_svc",
      date: new Date(Date.now() + 86400000),
      time: "10:00",
      totalAmount: 1000,
      platformFee: 100,
    });
    await Payment.create({
      bookingId: booking._id,
      userId: farmer._id,
      amount: 500,
      type: "advance",
      status: "SUCCESS",
      paymentMethod: "cash",
    });

    await request(app)
      .post(`/api/v1/admin/refunds/${booking._id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ action: "approve", refundReason: "first" });
    const second = await request(app)
      .post(`/api/v1/admin/refunds/${booking._id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ action: "approve", refundReason: "second" });

    expect(second.status).toBe(409);
  });

  test("revenue stats: advance excluded, full included, split not double-counted", async () => {
    const admin = await Admin.create({ name: "Admin D", email: "admind@example.com", role: "admin", isActive: true });
    const token = adminToken(admin);
    const { farmer, operator, tractor } = await seedBookingFixtures();
    const base = {
      farmer: farmer._id,
      operator: operator._id,
      tractor: tractor._id,
      status: "completed",
      paymentStatus: "balance_due",
      serviceType: "int_test_svc",
      date: new Date(Date.now() + 86400000),
      time: "10:00",
      totalAmount: 1000,
    };
    const bAdvanceOnly = await Booking.create({ ...base, platformFee: 70 });
    const bFull = await Booking.create({ ...base, platformFee: 90 });
    const bSplit = await Booking.create({ ...base, platformFee: 110 });
    await Payment.create([
      { bookingId: bAdvanceOnly._id, userId: farmer._id, amount: 300, type: "advance", status: "SUCCESS", paymentMethod: "upi" },
      { bookingId: bFull._id, userId: farmer._id, amount: 1000, type: "full", status: "SUCCESS", paymentMethod: "upi" },
      { bookingId: bSplit._id, userId: farmer._id, amount: 300, type: "advance", status: "SUCCESS", paymentMethod: "upi" },
      { bookingId: bSplit._id, userId: farmer._id, amount: 700, type: "remaining", status: "SUCCESS", paymentMethod: "upi" },
      { bookingId: bSplit._id, userId: farmer._id, amount: 1000, type: "full", status: "SUCCESS", paymentMethod: "upi" },
    ]);

    const res = await request(app).get("/api/v1/admin/dashboard/revenue").set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.totalRevenue).toBe(200);
  });

  test("reject operator + tractor and reject already-approved operator behavior", async () => {
    const admin = await Admin.create({ name: "Admin E", email: "admine@example.com", role: "admin", isActive: true });
    const token = adminToken(admin);
    const { operator, tractor } = await seedBookingFixtures();

    await User.updateOne({ _id: operator._id }, { $set: { verificationStatus: "approved" } });
    const rejectOperatorRes = await request(app)
      .patch(`/api/v1/admin/reject-operator/${operator._id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ reason: "kyc mismatch" });
    expect(rejectOperatorRes.status).toBe(200);
    const rejectedOperator = await User.findById(operator._id).lean();
    expect(rejectedOperator.verificationStatus).toBe("rejected");

    const rejectTractorRes = await request(app)
      .patch(`/api/v1/admin/reject-tractor/${tractor._id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ reason: "registration invalid" });
    expect(rejectTractorRes.status).toBe(200);
    const rejectedTractor = await Tractor.findById(tractor._id).lean();
    expect(rejectedTractor.verificationStatus).toBe("rejected");
    expect(rejectedTractor.isAvailable).toBe(false);
  });

  test("super-admin endpoints: admin forbidden, super-admin allowed", async () => {
    const admin = await Admin.create({ name: "Admin F", email: "adminf@example.com", role: "admin", isActive: true });
    const superAdmin = await Admin.create({
      name: "Super Admin",
      email: "superadmin@example.com",
      role: "super_admin",
      isActive: true,
    });
    const adminJwt = adminToken(admin);
    const superJwt = adminToken(superAdmin);

    const forbidden = await request(app).get("/api/v1/super-admin/admins").set("Authorization", `Bearer ${adminJwt}`);
    const allowed = await request(app).get("/api/v1/super-admin/admins").set("Authorization", `Bearer ${superJwt}`);

    expect(forbidden.status).toBe(403);
    expect(allowed.status).toBe(200);
  });
});
