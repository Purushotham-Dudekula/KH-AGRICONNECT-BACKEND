const mongoose = require("mongoose");
const Payment = require("../../src/models/payment.model");

describe("payment.model validation", () => {
  test("invalid payment type throws ValidationError", () => {
    const doc = new Payment({
      bookingId: new mongoose.Types.ObjectId(),
      userId: new mongoose.Types.ObjectId(),
      amount: 100,
      type: "invalid_type",
      status: "PENDING",
      paymentMethod: "upi",
    });

    const err = doc.validateSync();
    expect(err).toBeTruthy();
    expect(err.name).toBe("ValidationError");
    expect(err.errors.type).toBeTruthy();
  });
});
