const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const { Server } = require("socket.io");

const User = require("../models/user.model");
const Booking = require("../models/booking.model");
const Notification = require("../models/notification.model");
const { logger } = require("../utils/logger");

function createSocketAuthMiddleware() {
  return async (socket, next) => {
    try {
      const auth = socket.handshake.auth || {};
      const header = socket.handshake.headers?.authorization;
      const token =
        (typeof auth.token === "string" && auth.token) ||
        (typeof header === "string" && header.startsWith("Bearer ") ? header.slice(7).trim() : null);

      if (!token) {
        return next(new Error("Authentication required"));
      }

      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      if (decoded.scope === "admin" || decoded.tokenType === "admin") {
        return next(new Error("Invalid token"));
      }
      if (!decoded.id) {
        return next(new Error("Invalid token"));
      }

      const uid = String(decoded.id);
      if (!mongoose.Types.ObjectId.isValid(uid)) {
        return next(new Error("Invalid token"));
      }

      const user = await User.findById(uid).select("isBlocked").lean();
      if (!user || user.isBlocked === true) {
        return next(new Error("Authentication failed"));
      }

      socket.data.userId = uid;
      return next();
    } catch (err) {
      if (err.name === "JsonWebTokenError" || err.name === "TokenExpiredError") {
        return next(new Error("Authentication failed"));
      }
      return next(err);
    }
  };
}

function registerSocketConnectionHandlers(io) {
  io.on("connection", (socket) => {
    const userId = socket.data.userId;
    socket.join(`user:${userId}`);
    logger.info(`Socket connected: ${socket.id}`, { userId: String(userId) });

    const emitUnreadNotifications = async () => {
      try {
        const unread = await Notification.find({ userId, isRead: false })
          .sort({ createdAt: -1 })
          .limit(50)
          .lean();
        socket.emit("notifications:unread", {
          count: unread.length,
          notifications: unread,
        });
      } catch (error) {
        logger.warn("Failed to load unread notifications on socket connect", {
          userId: String(userId),
          message: error?.message || String(error),
        });
      }
    };

    void emitUnreadNotifications();

    socket.on("subscribe_booking", async (bookingId) => {
      try {
        if (typeof bookingId !== "string" || !mongoose.Types.ObjectId.isValid(bookingId)) return;
        const booking = await Booking.findById(bookingId).select("farmer operator").lean();
        if (!booking) return;
        if (String(booking.farmer) !== String(userId) && String(booking.operator) !== String(userId)) return;
        socket.join(`booking:${String(bookingId)}`);
      } catch {
        // swallow to avoid crashing socket loop
      }
    });

    // TODO Sprint 2: Remove this handler once all clients migrate to subscribe_booking.
    socket.on("subscribe_user", (requestedUserId) => {
      logger.warn(
        { event: "subscribe_user", socketId: socket.id, userId },
        "DEPRECATED: subscribe_user event received. Clients should migrate to subscribe_booking. Scheduled for removal in v3.0."
      );
      if (
        typeof requestedUserId === "string" &&
        mongoose.Types.ObjectId.isValid(requestedUserId) &&
        String(requestedUserId) === String(userId)
      ) {
        socket.join(`user:${userId}`);
        void emitUnreadNotifications();
      }
    });

    socket.on("notifications:fetch-unread", () => {
      void emitUnreadNotifications();
    });

    socket.on("disconnect", () => {
      logger.info(`Socket disconnected: ${socket.id}`, { userId: String(userId) });
    });
  });
}

function attachSocketGateway(httpServer, { corsOrigins, app } = {}) {
  const io = new Server(httpServer, {
    cors: {
      origin: corsOrigins,
      credentials: true,
    },
  });
  io.use(createSocketAuthMiddleware());
  registerSocketConnectionHandlers(io);
  if (app && typeof app.set === "function") app.set("io", io);
  return io;
}

module.exports = {
  createSocketAuthMiddleware,
  registerSocketConnectionHandlers,
  attachSocketGateway,
};
