const {
  createService,
  updateService,
  serviceIdParam,
} = require("../../../src/validations/services.validation");

describe("services.validation branches", () => {
  it("rejects duplicate type names (case-insensitive)", () => {
    const { error } = createService.validate({
      name: "Ploughing",
      code: "ploughing",
      pricePerHour: 400,
      types: [
        { name: "mini", pricePerHour: 100 },
        { name: " MINI ", pricePerHour: 120 },
      ],
    });

    expect(error).toBeDefined();
    expect(error.message).toContain("Duplicate service type not allowed");
  });

  it("requires at least one price field in createService", () => {
    const { error } = createService.validate({
      name: "Harvesting",
      code: "harvesting",
    });

    expect(error).toBeDefined();
    expect(error.message).toContain("pricePerHour and/or pricePerAcre is required");
  });

  it("enforces min 1 key on updateService", () => {
    const { error } = updateService.validate({});
    expect(error).toBeDefined();
  });

  it("rejects invalid service id param length", () => {
    const { error } = serviceIdParam.validate({ id: "1234" });
    expect(error).toBeDefined();
    expect(error.message).toContain("must be a valid ID");
  });
});
