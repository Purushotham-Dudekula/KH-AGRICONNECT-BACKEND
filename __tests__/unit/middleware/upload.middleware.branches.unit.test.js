jest.mock("multer", () => {
  const arrayHandler = jest.fn(() => "array-middleware");
  const fieldsHandler = jest.fn(() => "fields-middleware");
  const multerFactory = jest.fn(() => ({
    array: arrayHandler,
    fields: fieldsHandler,
  }));
  multerFactory.memoryStorage = jest.fn(() => "memory-storage");
  multerFactory.__arrayHandler = arrayHandler;
  multerFactory.__fieldsHandler = fieldsHandler;
  return multerFactory;
});

const multer = require("multer");
const { uploadProgressImages } = require("../../../src/middleware/upload.middleware");

describe("uploadProgressImages branches", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("early-returns next for non-multipart request", () => {
    const next = jest.fn();
    const req = { is: jest.fn(() => false) };

    uploadProgressImages(req, {}, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(multer.__arrayHandler).not.toHaveBeenCalled();
  });

  it("uses multer array handler for multipart request", () => {
    const next = jest.fn();
    const req = { is: jest.fn(() => true) };
    const res = {};
    const multerArrayMiddleware = jest.fn();
    multer.__arrayHandler.mockReturnValueOnce(multerArrayMiddleware);

    uploadProgressImages(req, res, next);

    expect(multer.__arrayHandler).toHaveBeenCalledWith("images", 5);
    expect(multerArrayMiddleware).toHaveBeenCalledWith(req, res, next);
  });
});
