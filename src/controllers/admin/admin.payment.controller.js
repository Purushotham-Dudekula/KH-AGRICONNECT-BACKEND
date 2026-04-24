const mongoose = require("mongoose");
const User = require("../../models/user.model");
const Booking = require("../../models/booking.model");
const Payment = require("../../models/payment.model");
const Pricing = require("../../models/pricing.model");
const Commission = require("../../models/commission.model");
const SeasonalPricing = require("../../models/seasonalPricing.model");
const { sendSuccess } = require("../../utils/apiResponse");
const { logger } = require("../../utils/logger");
const { notifyUser } = require("../../services/notification.service");
const { refundUpiPayment } = require("../../services/payment.service");
const { logRefundSuccess } = require("../../services/ledger.service");
const { resolveRefundSnapshot } = require("../../utils/refundCalculation");
const { logAdminActivity } = require("../../services/adminActivityLog.service");
const { logAuditAction } = require("../../services/auditLog.service");
const { logAdminAction } = require("../../services/adminAuditLog.service");

function parsePagination(query = {}) {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limitRaw = parseInt(query.limit, 10);
  const limit = Math.min(Math.max(1, Number.isFinite(limitRaw) ? limitRaw : 10), 100);
  const skip = (page - 1) * limit;
  return { page, limit, skip };
}

async function upsertPricing(req, res, next) {
  try {
    const { serviceType, pricePerAcre, pricePerHour } = req.body || {};

    if (!serviceType || typeof serviceType !== "string" || !serviceType.trim()) {
      res.status(400);
      throw new Error("serviceType is required.");
    }
    const normalizedServiceType = serviceType.trim().toLowerCase();

    const pAcre = pricePerAcre === undefined || pricePerAcre === null ? null : Number(pricePerAcre);
    const pHour = pricePerHour === undefined || pricePerHour === null ? null : Number(pricePerHour);

    if (pAcre === null && pHour === null) {
      res.status(400);
      throw new Error("Provide pricePerAcre and/or pricePerHour.");
    }
    if (pAcre !== null && (!Number.isFinite(pAcre) || pAcre < 0)) {
      res.status(400);
      throw new Error("pricePerAcre must be a non-negative number.");
    }
    if (pHour !== null && (!Number.isFinite(pHour) || pHour < 0)) {
      res.status(400);
      throw new Error("pricePerHour must be a non-negative number.");
    }

    const existing = await Pricing.findOne({ serviceType: normalizedServiceType }).lean();

    const pricePerAcreFinal = pAcre !== null ? pAcre : Number(existing?.pricePerAcre || 0);
    const pricePerHourFinal = pHour !== null ? pHour : Number(existing?.pricePerHour || 0);

    const pricing = await Pricing.findOneAndUpdate(
      { serviceType: normalizedServiceType },
      {
        $set: {
          pricePerAcre: pricePerAcreFinal,
          pricePerHour: pricePerHourFinal,
        },
      },
      { new: true, upsert: true, runValidators: true }
    );

    await logAdminAction(req.admin?._id, "UPSERT_PRICING", pricing._id, {
      serviceType: normalizedServiceType,
      pricePerAcre: pricing.pricePerAcre,
      pricePerHour: pricing.pricePerHour,
    });

    return sendSuccess(res, 200, "Pricing updated.", { pricing });
  } catch (error) {
    return next(error);
  }
}

async function listPricing(req, res, next) {
  try {
    const { page, limit, skip } = parsePagination(req.query);
    const total = await Pricing.countDocuments({});
    const pricing = await Pricing.find({}).sort({ updatedAt: -1 }).skip(skip).limit(limit).lean();
    const totalPages = Math.max(1, Math.ceil(total / limit));
    return sendSuccess(res, 200, "Pricing fetched.", { pricing, count: total, total, page, totalPages });
  } catch (error) {
    return next(error);
  }
}

async function upsertSeasonalPricing(req, res, next) {
  try {
    const { serviceType, startDate, endDate, multiplier } = req.body || {};

    if (!serviceType || typeof serviceType !== "string" || !serviceType.trim()) {
      res.status(400);
      throw new Error("serviceType is required.");
    }
    const start = new Date(startDate);
    const end = new Date(endDate);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      res.status(400);
      throw new Error("startDate and endDate must be valid dates.");
    }
    if (end.getTime() <= start.getTime()) {
      res.status(400);
      throw new Error("endDate must be after startDate.");
    }
    const m = Number(multiplier);
    if (!Number.isFinite(m) || m <= 0) {
      res.status(400);
      throw new Error("multiplier must be greater than 0.");
    }

    const normalizedServiceType = serviceType.trim().toLowerCase();
    const overlap = await SeasonalPricing.exists({
      serviceType: normalizedServiceType,
      startDate: { $lte: end },
      endDate: { $gte: start },
    });
    if (overlap) {
      res.status(409);
      throw new Error("Seasonal pricing already exists for this period");
    }

    const doc = await SeasonalPricing.create({
      serviceType: normalizedServiceType,
      startDate: start,
      endDate: end,
      multiplier: m,
    });

    await logAdminAction(req.admin?._id, "CREATE_SEASONAL_PRICING", doc._id, {
      serviceType: doc.serviceType,
      startDate: doc.startDate,
      endDate: doc.endDate,
      multiplier: doc.multiplier,
    });

    return sendSuccess(res, 201, "Seasonal pricing created.", { seasonalPricing: doc });
  } catch (error) {
    return next(error);
  }
}

async function listSeasonalPricing(req, res, next) {
  try {
    const { page, limit, skip } = parsePagination(req.query);
    const total = await SeasonalPricing.countDocuments({});
    const list = await SeasonalPricing.find({})
      .sort({ startDate: -1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();
    const totalPages = Math.max(1, Math.ceil(total / limit));
    return sendSuccess(res, 200, "Seasonal pricing fetched.", {
      seasonalPricing: list,
      count: total,
      total,
      page,
      totalPages,
    });
  } catch (error) {
    return next(error);
  }
}

async function deleteSeasonalPricing(req, res, next) {
  try {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      res.status(400);
      throw new Error("Valid seasonal pricing id is required.");
    }
    const deleted = await SeasonalPricing.findByIdAndDelete(id).lean();
    if (!deleted) {
      res.status(404);
      throw new Error("Seasonal pricing not found.");
    }
    await logAdminAction(req.admin?._id, "DELETE_SEASONAL_PRICING", deleted._id, {
      serviceType: deleted.serviceType,
    });
    return sendSuccess(res, 200, "Seasonal pricing deleted.", { seasonalPricing: deleted });
  } catch (error) {
    return next(error);
  }
}

async function upsertCommission(req, res, next) {
  try {
    const { percentage, active } = req.body || {};

    if (percentage === undefined || percentage === null || percentage === "") {
      res.status(400);
      throw new Error("percentage is required.");
    }

    const pct = Number(percentage);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      res.status(400);
      throw new Error("percentage must be between 0 and 100.");
    }

    const isActive = active === undefined ? true : Boolean(active);

    const session = await mongoose.startSession();
    let commission;
    try {
      await session.withTransaction(async () => {
        if (isActive) {
          await Commission.updateMany({ active: true }, { $set: { active: false } }).session(session);
        }
        const [created] = await Commission.create([{ percentage: pct, active: isActive }], { session });
        commission = created;
      });
    } catch (e) {
      if (isActive && e && (e.code === 11000 || e.code === 11001)) {
        const activeCommission = await Commission.findOne({ active: true }).sort({ updatedAt: -1 });
        if (activeCommission) {
          commission = activeCommission;
        } else {
          throw e;
        }
      } else {
        throw e;
      }
    } finally {
      await session.endSession();
    }

    logger.info(`[EVENT] Commission updated: ${pct}% active=${isActive}`);
    await logAdminAction(req.admin?._id, "UPSERT_COMMISSION", commission._id, {
      percentage: pct,
      active: isActive,
    });
    return sendSuccess(res, 200, "Commission updated.", { commission });
  } catch (error) {
    return next(error);
  }
}

async function getCommission(_req, res, next) {
  try {
    const activeCommission = await Commission.findOne({ active: true })
      .sort({ updatedAt: -1 })
      .lean();

    return sendSuccess(res, 200, "Commission fetched.", { activeCommission });
  } catch (error) {
    return next(error);
  }
}

async function getAdminDashboard(req, res, next) {
  try {
    const COMPLETED_STATUSES = ["completed", "payment_pending", "closed"];
    const CANCELLED_STATUSES = ["cancelled", "rejected"];
    const ACTIVE_STATUSES = ["accepted", "en_route", "in_progress"];

    const [totalUsers, totalFarmers, totalOperators, totalBookings, bookingAgg, totalRevenueFromPaymentsAgg] =
      await Promise.all([
        User.countDocuments({}),
        User.countDocuments({ role: "farmer" }),
        User.countDocuments({ role: "operator" }),
        Booking.countDocuments({}),
        Booking.aggregate([
          {
            $match: {
              status: { $in: [...ACTIVE_STATUSES, ...COMPLETED_STATUSES, ...CANCELLED_STATUSES] },
            },
          },
          {
            $group: {
              _id: null,
              activeBookings: {
                $sum: { $cond: [{ $in: ["$status", ACTIVE_STATUSES] }, 1, 0] },
              },
              completedBookings: {
                $sum: { $cond: [{ $in: ["$status", COMPLETED_STATUSES] }, 1, 0] },
              },
              cancelledBookings: {
                $sum: { $cond: [{ $in: ["$status", CANCELLED_STATUSES] }, 1, 0] },
              },
              totalRevenue: {
                $sum: {
                  $cond: [{ $in: ["$status", COMPLETED_STATUSES] }, "$platformFee", 0],
                },
              },
            },
          },
        ]),
        Payment.aggregate([{ $match: { status: "SUCCESS" } }, { $group: { _id: null, sum: { $sum: "$amount" } } }]),
      ]);

    const summary = bookingAgg?.[0] || {};
    const activeBookings = summary.activeBookings || 0;
    const completedBookings = summary.completedBookings || 0;
    const cancelledBookings = summary.cancelledBookings || 0;
    const totalRevenue = summary.totalRevenue || 0;
    const totalRevenueFromPayments = totalRevenueFromPaymentsAgg?.[0]?.sum || 0;

    logger.info(
      `[EVENT] Admin dashboard fetched by admin=${req.admin?._id ? req.admin._id.toString() : "unknown"}`
    );
    return sendSuccess(res, 200, "Admin dashboard fetched.", {
      totalUsers,
      totalFarmers,
      totalOperators,
      totalBookings,
      activeBookings,
      completedBookings,
      cancelledBookings,
      totalRevenue,
      totalRevenueFromPayments,
    });
  } catch (error) {
    return next(error);
  }
}

async function getAdminRevenueAnalytics(req, res, next) {
  try {
    const COMPLETED_STATUSES = ["completed", "payment_pending", "closed"];

    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const last7Start = new Date(todayStart);
    last7Start.setDate(todayStart.getDate() - 6);
    const last30Start = new Date(todayStart);
    last30Start.setDate(todayStart.getDate() - 29);

    const agg = await Booking.aggregate([
      { $match: { status: { $in: COMPLETED_STATUSES } } },
      {
        $group: {
          _id: null,
          totalRevenue: { $sum: "$platformFee" },
          todayRevenue: {
            $sum: {
              $cond: [{ $and: [{ $gte: ["$endTime", todayStart] }, { $lte: ["$endTime", now] }] }, "$platformFee", 0],
            },
          },
          weeklyRevenue: {
            $sum: {
              $cond: [{ $and: [{ $gte: ["$endTime", last7Start] }, { $lte: ["$endTime", now] }] }, "$platformFee", 0],
            },
          },
          monthlyRevenue: {
            $sum: {
              $cond: [
                { $and: [{ $gte: ["$endTime", last30Start] }, { $lte: ["$endTime", now] }] },
                "$platformFee",
                0,
              ],
            },
          },
        },
      },
    ]);

    const row = agg?.[0] || {};
    return sendSuccess(res, 200, "Revenue analytics fetched.", {
      todayRevenue: row.todayRevenue || 0,
      weeklyRevenue: row.weeklyRevenue || 0,
      monthlyRevenue: row.monthlyRevenue || 0,
      totalRevenue: row.totalRevenue || 0,
    });
  } catch (error) {
    return next(error);
  }
}

async function broadcastNotification(req, res, next) {
  try {
    const { title, message, role, userIds } = req.body || {};
    if (!title || typeof title !== "string" || !title.trim()) {
      res.status(400);
      throw new Error("title is required.");
    }
    if (!message || typeof message !== "string" || !message.trim()) {
      res.status(400);
      throw new Error("message is required.");
    }

    const t = title.trim();
    const m = message.trim();
    let sent = 0;
    const query = {};
    if (typeof role === "string" && role.trim()) {
      query.role = role.trim().toLowerCase();
    }
    if (Array.isArray(userIds) && userIds.length > 0) {
      query._id = { $in: userIds };
    }

    const totalUsers = await User.countDocuments(query);
    const batchSize = 200;
    logger.info(`[EVENT] Broadcast started: totalUsers=${totalUsers}, batchSize=${batchSize}`);

    const cursor = User.find(query, "_id").cursor();
    let batch = [];
    for await (const u of cursor) {
      batch.push(u._id);
      if (batch.length >= batchSize) {
        const batchDocs = await User.find({ _id: { $in: batch } }).select("_id fcmToken").lean();
        const fcmById = new Map(batchDocs.map((u2) => [String(u2._id), u2.fcmToken != null ? String(u2.fcmToken) : ""]));
        await Promise.all(
          batch.map((userId) =>
            notifyUser({
              req,
              app: null,
              userId,
              message: m,
              type: "alert",
              title: t,
              fcmTokenPreloaded: fcmById.get(String(userId)) ?? "",
            })
          )
        );
        sent += batch.length;
        logger.info(`[EVENT] Broadcast batch processed: count=${batch.length}, progress=${sent}/${totalUsers}`);
        batch = [];
      }
    }

    if (batch.length > 0) {
      const batchDocs = await User.find({ _id: { $in: batch } }).select("_id fcmToken").lean();
      const fcmById = new Map(batchDocs.map((u2) => [String(u2._id), u2.fcmToken != null ? String(u2.fcmToken) : ""]));
      await Promise.all(
        batch.map((userId) =>
          notifyUser({
            req,
            app: null,
            userId,
            message: m,
            type: "alert",
            title: t,
            fcmTokenPreloaded: fcmById.get(String(userId)) ?? "",
          })
        )
      );
      sent += batch.length;
      logger.info(`[EVENT] Broadcast batch processed: count=${batch.length}, progress=${sent}/${totalUsers}`);
    }

    logger.info(`[EVENT] Broadcast completed: totalSent=${sent}, totalUsers=${totalUsers}`);
    return sendSuccess(res, 200, "Broadcast notification sent.", { sent });
  } catch (error) {
    return next(error);
  }
}

async function processRefund(req, res, next) {
  try {
    const { bookingId } = req.params;
    const { action, refundReason } = req.body || {};
    if (!bookingId || !mongoose.Types.ObjectId.isValid(bookingId)) {
      res.status(400);
      throw new Error("Valid bookingId is required.");
    }
    if (!["approve", "reject"].includes(action)) {
      res.status(400);
      throw new Error('action must be "approve" or "reject".');
    }

    let booking = await Booking.findById(bookingId);
    if (!booking) {
      res.status(404);
      throw new Error("Booking not found.");
    }

    if (booking.status === "cancelled") {
      const actorIsFarmer = booking.cancelledBy === "farmer";
      const policySnap = resolveRefundSnapshot(booking, { actorIsFarmer });
      const ra = Number(booking.refundAmount) || 0;
      const cc = Number(booking.cancellationCharge) || 0;
      if (Math.abs(ra - policySnap.refundAmount) > 0.02 || Math.abs(cc - policySnap.penalty) > 0.02) {
        logger.warn("[REFUND] Stored cancellation snapshot differs from policy resolver", {
          bookingId: booking._id.toString(),
          stored: { refundAmount: ra, cancellationCharge: cc },
          policy: policySnap,
          cancelledBy: booking.cancelledBy,
        });
      }
    }

    const reasonTrim = typeof refundReason === "string" ? refundReason.trim() : "";
    const rejectAlreadyProcessed = async () => {
      const fresh = await Booking.findById(bookingId).select("refundStatus").lean();
      const rs = fresh?.refundStatus ?? booking?.refundStatus ?? null;
      logger.info("[EVENT] Refund skipped (already processed)", {
        bookingId: String(bookingId),
        refundStatus: rs,
      });
      return res.status(409).json({
        success: false,
        message: "Refund already processed",
        bookingId: booking?._id || bookingId,
        refundStatus: rs,
      });
    };

    if (action === "reject") {
      logger.info("[EVENT] Refund reject attempt started", {
        event: "refund_attempt_start",
        action: "reject",
        bookingId: booking._id.toString(),
        priorRefundStatus: booking.refundStatus,
      });
      const claimed = await Booking.findOneAndUpdate(
        { _id: booking._id, refundStatus: "pending" },
        { $set: { refundStatus: "rejected", refundReason: reasonTrim } },
        { new: true }
      );
      if (!claimed) return await rejectAlreadyProcessed();
      booking = claimed;
      await Payment.updateMany(
        { bookingId: booking._id, status: "SUCCESS" },
        { $set: { refundStatus: "rejected", refundReason: reasonTrim } }
      );
      logger.info("[EVENT] Refund reject attempt finished", {
        event: "refund_attempt_finished",
        action: "reject",
        bookingId: booking._id.toString(),
        refundStatus: booking.refundStatus,
      });
      logger.info("[EVENT] Refund reject completed", {
        bookingId: booking._id.toString(),
        refundStatus: booking.refundStatus,
      });
      void logAuditAction(req.admin?._id, "REFUND_REJECTED");
    } else {
      const claimed = await Booking.findOneAndUpdate(
        { _id: booking._id, refundStatus: "pending" },
        { $set: { refundStatus: "approved", refundReason: reasonTrim } },
        { new: true }
      );
      if (!claimed) return await rejectAlreadyProcessed();
      booking = claimed;

      const payments = await Payment.find({ bookingId: booking._id, status: "SUCCESS" }).lean();
      logger.info("[EVENT] Refund approve attempt started", {
        event: "refund_attempt_start",
        action: "approve",
        bookingId: booking._id.toString(),
        priorRefundStatus: booking.refundStatus,
        successPaymentCount: payments.length,
      });

      let anyFailure = false;
      let attemptedCount = 0;
      let razorpayOkCount = 0;
      let razorpayFailCount = 0;
      let manualOkCount = 0;
      let skippedProcessedCount = 0;

      for (const p of payments) {
        try {
          if (p.refundStatus === "processed") {
            skippedProcessedCount += 1;
            logger.info("[REFUND] Payment skipped (already processed)", {
              bookingId: booking._id.toString(),
              paymentDocId: p._id.toString(),
            });
            continue;
          }
          if (p.status === "REFUNDED") {
            skippedProcessedCount += 1;
            logger.info("[REFUND] Payment skipped (already refunded)", {
              bookingId: booking._id.toString(),
              paymentDocId: p._id.toString(),
            });
            continue;
          }
          const isUpi = p.paymentMethod === "upi";
          const hasRefundId = Boolean(p.refundId && String(p.refundId).trim());
          const legacyManualApproved = p.refundStatus === "approved" && p.refundedAt && !hasRefundId;

          if (isUpi && p.paymentId && !legacyManualApproved) {
            attemptedCount += 1;
            const result = await refundUpiPayment(p.paymentId, p.amount);
            if (result.ok) {
              razorpayOkCount += 1;
              const rid = result.refund?.id != null ? String(result.refund.id) : "";
              await Payment.updateOne(
                { _id: p._id },
                { $set: { status: "REFUNDED", refundStatus: "processed", refundReason: reasonTrim, refundedAt: new Date(), refundId: rid } }
              );
              await logRefundSuccess({
                userId: p.userId,
                bookingId: booking._id,
                amount: p.amount,
                ledgerKey: `refund:${p._id}`,
              });
              logger.info("[REFUND] Razorpay refund succeeded", {
                bookingId: booking._id.toString(),
                paymentDocId: p._id.toString(),
                razorpayPaymentId: p.paymentId,
                refundId: rid,
                amount: p.amount,
              });
            } else {
              razorpayFailCount += 1;
              logger.error("[REFUND] Razorpay refund failed", {
                bookingId: booking._id.toString(),
                paymentDocId: p._id.toString(),
                razorpayPaymentId: p.paymentId,
                error: result.error?.message || String(result.error),
              });
              await Payment.updateOne(
                { _id: p._id },
                { $set: { refundStatus: "pending", refundReason: reasonTrim } }
              );
              anyFailure = true;
            }
            continue;
          }
          if (isUpi && (!p.paymentId || legacyManualApproved)) {
            if (!p.paymentId) {
              attemptedCount += 1;
              logger.warn("[REFUND] UPI refund cannot proceed (no Razorpay payment id)", {
                bookingId: booking._id.toString(),
                paymentDocId: p._id.toString(),
              });
              await Payment.updateOne(
                { _id: p._id },
                { $set: { refundStatus: "pending", refundReason: reasonTrim } }
              );
              anyFailure = true;
            }
            continue;
          }
          attemptedCount += 1;
          await Payment.updateOne(
            { _id: p._id },
            { $set: { status: "REFUNDED", refundStatus: "approved", refundReason: reasonTrim, refundedAt: new Date() } }
          );
          await logRefundSuccess({
            userId: p.userId,
            bookingId: booking._id,
            amount: p.amount,
            ledgerKey: `refund:${p._id}`,
          });
          manualOkCount += 1;
          logger.info("[REFUND] Manual / non-UPI refund bookkeeping recorded", {
            bookingId: booking._id.toString(),
            paymentDocId: p._id.toString(),
            paymentMethod: p.paymentMethod,
            amount: p.amount,
          });
        } catch (e) {
          logger.warn("[REFUND] Payment refund step threw", {
            bookingId: booking._id.toString(),
            paymentDocId: p._id?.toString?.(),
            error: e?.message,
          });
          anyFailure = true;
        }
      }

      booking.refundStatus = anyFailure ? "partial_failed" : "approved";
      booking.refundReason = reasonTrim;
      await booking.save();
      logger.info("[EVENT] Admin refund approve attempt finished", {
        event: "refund_attempt_finished",
        bookingId: booking._id.toString(),
        refundStatus: booking.refundStatus,
        attemptedCount,
        skippedProcessedCount,
        razorpayOkCount,
        razorpayFailCount,
        manualOkCount,
        anyFailure,
      });
      logger.info("[EVENT] Refund approve completed", {
        bookingId: booking._id.toString(),
        refundStatus: booking.refundStatus,
      });
      void logAuditAction(req.admin?._id, "REFUND_APPROVED");

      try {
        let title;
        let message;
        if (booking.refundStatus === "partial_failed") {
          title = "Refund partially failed";
          message = "Some refund steps could not be completed. Please check with support if money is still due.";
        } else {
          title = "Refund approved";
          message = "Your refund has been approved. We will update you once it is processed.";
        }
        await Promise.all([
          notifyUser({ req, app: null, userId: booking.farmer, message, type: "alert", title, bookingId: booking._id }),
          notifyUser({ req, app: null, userId: booking.operator, message, type: "alert", title, bookingId: booking._id }),
        ]);
      } catch (_notifyError) {
        // Notification delivery should not block admin refund decisions.
      }

      if (booking.refundStatus === "partial_failed") {
        return res.status(200).json({
          success: false,
          message: "Refund partially failed",
          bookingId: booking._id,
          refundStatus: booking.refundStatus,
        });
      }
      void logAdminActivity({
        adminId: req.admin?._id,
        action: "REFUND_APPROVED",
        targetId: booking._id,
        targetType: "booking",
        metadata: { refundStatus: booking.refundStatus },
      });
      return sendSuccess(res, 200, "Refund status updated.", {
        bookingId: booking._id,
        refundStatus: booking.refundStatus,
        refundReason: booking.refundReason,
      });
    }

    try {
      const title = "Refund rejected";
      const message = "Your refund has been rejected. If you believe this is an error, contact support.";
      await Promise.all([
        notifyUser({ req, app: null, userId: booking.farmer, message, type: "alert", title, bookingId: booking._id }),
        notifyUser({ req, app: null, userId: booking.operator, message, type: "alert", title, bookingId: booking._id }),
      ]);
    } catch (_notifyError) {
      // Notification delivery should not block admin refund decisions.
    }

    void logAdminActivity({
      adminId: req.admin?._id,
      action: "REFUND_REJECTED",
      targetId: booking._id,
      targetType: "booking",
      metadata: { refundStatus: booking.refundStatus },
    });
    return sendSuccess(res, 200, "Refund status updated.", {
      bookingId: booking._id,
      refundStatus: booking.refundStatus,
      refundReason: booking.refundReason,
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  upsertPricing,
  listPricing,
  upsertSeasonalPricing,
  listSeasonalPricing,
  deleteSeasonalPricing,
  upsertCommission,
  getCommission,
  getAdminDashboard,
  getAdminRevenueAnalytics,
  broadcastNotification,
  processRefund,
};
