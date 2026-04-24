const http = require("http");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const { io: ioClient } = require("socket.io-client");

const User = require("../src/models/user.model");
const Booking = require("../src/models/booking.model");
const { createApp } = require("../src/app");
const { logger } = require("../src/utils/logger");
const { attachSocketGateway } = require("../src/socket/socket.gateway");
const { connectMongoMemory, disconnectMongoMemory, resetDatabase } = require("./helpers/mongoMemoryHarness");

describe("socket.io security and legacy compatibility", () => {
  let app;
  let httpServer;
  let io;
  let baseUrl;
  let farmer;
  let operator;
  let otherFarmer;
  let bookingForFarmer;
  let bookingForOperator;
  let bookingOtherUser;

  async function startSocketServer() {
    app = createApp();
    httpServer = http.createServer(app);
    io = attachSocketGateway(httpServer, { corsOrigins: "*", app });
    await new Promise((resolve) => httpServer.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
  }

  async function stopSocketServer() {
    if (io) {
      await new Promise((resolve) => io.close(() => resolve()));
      io = null;
    }
    if (httpServer) {
      await new Promise((resolve) => httpServer.close(() => resolve()));
      httpServer = null;
    }
  }

  async function connectWithToken(token) {
    return await new Promise((resolve, reject) => {
      const socket = ioClient(baseUrl, {
        transports: ["websocket"],
        forceNew: true,
        reconnection: false,
        auth: token ? { token } : {},
      });

      socket.once("connect", () => resolve(socket));
      socket.once("connect_error", (err) => {
        socket.close();
        reject(err);
      });
    });
  }

  beforeAll(async () => {
    await connectMongoMemory();
  }, 120000);

  afterAll(async () => {
    await stopSocketServer();
    await disconnectMongoMemory();
  }, 120000);

  beforeEach(async () => {
    await resetDatabase();
    await startSocketServer();

    farmer = await User.create({
      phone: "+919900000101",
      role: "farmer",
      name: "Socket Farmer",
      verificationStatus: "approved",
    });
    operator = await User.create({
      phone: "+919900000102",
      role: "operator",
      name: "Socket Operator",
      verificationStatus: "approved",
    });
    otherFarmer = await User.create({
      phone: "+919900000103",
      role: "farmer",
      name: "Other Farmer",
      verificationStatus: "approved",
    });

    bookingForFarmer = await Booking.create({
      farmer: farmer._id,
      operator: operator._id,
      tractor: new mongoose.Types.ObjectId(),
      serviceType: "int_test_svc",
      date: new Date(Date.now() + 86400000),
      time: "10:00",
      status: "pending",
      paymentStatus: "no_payment",
    });
    bookingForOperator = await Booking.create({
      farmer: otherFarmer._id,
      operator: operator._id,
      tractor: new mongoose.Types.ObjectId(),
      serviceType: "int_test_svc",
      date: new Date(Date.now() + 2 * 86400000),
      time: "11:00",
      status: "accepted",
      paymentStatus: "advance_due",
    });
    bookingOtherUser = await Booking.create({
      farmer: otherFarmer._id,
      operator: new mongoose.Types.ObjectId(),
      tractor: new mongoose.Types.ObjectId(),
      serviceType: "int_test_svc",
      date: new Date(Date.now() + 3 * 86400000),
      time: "12:00",
      status: "pending",
      paymentStatus: "no_payment",
    });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await stopSocketServer();
  });

  test("auth enforcement: valid farmer and operator JWT connect", async () => {
    const farmerToken = jwt.sign({ id: String(farmer._id) }, process.env.JWT_SECRET, { expiresIn: "1h" });
    const operatorToken = jwt.sign({ id: String(operator._id) }, process.env.JWT_SECRET, { expiresIn: "1h" });
    const farmerSocket = await connectWithToken(farmerToken);
    const operatorSocket = await connectWithToken(operatorToken);

    expect(farmerSocket.connected).toBe(true);
    expect(operatorSocket.connected).toBe(true);

    farmerSocket.close();
    operatorSocket.close();
  });

  test("auth enforcement: admin tokenType token is rejected", async () => {
    const adminToken = jwt.sign(
      { id: String(farmer._id), tokenType: "admin" },
      process.env.JWT_SECRET,
      { expiresIn: "1h" }
    );
    await expect(connectWithToken(adminToken)).rejects.toMatchObject({ message: "Invalid token" });
  });

  test("auth enforcement: expired JWT is rejected", async () => {
    const expiredToken = jwt.sign({ id: String(farmer._id) }, process.env.JWT_SECRET, { expiresIn: -10 });
    await expect(connectWithToken(expiredToken)).rejects.toMatchObject({ message: "Authentication failed" });
  });

  test("auth enforcement: missing token is rejected", async () => {
    await expect(connectWithToken(null)).rejects.toMatchObject({ message: "Authentication required" });
  });

  test("room subscription: farmer can subscribe to own booking room", async () => {
    const farmerToken = jwt.sign({ id: String(farmer._id) }, process.env.JWT_SECRET, { expiresIn: "1h" });
    const socket = await connectWithToken(farmerToken);
    socket.emit("subscribe_booking", String(bookingForFarmer._id));
    await new Promise((resolve) => setTimeout(resolve, 70));

    const room = io.sockets.adapter.rooms.get(`booking:${String(bookingForFarmer._id)}`);
    expect(room?.has(socket.id)).toBe(true);
    socket.close();
  });

  test("room subscription: farmer cannot subscribe to another user's booking room", async () => {
    const farmerToken = jwt.sign({ id: String(farmer._id) }, process.env.JWT_SECRET, { expiresIn: "1h" });
    const socket = await connectWithToken(farmerToken);
    socket.emit("subscribe_booking", String(bookingOtherUser._id));
    await new Promise((resolve) => setTimeout(resolve, 70));

    const room = io.sockets.adapter.rooms.get(`booking:${String(bookingOtherUser._id)}`);
    expect(room?.has(socket.id) || false).toBe(false);
    socket.close();
  });

  test("room subscription: operator can subscribe to assigned booking room", async () => {
    const operatorToken = jwt.sign({ id: String(operator._id) }, process.env.JWT_SECRET, { expiresIn: "1h" });
    const socket = await connectWithToken(operatorToken);
    socket.emit("subscribe_booking", String(bookingForOperator._id));
    await new Promise((resolve) => setTimeout(resolve, 70));

    const room = io.sockets.adapter.rooms.get(`booking:${String(bookingForOperator._id)}`);
    expect(room?.has(socket.id)).toBe(true);
    socket.close();
  });

  test("legacy subscribe_user: matching id works and logs deprecation warning", async () => {
    const warnSpy = jest.spyOn(logger, "warn").mockImplementation(() => {});
    const farmerToken = jwt.sign({ id: String(farmer._id) }, process.env.JWT_SECRET, { expiresIn: "1h" });
    const socket = await connectWithToken(farmerToken);
    socket.emit("subscribe_user", String(farmer._id));
    await new Promise((resolve) => setTimeout(resolve, 80));

    const room = io.sockets.adapter.rooms.get(`user:${String(farmer._id)}`);
    expect(room?.has(socket.id)).toBe(true);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "subscribe_user",
        socketId: socket.id,
        userId: String(farmer._id),
      }),
      expect.stringContaining("DEPRECATED: subscribe_user event received")
    );
    socket.close();
  });

  test("legacy subscribe_user: mismatched id is blocked", async () => {
    const farmerToken = jwt.sign({ id: String(farmer._id) }, process.env.JWT_SECRET, { expiresIn: "1h" });
    const socket = await connectWithToken(farmerToken);
    socket.emit("subscribe_user", String(otherFarmer._id));
    await new Promise((resolve) => setTimeout(resolve, 70));

    const room = io.sockets.adapter.rooms.get(`user:${String(otherFarmer._id)}`);
    expect(room?.has(socket.id) || false).toBe(false);
    socket.close();
  });
});
