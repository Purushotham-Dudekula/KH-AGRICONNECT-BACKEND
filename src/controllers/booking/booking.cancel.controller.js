// Handles cancellation operations for the booking lifecycle.

const {
  mongoose,
  Booking,
  User,
  Tractor,
  Payment,
  Pricing,
  SeasonalPricing,
  Commission,
  Offer,
  getActiveCommissionCached,
  getPricingByServiceTypeCached,
  notifyUser,
  notifyAdvanceReceived,
  verifyPayment,
  fetchPaymentAmountRupees,
  isPaymentIdReused,
  logPaymentSuccess,
  applyBookingSettlementAfterFullPayment,
  fetchRazorpayPaymentStatus,
  invokeFinalizeRazorpayPaymentCaptured,
  resolveRefundSnapshot,
  AppError,
  userFacing,
  cleanUserResponse,
  canOperatorServeBookings,
  getDistanceAndETA,
  sendSuccess,
  logger,
  uploadFile,
  resolveDocumentInput,
  logAuditAction,
  acquireLock,
  releaseLock,
  createBookingFlow,
  isPaymentsEnabled,
  OPERATOR_RESPOND_BUSY_STATUSES,
  GST_RATE,
  ADVANCE_RATE,
  PAYMENT_PENDING_TTL_MS,
  FARMER_DUPLICATE_BOOKING_STATUSES,
  OPERATOR_PUBLIC_SELECT,
  FARMER_PUBLIC_SELECT,
  ACTION_BLOCKED_STATUSES,
  PAYMENT_TERMINAL_STATUSES,
  PAID_LIKE_PAYMENT_STATUSES,
  isPaidLikePaymentStatus,
  STATUS_MESSAGE_MAP,
  isProduction,
  buildPaymentLogContext,
  schedulePaymentRecoveryCheck,
  assertBookingTransition,
  logStatusTransition,
  round2,
  haversineKm,
  assertNotActionBlocked,
  assertPaymentNotTerminal,
  assertStatus,
  assertPaymentStatus,
  withStatusMessage,
  isFarmerActiveBookingDuplicateKey,
  isMachineSlotBookingDuplicateKey,
  parsePagination,
} = require("./_shared");

async function cancelBooking(req, res, next) {
  try {
    if (!["farmer", "operator"].includes(req.user.role)) {
      res.status(403);
      throw new Error("Only farmers or operators can cancel a booking.");
    }

    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      res.status(400);
      throw new Error("Valid booking id is required.");
    }

    const reasonRaw = req.body?.reason;
    const reason = reasonRaw != null && typeof reasonRaw === "string" ? reasonRaw.trim() : "";

    const booking = await Booking.findById(id);
    if (!booking) {
      res.status(404);
      throw new Error("Booking not found.");
    }

    const isFarmer = booking.farmer.equals(req.user._id);
    const isOperator = booking.operator.equals(req.user._id);
    if (!isFarmer && !isOperator) {
      res.status(403);
      throw new Error("You can only cancel bookings you are part of.");
    }

    // Strict cancellation rules.
    if (["completed", "closed"].includes(booking.status)) {
      throw new AppError("Cannot cancel: completed/closed bookings cannot be cancelled.", 400, {
        code: "CANCEL_NOT_ALLOWED",
        userTip: "If you need changes, contact support with your booking id.",
        retryable: false,
      });
    }
    if (["cancelled", "rejected"].includes(booking.status)) {
      throw new AppError(`Cannot cancel: booking is already '${booking.status}'.`, 409, {
        code: "CANCEL_NOT_ALLOWED",
        userTip: "This booking is already in a terminal state.",
        retryable: false,
      });
    }

    const cancelledBy = isFarmer ? "farmer" : "operator";
    let refundStatus = "none";
    let penaltyApplied = false;
    let cancellationReason = reason;

    if (isFarmer) {
      // Farmer cancellation rules
      if (booking.status === "pending") {
        penaltyApplied = false;
        refundStatus = "none";
        cancellationReason = cancellationReason || "Cancelled by farmer (no penalty).";
      } else if (booking.status === "accepted") {
        penaltyApplied = true;
        refundStatus = "none";
        cancellationReason = cancellationReason || "Cancelled by farmer (penalty may apply).";
      } else if (booking.paymentStatus === "advance_paid") {
        // No refund for advance_paid cancellation per policy.
        penaltyApplied = false;
        refundStatus = "none";
        cancellationReason = cancellationReason || "Advance paid; no refund per policy.";
      } else {
        penaltyApplied = false;
        refundStatus = "none";
        cancellationReason = cancellationReason || "Cancelled by farmer.";
      }
    } else {
      // Operator cancellation rules: refund advance (if already paid).
      penaltyApplied = false;
      if (booking.paymentStatus === "advance_paid") {
        refundStatus = "pending";
        cancellationReason = cancellationReason || "Cancelled by operator; advance refund initiated.";
      } else {
        refundStatus = "none";
        cancellationReason = cancellationReason || "Cancelled by operator.";
      }
    }

    const { refundAmount, penalty } = resolveRefundSnapshot(booking, { actorIsFarmer: isFarmer });
    booking.refundAmount = refundAmount;
    booking.cancellationCharge = penalty;
    booking.cancelledAt = new Date();

    booking.status = "cancelled";
    booking.cancelledBy = cancelledBy;
    booking.cancellationReason = cancellationReason;
    booking.refundStatus = refundStatus;
    booking.penaltyApplied = penaltyApplied;

    await booking.save();

    logger.info(`[EVENT] Booking cancelled: ${booking._id.toString()}`);

    await notifyUser({
      req,
      app: null,
      userId: booking.farmer,
      type: "alert",
      title: "Booking cancelled",
      message: `Booking was cancelled by ${cancelledBy}.`,
      bookingId: booking._id,
    });
    await notifyUser({
      req,
      app: null,
      userId: booking.operator,
      type: "alert",
      title: "Booking cancelled",
      message: `Booking was cancelled by ${cancelledBy}.`,
      bookingId: booking._id,
    });

    return sendSuccess(res, 200, "Booking cancelled.", {
      booking: withStatusMessage(booking),
    });
  } catch (error) {
    return next(error);
  }
}

async function getBookingRefundPreview(req, res, next) {
  try {
    if (!["farmer", "operator"].includes(req.user.role)) {
      res.status(403);
      throw new Error("Only farmers or operators can view refund preview.");
    }

    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      res.status(400);
      throw new Error("Valid booking id is required.");
    }

    const booking = await Booking.findById(id).lean();
    if (!booking) {
      res.status(404);
      throw new Error("Booking not found.");
    }

    const isFarmer = String(booking.farmer) === String(req.user._id);
    const isOperator = String(booking.operator) === String(req.user._id);
    if (!isFarmer && !isOperator) {
      res.status(401);
      throw new Error("You can only preview refunds for your own bookings.");
    }

    const { refundAmount, penalty } = resolveRefundSnapshot(booking, { actorIsFarmer: isFarmer });

    return sendSuccess(res, 200, "Refund preview.", {
      refundAmount,
      penalty,
    });
  } catch (error) {
    return next(error);
  }
}


module.exports = {
  cancelBooking,
  getBookingRefundPreview,
};
