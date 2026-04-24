const mockRateLimit = jest.fn((opts) => opts);
const mockRedisStoreCtor = jest.fn();
const mockGetRedisClient = jest.fn();
const mockLoggerError = jest.fn();

jest.mock("express-rate-limit", () => mockRateLimit);
jest.mock("rate-limit-redis", () => ({
  RedisStore: function RedisStoreMock(opts) {
    return mockRedisStoreCtor(opts);
  },
}));
jest.mock("../../../src/services/redis.service", () => ({
  getRedisClient: (...args) => mockGetRedisClient(...args),
}));
jest.mock("../../../src/utils/logger", () => ({
  logger: {
    error: (...args) => mockLoggerError(...args),
  },
}));

describe("buildLimiter branches", () => {
  const originalEnv = process.env.NODE_ENV;

  beforeEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
    process.env.NODE_ENV = "development";
  });

  afterAll(() => {
    process.env.NODE_ENV = originalEnv;
  });

  it("throws in production when redis client is unavailable", () => {
    mockGetRedisClient.mockReturnValue(null);
    process.env.NODE_ENV = "development";
    const { buildLimiter } = require("../../../src/middleware/rateLimit.middleware");
    process.env.NODE_ENV = "production";

    expect(() =>
      buildLimiter({
        windowMs: 1000,
        maxAuthenticated: 2,
        maxUnauthenticated: 1,
        message: "too many",
      })
    ).toThrow("Redis client unavailable for rate limiting in production.");
  });

  it("falls back to memory store in non-production when RedisStore init fails", () => {
    mockGetRedisClient.mockReturnValueOnce({ call: jest.fn() });
    mockRedisStoreCtor.mockImplementationOnce(() => {
      throw new Error("boom");
    });
    const { buildLimiter } = require("../../../src/middleware/rateLimit.middleware");

    const limiter = buildLimiter({
      windowMs: 1000,
      maxAuthenticated: 2,
      maxUnauthenticated: 1,
      message: "too many",
    });

    expect(mockLoggerError).toHaveBeenCalled();
    expect(limiter.store).toBeUndefined();
  });

  it("uses bearer token check to choose max value", () => {
    mockGetRedisClient.mockReturnValueOnce(null);
    const { buildLimiter } = require("../../../src/middleware/rateLimit.middleware");

    const limiter = buildLimiter({
      windowMs: 1000,
      maxAuthenticated: 7,
      maxUnauthenticated: 3,
      message: "too many",
    });

    expect(limiter.max({ headers: { authorization: "Bearer abc" } })).toBe(7);
    expect(limiter.max({ headers: { authorization: "Basic abc" } })).toBe(3);
  });
});
