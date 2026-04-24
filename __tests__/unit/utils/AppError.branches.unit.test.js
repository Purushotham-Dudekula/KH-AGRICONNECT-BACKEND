const { AppError } = require("../../../src/utils/AppError");

describe("AppError branches", () => {
  it("uses default status code when omitted", () => {
    const err = new AppError("boom");
    expect(err.statusCode).toBe(500);
    expect(err.code).toBeUndefined();
  });

  it("sets optional metadata fields when provided", () => {
    const err = new AppError("boom", 403, {
      code: "FORBIDDEN",
      userTip: "retry later",
      retryable: false,
    });

    expect(err.statusCode).toBe(403);
    expect(err.code).toBe("FORBIDDEN");
    expect(err.userTip).toBe("retry later");
    expect(err.retryable).toBe(false);
  });
});
