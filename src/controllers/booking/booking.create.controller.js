// Handles creation operations for the booking lifecycle.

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

async function createBooking(req, res, next) {
  try {
    if (req.user.role !== "farmer") {
      res.status(403);
      throw new Error("Only farmers can create bookings.");
    }

    const {
      operatorId,
      tractorId,
      landArea,
      serviceType,
      date,
      time,
      address,
      baseAmount: _baseAmountInput,
      totalAmount: _totalAmountLegacy,
    } = req.body;

    // New behavior:
    // - If `tractorId` is provided, derive `operatorId` from the tractor.
    // - If `operatorId` is provided (legacy flow), keep existing logic unchanged.
    let resolvedOperatorId = operatorId;
    let resolvedTractorId = tractorId;
    let tractor = null;

    const tractorIdProvided = resolvedTractorId != null && String(resolvedTractorId).trim() !== "";
    const operatorIdProvided = resolvedOperatorId != null && String(resolvedOperatorId).trim() !== "";

    if (tractorIdProvided) {
      if (!mongoose.Types.ObjectId.isValid(resolvedTractorId)) {
        res.status(400);
        throw new Error("tractorId must be a valid ID.");
      }

      tractor = await Tractor.findById(resolvedTractorId).lean();
      if (!tractor) {
        res.status(404);
        throw new Error("Tractor not found.");
      }
      if (tractor.isDeleted === true) {
        res.status(404);
        throw new Error("Tractor not found.");
      }
      // Requirement: ensure approved + available in tractor-based flow.
      if (tractor.verificationStatus !== "approved" || tractor.isAvailable !== true) {
        res.status(400);
        throw new Error("Selected tractor must be approved and available.");
      }

      // Derive operatorId from tractor.
      resolvedOperatorId = tractor.operatorId;

      // If legacy clients still send operatorId alongside tractorId, ensure they match.
      if (operatorIdProvided && String(resolvedOperatorId) !== String(operatorId)) {
        res.status(400);
        throw new Error("Selected tractor does not belong to selected operator.");
      }
    } else {
      // Legacy operator-based flow expects both operatorId and tractorId for selection.
      if (!operatorIdProvided) {
        res.status(400);
        throw new Error("tractorId or operatorId is required.");
      }
      if (!mongoose.Types.ObjectId.isValid(resolvedOperatorId)) {
        res.status(400);
        throw new Error("operatorId must be a valid ID.");
      }
      if (!resolvedTractorId || !mongoose.Types.ObjectId.isValid(resolvedTractorId)) {
        res.status(400);
        throw new Error("tractorId must be a valid ID.");
      }
    }

    // Reduce farmer input burden:
    // - If landArea isn't provided, fall back to farmer profile.
    // - If still missing, reject the request.
    const landAreaResolved =
      landArea !== undefined && landArea !== null && landArea !== "" ? landArea : req.user.landArea;
    if (landAreaResolved === undefined || landAreaResolved === null || landAreaResolved === "") {
      res.status(400);
      throw new Error("landArea is required (either in body or from farmer profile).");
    }

    const land = Number(landAreaResolved);
    if (!Number.isFinite(land) || land <= 0) {
      res.status(400);
      throw new Error("landArea must be greater than 0.");
    }

    if (!serviceType || typeof serviceType !== "string" || !serviceType.trim()) {
      res.status(400);
      throw new Error("serviceType is required.");
    }

    if (date === undefined || date === null || date === "") {
      res.status(400);
      throw new Error("date is required.");
    }

    const bookingDate = new Date(date);
    if (Number.isNaN(bookingDate.getTime())) {
      res.status(400);
      throw new Error("date must be a valid date.");
    }
    if (bookingDate.getTime() <= Date.now()) {
      res.status(400);
      throw new Error("date must be in the future.");
    }
    if (typeof time !== "string" || !/^\d{1,2}:\d{2}$/.test(time.trim())) {
      res.status(400);
      throw new Error("time is required and must be in HH:mm format.");
    }

    const serviceTypeTrimmed = serviceType.trim();
    const serviceTypeNormalized = serviceTypeTrimmed.toLowerCase();

    const [pricingDoc, activeCommission, seasonalPricing] = await Promise.all([
      getPricingByServiceTypeCached(serviceTypeNormalized, 300),
      getActiveCommissionCached(300),
      SeasonalPricing.findOne({
        serviceType: serviceTypeNormalized,
        startDate: { $lte: new Date() },
        endDate: { $gte: new Date() },
      })
        .sort({ startDate: -1 })
        .lean(),
    ]);

    const pricingDocEffective = req.serviceConfig?.pricingDoc || pricingDoc || null;
    if (!activeCommission || !Number.isFinite(activeCommission.percentage)) {
      res.status(400);
      throw new Error("Commission is not configured or not active.");
    }

    const commissionPercentage = Number(activeCommission.percentage);

    let baseAmount;
    const typePricePerAcre = Number(req.serviceConfig?.selectedTypePricing?.pricePerAcre || 0);
    const typePricePerHour = Number(req.serviceConfig?.selectedTypePricing?.pricePerHour || 0);
    const servicePricePerAcre = Number(
      req.serviceConfig?.servicePricing?.pricePerAcre || pricingDocEffective?.pricePerAcre || 0
    );
    const servicePricePerHour = Number(
      req.serviceConfig?.servicePricing?.pricePerHour || pricingDocEffective?.pricePerHour || 0
    );
    const pricePerAcre = typePricePerAcre > 0 ? typePricePerAcre : servicePricePerAcre;
    const pricePerHour = typePricePerHour > 0 ? typePricePerHour : servicePricePerHour;

    if (pricePerAcre > 0) {
      baseAmount = round2(pricePerAcre * land);
    } else if (pricePerHour > 0) {
      // Time-based pricing requires `hours` in the request body.
      const hoursRaw = req.body?.hours;
      const hours =
        hoursRaw !== undefined && hoursRaw !== null && hoursRaw !== "" ? Number(hoursRaw) : null;
      if (!Number.isFinite(hours) || hours <= 0) {
        res.status(400);
        throw new Error("Pricing for this serviceType requires `hours` in request body.");
      }
      baseAmount = round2(pricePerHour * hours);
    } else {
      res.status(400);
      throw new Error("Pricing not configured for this service");
    }

    if (!Number.isFinite(baseAmount) || baseAmount <= 0) {
      res.status(400);
      throw new Error("baseAmount must be a positive number.");
    }

    const seasonalMultiplierRaw = Number(seasonalPricing?.multiplier || 1);
    const seasonalMultiplier =
      Number.isFinite(seasonalMultiplierRaw) && seasonalMultiplierRaw > 0
        ? seasonalMultiplierRaw
        : 1;
    baseAmount = round2(baseAmount * seasonalMultiplier);

    const farmerHasActive = await Booking.exists({
      farmer: req.user._id,
      status: { $in: FARMER_DUPLICATE_BOOKING_STATUSES },
    });
    if (farmerHasActive) {
      throw new AppError(userFacing.DUPLICATE_BOOKING.message, 409, {
        code: userFacing.DUPLICATE_BOOKING.code,
        userTip: userFacing.DUPLICATE_BOOKING.userTip,
        retryable: userFacing.DUPLICATE_BOOKING.retryable,
      });
    }

    if (String(resolvedOperatorId) === String(req.user._id)) {
      throw new AppError("You cannot book yourself as the operator.", 400, {
        code: "INVALID_OPERATOR",
        userTip: "Choose a different operator.",
        retryable: false,
      });
    }

    const operator = await User.findById(resolvedOperatorId).select("role");

    if (!operator) {
      res.status(404);
      throw new Error("Operator not found.");
    }

    if (operator.role !== "operator") {
      res.status(400);
      throw new Error("Selected user is not an operator.");
    }

    const eligible = await canOperatorServeBookings(resolvedOperatorId);
    if (!eligible) {
      throw new AppError(
        "This operator is not verified or has no approved tractor available for booking.",
        400,
        {
          code: "OPERATOR_NOT_ELIGIBLE",
          userTip: "Choose another operator from nearby listings.",
          retryable: false,
        }
      );
    }

    // In tractor-based flow we already fetched `tractor`; in operator-based flow we fetch here.
    if (!tractor) {
      tractor = await Tractor.findById(resolvedTractorId).lean();
      if (!tractor) {
        res.status(404);
        throw new Error("Tractor not found.");
      }
      if (tractor.isDeleted === true) {
        res.status(404);
        throw new Error("Tractor not found.");
      }
    }
    if (String(tractor.operatorId) !== String(resolvedOperatorId)) {
      res.status(400);
      throw new Error("Selected tractor does not belong to selected operator.");
    }
    if (tractor.verificationStatus !== "approved" || tractor.isAvailable !== true) {
      res.status(400);
      throw new Error("Selected tractor must be approved and available.");
    }

    const tractorServiceCodes = (tractor.machineryTypes || []).map((c) =>
      String(c || "")
        .trim()
        .toLowerCase()
    );
    if (!tractorServiceCodes.includes(serviceTypeNormalized)) {
      res.status(400);
      throw new Error("Invalid or unsupported service type");
    }

    const bookingSubtype =
      typeof req.body?.type === "string" && req.body.type.trim()
        ? req.body.type.trim().toLowerCase()
        : "";
    if (bookingSubtype) {
      const subs = (tractor.machinerySubTypes || []).map((s) =>
        String(s || "")
          .trim()
          .toLowerCase()
      ).filter(Boolean);
      if (subs.length > 0 && !subs.includes(bookingSubtype)) {
        res.status(400);
        throw new Error("Invalid service type");
      }
    }

    const gstAmount = round2(baseAmount * GST_RATE);
    const platformFee = round2(baseAmount * (commissionPercentage / 100));
    const totalAmount = round2(baseAmount + gstAmount + platformFee);

    // Apply active offer discount (if any) on the full total.
    const now = new Date();
    const activeOffer = await Offer.findOne({
      isActive: true,
      startDate: { $lte: now },
      endDate: { $gte: now },
    })
      .sort({ startDate: -1 })
      .lean();

    let discountApplied = 0; // stored as percentage
    let discountAmount = 0; // stored as absolute amount
    let finalAmount = totalAmount;
    if (activeOffer) {
      const discountPercentage = Number(activeOffer.discountPercentage);
      if (Number.isFinite(discountPercentage) && discountPercentage > 0) {
        discountApplied = round2(discountPercentage);
        discountAmount = round2((totalAmount * discountApplied) / 100);
        finalAmount = round2(Math.max(0, totalAmount - discountAmount));
      }
    }

    const advanceAmount = round2(finalAmount * ADVANCE_RATE);
    const remainingAmount = round2(finalAmount - advanceAmount);

    const bookingPayload = {
      farmer: req.user._id,
      operator: resolvedOperatorId,
      tractor: resolvedTractorId,
      status: "pending",
      paymentStatus: "no_payment",
      landArea: land,
      serviceType: serviceTypeTrimmed,
      date: bookingDate,
      time: time != null && typeof time === "string" ? time.trim() : "",
      address: address != null && typeof address === "string" ? address.trim() : "",
      baseAmount,
      gstAmount,
      platformFee,
      totalAmount: totalAmount,
      discountApplied,
      discountAmount,
      estimatedAmount: finalAmount,
      finalAmount: finalAmount,
      advanceAmount,
      remainingAmount,
      seasonalMultiplier,
      seasonalPricingId: seasonalPricing?._id || null,
    };

    const booking = await createBookingFlow({
      userId: req.user._id,
      body: {
        resolvedTractorId,
        bookingDate,
        time,
        bookingPayload,
        FARMER_DUPLICATE_BOOKING_STATUSES,
        userFacing,
        isFarmerActiveBookingDuplicateKey,
        isMachineSlotBookingDuplicateKey,
      },
      requestId: req.requestId || null,
    });
    if (!booking || !booking._id) {
      logger.error("[BOOKING_ERROR] createBooking produced no persisted document", {
        tag: "BOOKING_ERROR",
        operation: "createBooking",
        userId: req.user?._id ? String(req.user._id) : null,
      });
      throw new AppError(userFacing.BOOKING_FAILED.message, 500, {
        code: userFacing.BOOKING_FAILED.code,
        userTip: userFacing.BOOKING_FAILED.userTip,
        retryable: userFacing.BOOKING_FAILED.retryable,
      });
    }
    logger.info("[EVENT] Booking created", {
      requestId: req.requestId || null,
      userId: req.user?._id ? String(req.user._id) : null,
      bookingId: booking._id.toString(),
      paymentId: null,
      action: "booking.create",
      status: "CREATED",
      timestamp: new Date().toISOString(),
    });
    void logAuditAction(req.user?._id, "BOOKING_CREATED");

    await notifyUser({
      req,
      app: null,
      userId: resolvedOperatorId,
      message: "New booking request received.",
      type: "booking",
      title: "New booking request",
      bookingId: booking._id,
    });

    const bookingPopulated = await Booking.findById(booking._id).populate(
      "tractor",
      "tractorType brand model registrationNumber machineryTypes tractorPhoto isAvailable verificationStatus"
    );

    return sendSuccess(res, 201, "Booking created successfully.", {
      booking: withStatusMessage(bookingPopulated),
      pricingBreakdown: {
        baseAmount: booking.baseAmount,
        gstAmount: booking.gstAmount,
        platformFee: booking.platformFee,
        totalAmount: booking.totalAmount,
        discountApplied: booking.discountApplied,
        discountAmount: booking.discountAmount,
        finalAmount: booking.finalAmount,
        advanceAmount: booking.advanceAmount,
        remainingAmount: booking.remainingAmount,
        // Derived earnings (non-breaking; do not change DB fields)
        operatorEarning: booking.baseAmount,
        platformEarning: booking.platformFee,
      },
    });
  } catch (error) {
    return next(error);
  }
}


async function estimateBooking(req, res, next) {
  try {
    const { landArea, serviceType } = req.body || {};
    if (landArea === undefined || landArea === null || landArea === "") {
      res.status(400);
      throw new Error("landArea is required.");
    }
    if (!serviceType || typeof serviceType !== "string" || !serviceType.trim()) {
      res.status(400);
      throw new Error("serviceType is required.");
    }
    const area = Number(landArea);
    if (!Number.isFinite(area) || area <= 0) {
      res.status(400);
      throw new Error("landArea must be a positive number.");
    }

    const serviceTypeTrimmed = serviceType.trim();
    const serviceTypeNormalized = serviceTypeTrimmed.toLowerCase();

    const [pricingDoc, activeCommission, seasonalPricing] = await Promise.all([
      Pricing.findOne({ serviceType: serviceTypeNormalized }).lean(),
      Commission.findOne({ active: true }).sort({ updatedAt: -1 }).lean(),
      SeasonalPricing.findOne({
        serviceType: serviceTypeNormalized,
        startDate: { $lte: new Date() },
        endDate: { $gte: new Date() },
      })
        .sort({ startDate: -1 })
        .lean(),
    ]);

    const pricingDocEffective = req.serviceConfig?.pricingDoc || pricingDoc || null;
    if (!activeCommission || !Number.isFinite(activeCommission.percentage)) {
      res.status(400);
      throw new Error("Commission is not configured or not active.");
    }

    const commissionPercentage = Number(activeCommission.percentage);

    const typePricePerAcre = Number(req.serviceConfig?.selectedTypePricing?.pricePerAcre || 0);
    const typePricePerHour = Number(req.serviceConfig?.selectedTypePricing?.pricePerHour || 0);
    const servicePricePerAcre = Number(
      req.serviceConfig?.servicePricing?.pricePerAcre || pricingDocEffective?.pricePerAcre || 0
    );
    const servicePricePerHour = Number(
      req.serviceConfig?.servicePricing?.pricePerHour || pricingDocEffective?.pricePerHour || 0
    );
    const pricePerAcre = typePricePerAcre > 0 ? typePricePerAcre : servicePricePerAcre;
    const pricePerHour = typePricePerHour > 0 ? typePricePerHour : servicePricePerHour;

    let baseAmount;
    if (pricePerAcre > 0) {
      baseAmount = round2(pricePerAcre * area);
    } else if (pricePerHour > 0) {
      const hoursRaw = req.body?.hours;
      const hours =
        hoursRaw !== undefined && hoursRaw !== null && hoursRaw !== "" ? Number(hoursRaw) : null;
      if (!Number.isFinite(hours) || hours <= 0) {
        res.status(400);
        throw new Error("Pricing for this serviceType requires `hours` in request body.");
      }
      baseAmount = round2(pricePerHour * hours);
    } else {
      res.status(400);
      throw new Error("Pricing not configured for this service");
    }

    if (!Number.isFinite(baseAmount) || baseAmount <= 0) {
      res.status(400);
      throw new Error("baseAmount must be a positive number.");
    }

    const seasonalMultiplierRaw = Number(seasonalPricing?.multiplier || 1);
    const seasonalMultiplier =
      Number.isFinite(seasonalMultiplierRaw) && seasonalMultiplierRaw > 0
        ? seasonalMultiplierRaw
        : 1;
    baseAmount = round2(baseAmount * seasonalMultiplier);

    const gst = round2(baseAmount * GST_RATE);
    const platformFee = round2(baseAmount * (commissionPercentage / 100));
    const totalAmount = round2(baseAmount + gst + platformFee);
    return sendSuccess(res, 200, "Booking estimate generated.", {
      baseAmount,
      gst,
      platformFee,
      totalAmount,
      seasonalMultiplier,
      // Derived earnings (non-breaking; do not change DB fields)
      operatorEarning: baseAmount,
      platformEarning: platformFee,
    });
  } catch (error) {
    return next(error);
  }
}


module.exports = {
  createBooking,
  estimateBooking,
};
