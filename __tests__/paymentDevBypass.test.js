describe("Payment verification (dev bypass)", () => {
  const ORIGINAL_ENV = process.env.NODE_ENV;
  const ORIGINAL_ALLOW_DEV_PAYMENT = process.env.ALLOW_DEV_PAYMENT;

  afterEach(() => {
    process.env.NODE_ENV = ORIGINAL_ENV;
    process.env.ALLOW_DEV_PAYMENT = ORIGINAL_ALLOW_DEV_PAYMENT;
    jest.resetModules();
  });

  test("verifyPayment bypasses when NODE_ENV != production", async () => {
    process.env.NODE_ENV = "development";
    process.env.ALLOW_DEV_PAYMENT = "true";
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const { verifyPayment } = require("../src/services/payment.service");

    const res = await verifyPayment({
      orderId: "",
      paymentId: "",
      signature: "",
    });
    warn.mockRestore();

    expect(res).toEqual(
      expect.objectContaining({
        verified: true,
        message: "DEV MODE BYPASS",
      })
    );
  });

  test("verifyPayment returns failure response in production when required fields are missing", async () => {
    process.env.NODE_ENV = "production";
    const { verifyPayment } = require("../src/services/payment.service");

    const res = await verifyPayment({
      orderId: "",
      paymentId: "",
      signature: "",
    });

    expect(res).toEqual(
      expect.objectContaining({
        verified: false,
      })
    );
    expect(String(res.message || "")).toMatch(/required/i);
  });
});

