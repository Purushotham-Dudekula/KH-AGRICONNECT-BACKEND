const { sendSuccess } = require("../../../src/utils/apiResponse");

describe("sendSuccess branches", () => {
  it("uses default empty object when data is omitted", () => {
    const json = jest.fn();
    const status = jest.fn(() => ({ json }));
    const res = { status };

    sendSuccess(res, 200, "ok");

    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith({
      success: true,
      message: "ok",
      data: {},
    });
  });
});
