const mongoose = require("mongoose");

jest.mock("../../../src/models/notification.model", () => ({
  find: jest.fn(),
}));

jest.mock("../../../src/models/booking.model", () => ({
  findById: jest.fn(),
}));

const Notification = require("../../../src/models/notification.model");
const Booking = require("../../../src/models/booking.model");
const { logger } = require("../../../src/utils/logger");
const { registerSocketConnectionHandlers } = require("../../../src/socket/socket.gateway");

function createSocket(userId) {
  const handlers = {};
  return {
    id: "socket-1",
    data: { userId: String(userId) },
    join: jest.fn(),
    emit: jest.fn(),
    on: jest.fn((event, cb) => {
      handlers[event] = cb;
    }),
    _handlers: handlers,
  };
}

function mockUnread(notifications = []) {
  Notification.find.mockReturnValue({
    sort: jest.fn().mockReturnValue({
      limit: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(notifications),
      }),
    }),
  });
}

describe("socket.gateway registerSocketConnectionHandlers", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(logger, "info").mockImplementation(() => {});
    jest.spyOn(logger, "warn").mockImplementation(() => {});
  });

  test("joins user room on connect and logs connect/disconnect", async () => {
    const userId = new mongoose.Types.ObjectId().toString();
    const socket = createSocket(userId);
    mockUnread([]);
    const io = { on: jest.fn() };

    registerSocketConnectionHandlers(io);
    const connectionHandler = io.on.mock.calls[0][1];
    connectionHandler(socket);
    await Promise.resolve();

    expect(socket.join).toHaveBeenCalledWith(`user:${userId}`);
    expect(logger.info).toHaveBeenCalledWith(`Socket connected: ${socket.id}`, { userId });

    socket._handlers.disconnect();
    expect(logger.info).toHaveBeenCalledWith(`Socket disconnected: ${socket.id}`, { userId });
  });

  test("subscribe_booking joins booking room for allowed member", async () => {
    const userId = new mongoose.Types.ObjectId().toString();
    const bookingId = new mongoose.Types.ObjectId().toString();
    const socket = createSocket(userId);
    mockUnread([]);
    Booking.findById.mockReturnValue({
      select: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue({
          farmer: userId,
          operator: new mongoose.Types.ObjectId().toString(),
        }),
      }),
    });
    const io = { on: jest.fn() };

    registerSocketConnectionHandlers(io);
    const connectionHandler = io.on.mock.calls[0][1];
    connectionHandler(socket);
    await socket._handlers.subscribe_booking(bookingId);

    expect(socket.join).toHaveBeenCalledWith(`booking:${bookingId}`);
  });

  test("subscribe_booking ignores invalid id and unauthorized booking", async () => {
    const userId = new mongoose.Types.ObjectId().toString();
    const validBookingId = new mongoose.Types.ObjectId().toString();
    const socket = createSocket(userId);
    mockUnread([]);
    Booking.findById.mockReturnValue({
      select: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue({
          farmer: new mongoose.Types.ObjectId().toString(),
          operator: new mongoose.Types.ObjectId().toString(),
        }),
      }),
    });
    const io = { on: jest.fn() };

    registerSocketConnectionHandlers(io);
    const connectionHandler = io.on.mock.calls[0][1];
    connectionHandler(socket);

    await socket._handlers.subscribe_booking("not-an-object-id");
    await socket._handlers.subscribe_booking(validBookingId);

    expect(socket.join).not.toHaveBeenCalledWith(`booking:${validBookingId}`);
  });

  test("deprecated subscribe_user logs warning and rejoins own room", async () => {
    const userId = new mongoose.Types.ObjectId().toString();
    const socket = createSocket(userId);
    mockUnread([{ _id: "n1" }]);
    const io = { on: jest.fn() };

    registerSocketConnectionHandlers(io);
    const connectionHandler = io.on.mock.calls[0][1];
    connectionHandler(socket);
    await Promise.resolve();

    socket._handlers.subscribe_user(userId);
    await Promise.resolve();

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: "subscribe_user", socketId: socket.id, userId }),
      expect.stringContaining("DEPRECATED: subscribe_user event received")
    );
    expect(socket.join).toHaveBeenCalledWith(`user:${userId}`);
  });
});
