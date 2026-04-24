// Handles lifecycle operations for the booking lifecycle.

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

async function respondToBooking(req, res, next) {
  try {
    if (req.user.role !== "operator") {
      res.status(403);
      throw new Error("Only operators can respond to bookings.");
    }

    const { id } = req.params;
    const { action } = req.body;

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      res.status(400);
      throw new Error("Valid booking id is required.");
    }

    if (action === undefined || action === null) {
      res.status(400);
      throw new Error("action is required.");
    }

    if (typeof action !== "string") {
      res.status(400);
      throw new Error('action must be a string: "accept" or "reject".');
    }

    const normalized = action.trim().toLowerCase();
    if (!normalized) {
      res.status(400);
      throw new Error('action must be "accept" or "reject".');
    }

    if (!["accept", "reject"].includes(normalized)) {
      res.status(400);
      throw new Error('action must be "accept" or "reject".');
    }

    const booking = await Booking.findById(id);

    if (!booking) {
      res.status(404);
      throw new Error("Booking not found.");
    }

    if (!booking.operator.equals(req.user._id)) {
      res.status(403);
      throw new Error("You can only respond to bookings assigned to you.");
    }

    assertNotActionBlocked(booking);
    if (booking.status !== "pending") {
      throw new AppError(
        `Cannot accept/reject unless booking status is pending (current: ${booking.status}).`,
        400,
        {
          code: "INVALID_BOOKING_TRANSITION",
          userTip: "This booking is already in progress. Try the correct next step.",
          retryable: false,
        }
      );
    }

    const throwIfNoAtomicMatch = async () => {
      const fresh = await Booking.findById(id);
      if (!fresh) {
        res.status(404);
        throw new Error("Booking not found.");
      }
      if (!fresh.operator.equals(req.user._id)) {
        res.status(403);
        throw new Error("You can only respond to bookings assigned to you.");
      }
      assertNotActionBlocked(fresh);
      if (fresh.status === "pending") {
        throw new AppError(userFacing.BOOKING_FAILED.message, 400, {
          code: userFacing.BOOKING_FAILED.code,
          userTip: userFacing.BOOKING_FAILED.userTip,
          retryable: userFacing.BOOKING_FAILED.retryable,
        });
      }
      throw new AppError(
        `Cannot accept/reject unless booking status is pending (current: ${fresh.status}).`,
        400,
        {
          code: "INVALID_BOOKING_TRANSITION",
          userTip: "This booking is already in progress. Try the correct next step.",
          retryable: false,
        }
      );
    };

    let bookingAfter;

    if (normalized === "accept") {
      const eligible = await canOperatorServeBookings(req.user._id);
      if (!eligible) {
        throw new AppError(
          "You must be verified and have at least one approved, available tractor before accepting bookings.",
          403,
          {
            code: "OPERATOR_NOT_ELIGIBLE",
            userTip: "Complete KYC and tractor verification, then try again.",
            retryable: false,
          }
        );
      }

      const otherBusy = {
        operator: req.user._id,
        _id: { $ne: booking._id },
        status: { $in: OPERATOR_RESPOND_BUSY_STATUSES },
      };

      const operatorBusy = await Booking.exists(otherBusy);
      if (operatorBusy) {
        throw new AppError(userFacing.OPERATOR_BUSY.message, 409, {
          code: userFacing.OPERATOR_BUSY.code,
          userTip: userFacing.OPERATOR_BUSY.userTip,
          retryable: userFacing.OPERATOR_BUSY.retryable,
        });
      }

      const slotTaken = await Booking.exists({
        operator: req.user._id,
        _id: { $ne: booking._id },
        date: booking.date,
        time: booking.time,
        status: { $in: OPERATOR_RESPOND_BUSY_STATUSES },
      });
      if (slotTaken) {
        throw new AppError(userFacing.SLOT_TAKEN.message, 409, {
          code: userFacing.SLOT_TAKEN.code,
          userTip: userFacing.SLOT_TAKEN.userTip,
          retryable: userFacing.SLOT_TAKEN.retryable,
        });
      }

      const now = new Date();
      const acceptSet = {
        status: "accepted",
        respondedAt: now,
        acceptedAt: now,
      };
      if (booking.paymentStatus === "no_payment") {
        acceptSet.paymentStatus = "advance_due";
      }

      assertBookingTransition("pending", "accepted", "accept booking");
      logStatusTransition({
        event: "[BOOKING_TRANSITION] operator accept",
        bookingId: booking._id,
        userId: req.user?._id,
        before: { status: booking.status },
        after: { status: "accepted" },
      });

      const session = await mongoose.startSession();
      try {
        await session.withTransaction(async () => {
          // Atomic global operator guard (as requested): prevent accepting when operator has an active booking.
          const existingActive = await Booking.findOne({
            operator: req.user._id,
            _id: { $ne: booking._id },
            status: { $in: ["accepted", "in_progress"] },
          })
            .session(session)
            .lean();
          if (existingActive) {
            const err = new Error("Operator already has active booking");
            err.code = "OPERATOR_ALREADY_ACTIVE";
            throw err;
          }

          bookingAfter = await Booking.findOneAndUpdate(
            {
              _id: booking._id,
              operator: req.user._id,
              status: "pending",
            },
            { $set: acceptSet },
            { returnDocument: "after", session }
          );

          if (!bookingAfter) {
            const err = new Error("Booking already accepted");
            err.code = "BOOKING_ALREADY_ACCEPTED";
            throw err;
          }
        });
      } catch (txErr) {
        if (txErr?.code === "OPERATOR_ALREADY_ACTIVE") {
          res.status(409);
          throw new Error("Operator already has active booking");
        }
        if (txErr?.code === "BOOKING_ALREADY_ACCEPTED") {
          res.status(409);
          throw new Error("Booking already accepted");
        }
        throw txErr;
      } finally {
        await session.endSession();
      }

      logger.info("[EVENT] Booking accepted", {
        type: "BOOKING",
        action: "booking.accept",
        status: "ACCEPTED",
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        userId: req.user?._id ? String(req.user._id) : null,
        bookingId: bookingAfter?._id ? String(bookingAfter._id) : null,
        paymentId: null,
      });

      await notifyUser({
        req,
        app: null,
        userId: bookingAfter.farmer,
        message: "Your booking was accepted by the operator.",
        type: "booking",
        title: "Booking accepted",
        bookingId: bookingAfter._id,
      });
    } else {
      const now = new Date();
      assertBookingTransition("pending", "rejected", "reject booking");
      bookingAfter = await Booking.findOneAndUpdate(
        {
          _id: booking._id,
          operator: req.user._id,
          status: "pending",
        },
        { $set: { status: "rejected", respondedAt: now } },
        { returnDocument: "after" }
      );

      if (!bookingAfter) {
        await throwIfNoAtomicMatch();
      }
      await notifyUser({
        req,
        app: null,
        userId: bookingAfter.farmer,
        message: "Your booking was rejected by the operator.",
        type: "booking",
        title: "Booking rejected",
        bookingId: bookingAfter._id,
      });
    }

    return sendSuccess(
      res,
      200,
      normalized === "accept" ? "Booking accepted successfully." : "Booking rejected successfully.",
      { booking: withStatusMessage(bookingAfter) }
    );
  } catch (error) {
    return next(error);
  }
}


async function startJob(req, res, next) {
  try {
    if (req.user.role !== "operator") {
      res.status(403);
      throw new Error("Only operators can start a job.");
    }

    const { id } = req.params;

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      res.status(400);
      throw new Error("Valid booking id is required.");
    }

    const phaseRaw = req.body?.phase;
    const phase =
      typeof phaseRaw === "string" ? phaseRaw.trim().toLowerCase() : "start";

    const booking = await Booking.findById(id);

    if (!booking) {
      res.status(404);
      throw new Error("Booking not found.");
    }

    if (!booking.operator.equals(req.user._id)) {
      res.status(403);
      throw new Error("You can only start jobs for your own bookings.");
    }

    assertNotActionBlocked(booking);
    assertStatus(booking, ["confirmed", "en_route"], "start job");
    assertPaymentStatus(booking, ["advance_paid"], "start job");

    if (phase === "en_route") {
      throw new AppError(
        "en_route is not allowed in the production booking lifecycle. Use phase 'start' to move to in_progress.",
        400,
        { code: "INVALID_BOOKING_TRANSITION", retryable: false }
      );
    }

    booking.status = "in_progress";
    booking.startTime = new Date();
    // Initialize job progress for the new lifecycle fields.
    booking.progress = 0;
    booking.progressImages = [];

    await notifyUser({
      req,
      app: null,
      userId: booking.farmer,
      message: "The operator has started the job.",
      type: "job",
      title: "Job started",
      bookingId: booking._id,
    });

    await booking.save();
    logger.info(`[EVENT] Job started: ${booking._id.toString()}`);

    return sendSuccess(res, 200, "Job started successfully.", {
      booking: withStatusMessage(booking),
    });
  } catch (error) {
    return next(error);
  }
}


async function completeJob(req, res, next) {
  let session = null;
  try {
    if (req.user.role !== "operator") {
      res.status(403);
      throw new Error("Only operators can complete a job.");
    }

    const { id } = req.params;

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      res.status(400);
      throw new Error("Valid booking id is required.");
    }

    const finalAmountInput =
      req.body?.finalAmount !== undefined && req.body?.finalAmount !== null && req.body?.finalAmount !== ""
        ? Number(req.body.finalAmount)
        : null;
    if (finalAmountInput !== null && (!Number.isFinite(finalAmountInput) || finalAmountInput <= 0)) {
      res.status(400);
      throw new Error("finalAmount must be a positive number.");
    }

    const priceDifferenceReason =
      typeof req.body?.priceDifferenceReason === "string" ? req.body.priceDifferenceReason.trim() : "";

    let completedBooking = null;
    session = await mongoose.startSession();
    await session.withTransaction(async () => {
      const booking = await Booking.findById(id).session(session);

      if (!booking) {
        throw new AppError("Booking not found.", 404, { code: "BOOKING_NOT_FOUND", retryable: false });
      }

      if (!booking.operator.equals(req.user._id)) {
        throw new AppError("You can only complete jobs for your own bookings.", 403, {
          code: "BOOKING_FORBIDDEN",
          retryable: false,
        });
      }

      assertNotActionBlocked(booking);
      if (["completed", "payment_pending", "closed"].includes(String(booking.status || ""))) {
        throw new AppError("Job is already completed.", 409, {
          code: "BOOKING_ALREADY_COMPLETED",
          retryable: false,
        });
      }
      if (!booking.startTime) {
        throw new AppError("Job cannot be completed — it has not been started yet.", 400, {
          code: "BOOKING_NOT_STARTED",
          retryable: false,
        });
      }
      assertStatus(booking, ["in_progress"], "complete job");
      assertPaymentStatus(booking, ["advance_paid"], "complete job");

      const update = {
        status: "completed",
        paymentStatus: "balance_due",
        progress: 100,
        endTime: new Date(),
      };
      if (finalAmountInput !== null) {
        update.finalAmount = finalAmountInput;
        update.priceDifferenceReason = priceDifferenceReason;
        update.remainingAmount = round2(Math.max(0, finalAmountInput - (booking.advanceAmount || 0)));
      }

      // Atomic transition guard: prevents concurrent duplicate completion writes.
      completedBooking = await Booking.findOneAndUpdate(
        {
          _id: id,
          operator: req.user._id,
          status: "in_progress",
          paymentStatus: "advance_paid",
          startTime: { $ne: null },
        },
        { $set: update },
        { returnDocument: "after", session }
      );
      if (!completedBooking) {
        throw new AppError("Job completion conflict. Please refresh booking and try again.", 409, {
          code: "BOOKING_COMPLETION_CONFLICT",
          retryable: true,
        });
      }
    });
    logger.info(`[EVENT] Job completed: ${completedBooking._id.toString()}`);

    await notifyUser({
      req,
      app: null,
      userId: completedBooking.farmer,
      message: "Job completed. Please pay remaining amount",
      type: "job",
      title: "Job completed",
      bookingId: completedBooking._id,
    });
    await notifyUser({
      req,
      app: null,
      userId: completedBooking.farmer,
      message: "Payment pending: please complete the remaining balance.",
      type: "payment",
      title: "Payment pending",
      bookingId: completedBooking._id,
    });

    return sendSuccess(res, 200, "Job completed successfully.", {
      booking: withStatusMessage(completedBooking),
    });
  } catch (error) {
    return next(error);
  } finally {
    if (session) await session.endSession();
  }
}


async function updateBookingProgress(req, res, next) {
  try {
    if (req.user.role !== "operator") {
      res.status(403);
      throw new Error("Only operators can update job progress.");
    }

    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      res.status(400);
      throw new Error("Valid booking id is required.");
    }

    const booking = await Booking.findById(id);
    if (!booking) {
      res.status(404);
      throw new Error("Booking not found.");
    }

    if (!booking.operator.equals(req.user._id)) {
      res.status(403);
      throw new Error("You can only update progress for your own bookings.");
    }

    assertNotActionBlocked(booking);
    assertStatus(booking, ["in_progress"], "update progress");

    // Multipart form-data often sends numeric fields as strings.
    // Convert safely so subsequent validations/guards work consistently.
    if (typeof req.body?.progress === "string") {
      req.body.progress = Number(req.body.progress);
    }

    const progressRaw = req.body?.progress;
    const progress =
      typeof progressRaw === "number" ? progressRaw : Number(progressRaw);

    if (!Number.isFinite(progress)) {
      res.status(400);
      throw new Error("progress must be a valid number.");
    }

    booking.progress = progress;

    const fs = require("fs");
    const path = require("path");

    const normalizeBodyImages = (images) => {
      if (images == null) return [];
      return Array.isArray(images) ? images : [images];
    };

    const getFileInputsFromReqFiles = (files) => {
      if (!files) return [];
      if (Array.isArray(files)) return files;
      if (typeof files !== "object") return [];
      // Typical multer shape: { images: [file, file] }.
      return Object.values(files).flatMap((v) => {
        if (!v) return [];
        if (Array.isArray(v)) return v;
        return [v];
      });
    };

    const bodyInputs = normalizeBodyImages(req.body?.images);
    const fileInputs = getFileInputsFromReqFiles(req.files);

    const combinedInputs = [...fileInputs, ...bodyInputs].slice(0, 5);
    const nonEmptyInputs = combinedInputs.filter((x) => x != null);

    let successfulUrls = [];
    let allImagesUploadedOrResolved = true;

    const resolveImageInputToUrl = async (img) => {
      // Direct URL string
      if (typeof img === "string") {
        const s = img.trim();
        return s ? s : "";
      }

      // { url: "..." }
      if (img && typeof img === "object" && typeof img.url === "string") {
        const s = img.url.trim();
        return s ? s : "";
      }

      // Multer memory: { buffer, originalname, mimetype }
      if (img && typeof img === "object" && Buffer.isBuffer(img.buffer)) {
        const uploadedUrl = await resolveDocumentInput(img);
        return typeof uploadedUrl === "string" ? uploadedUrl : "";
      }

      // Multer disk: { path, originalname, mimetype }
      if (img && typeof img === "object" && typeof img.path === "string" && img.path) {
        const buffer = await fs.promises.readFile(img.path);
        const originalname =
          typeof img.originalname === "string" && img.originalname.trim()
            ? img.originalname.trim()
            : path.basename(img.path);
        const mimetype =
          typeof img.mimetype === "string" && img.mimetype.trim()
            ? img.mimetype.trim()
            : "application/octet-stream";

        const uploaded = await uploadFile({ buffer, originalname, mimetype });
        return uploaded?.url || "";
      }

      return "";
    };

    if (nonEmptyInputs.length > 0) {
      await Promise.all(
        nonEmptyInputs.map(async (img) => {
          try {
            const url = await resolveImageInputToUrl(img);
            const normalized = typeof url === "string" ? url.trim() : "";
            if (normalized) {
              successfulUrls.push(normalized);
            } else {
              allImagesUploadedOrResolved = false;
            }
          } catch (e) {
            allImagesUploadedOrResolved = false;
            logger.error(`[ERROR] Progress image upload failed: bookingId=${booking._id}`, {
              error: e?.message || String(e),
            });
          }
        })
      );

      // Partial success: store only successfully uploaded URLs.
      if (successfulUrls.length > 0) {
        booking.progressImages = successfulUrls.slice(0, 5);
      }
    }

    await booking.save();

    // Best-effort: notify farmer about progress update.
    try {
      await notifyUser({
        req,
        app: null,
        userId: booking.farmer,
        message: `Operator updated job progress to ${progress}%.`,
        type: "job",
        title: "Job progress updated",
        bookingId: booking._id,
      });
    } catch {
      // Do not fail the API if notifications fail.
    }

    const imagesUploaded = nonEmptyInputs.length === 0 ? false : allImagesUploadedOrResolved;

    return sendSuccess(res, 200, "Job progress updated successfully.", {
      booking: withStatusMessage(booking),
      progress: booking.progress,
      imagesUploaded,
    });
  } catch (error) {
    return next(error);
  }
}


module.exports = {
  respondToBooking,
  startJob,
  completeJob,
  updateBookingProgress,
};
