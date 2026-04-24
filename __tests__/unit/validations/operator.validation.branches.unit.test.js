const {
  updateBankDetails,
  updateLocation,
} = require("../../../src/validations/operator.validation");

describe("operator.validation branches", () => {
  it("accepts and normalizes valid IFSC with spaces and lowercase", () => {
    const { value, error } = updateBankDetails.validate({
      accountNumber: "12345",
      ifsc: " hdfc 0abc123 ",
    });

    expect(error).toBeUndefined();
    expect(value.ifsc).toBe("HDFC0ABC123");
  });

  it("rejects invalid IFSC format via custom validator", () => {
    const { error } = updateBankDetails.validate({
      accountNumber: "12345",
      ifsc: "INVALID",
    });

    expect(error).toBeDefined();
    expect(error.message).toContain("ifsc must be a valid 11-character IFSC");
  });

  it("allows unknown keys in updateLocation schema", () => {
    const { error, value } = updateLocation.validate({
      latitude: 20.1,
      longitude: 72.2,
      extra: "allowed",
    });

    expect(error).toBeUndefined();
    expect(value.extra).toBe("allowed");
  });
});
