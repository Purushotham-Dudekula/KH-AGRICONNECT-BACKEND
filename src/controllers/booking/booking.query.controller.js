// Handles query operations for the booking lifecycle.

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

async function listFarmerBookings(req, res, next) {
  try {
    if (req.user.role !== "farmer") {
      res.status(403);
      throw new Error("Only farmers can list farmer bookings.");
    }

    const { page, limit, skip } = parsePagination(req.query);
    const { status, serviceType } = req.query || {};
    const filter = { farmer: req.user._id };

    if (typeof status === "string" && status.trim()) {
      const normalized = status.trim().toLowerCase();
      const allowed = Array.isArray(Booking.BOOKING_STATUSES) ? Booking.BOOKING_STATUSES : [];
      if (!allowed.includes(normalized)) {
        res.status(400);
        throw new Error("Invalid status filter.");
      }
      filter.status = normalized;
    }

    if (typeof serviceType === "string" && serviceType.trim()) {
      filter.serviceType = serviceType.trim().toLowerCase();
    }

    const total = await Booking.countDocuments(filter);
    const totalPages = Math.ceil(total / limit);

    const bookings = await Booking.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate("operator", OPERATOR_PUBLIC_SELECT)
      .populate("tractor", "tractorType brand model registrationNumber machineryTypes tractorPhoto")
      .exec();

    const active = [];
    const completed = [];
    const cancelled = [];

    const activeStatuses = new Set(["pending", "accepted", "confirmed", "en_route", "in_progress"]);
    const completedStatuses = new Set(["completed", "payment_pending", "closed"]);
    const cancelledStatuses = new Set(["cancelled", "rejected"]);

    for (const b of bookings) {
      const plain = b.toObject();
      if (plain.operator) plain.operator = cleanUserResponse(plain.operator);
      const withMsg = withStatusMessage(plain);
      if (cancelledStatuses.has(b.status)) cancelled.push(withMsg);
      else if (completedStatuses.has(b.status)) completed.push(withMsg);
      else if (activeStatuses.has(b.status)) active.push(withMsg);
      else active.push(withMsg);
    }

    const data = { active, completed, cancelled };

    // Backward compatible: keep original top-level keys, add pagination metadata + `data`.
    return sendSuccess(res, 200, "Farmer bookings fetched.", {
      ...data,
      data,
      pagination: {
        page,
        limit,
        total,
        totalPages,
      },
      total,
      page,
      totalPages,
    });
  } catch (error) {
    return next(error);
  }
}

async function listOperatorBookings(req, res, next) {
  try {
    if (req.user.role !== "operator") {
      res.status(403);
      throw new Error("Only operators can list operator bookings.");
    }

    const { page, limit, skip } = parsePagination(req.query);
    const { status, serviceType } = req.query || {};
    const filter = { operator: req.user._id };

    if (typeof status === "string" && status.trim()) {
      const normalized = status.trim().toLowerCase();
      const allowed = Array.isArray(Booking.BOOKING_STATUSES) ? Booking.BOOKING_STATUSES : [];
      if (!allowed.includes(normalized)) {
        res.status(400);
        throw new Error("Invalid status filter.");
      }
      filter.status = normalized;
    }

    if (typeof serviceType === "string" && serviceType.trim()) {
      filter.serviceType = serviceType.trim().toLowerCase();
    }

    const total = await Booking.countDocuments(filter);
    const totalPages = Math.ceil(total / limit);

    const bookings = await Booking.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate("farmer", FARMER_PUBLIC_SELECT)
      .populate("tractor", "tractorType brand model registrationNumber machineryTypes tractorPhoto")
      .exec();

    const pending = [];
    const accepted = [];
    const inProgress = [];
    const completed = [];
    const cancelled = [];

    for (const b of bookings) {
      const plain = b.toObject();
      if (plain.farmer) plain.farmer = cleanUserResponse(plain.farmer);
      const withMsg = withStatusMessage(plain);
      if (b.status === "pending") pending.push(withMsg);
      else if (b.status === "accepted" || b.status === "confirmed") accepted.push(withMsg);
      else if (b.status === "en_route" || b.status === "in_progress") inProgress.push(withMsg);
      else if (["completed", "payment_pending", "closed"].includes(b.status)) completed.push(withMsg);
      else if (["cancelled", "rejected"].includes(b.status)) cancelled.push(withMsg);
    }

    const data = {
      pending,
      accepted,
      in_progress: inProgress,
      completed,
      cancelled,
    };

    // Backward compatible: keep original top-level keys, add pagination metadata + `data`.
    return sendSuccess(res, 200, "Operator bookings fetched.", {
      pending,
      accepted,
      in_progress: inProgress,
      completed,
      cancelled,
      data,
      pagination: {
        page,
        limit,
        total,
        totalPages,
      },
      total,
      page,
      totalPages,
    });
  } catch (error) {
    return next(error);
  }
}

async function listMyFarmerBookings(req, res, next) {
  try {
    if (req.user.role !== "farmer") {
      res.status(403);
      throw new Error("Only farmers can view their booking history.");
    }

    const { page, limit, skip } = parsePagination(req.query);
    const { status, date, serviceType } = req.query || {};

    const filter = { farmer: req.user._id };

    if (typeof status === "string" && status.trim()) {
      const normalized = status.trim().toLowerCase();
      const allowed = Array.isArray(Booking.BOOKING_STATUSES) ? Booking.BOOKING_STATUSES : [];
      if (!allowed.includes(normalized)) {
        res.status(400);
        throw new Error("Invalid status filter.");
      }
      filter.status = normalized;
    }

    if (typeof date === "string" && date.trim()) {
      const parsed = new Date(date.trim());
      if (Number.isNaN(parsed.getTime())) {
        res.status(400);
        throw new Error("Invalid date filter.");
      }
      const start = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
      const end = new Date(start);
      end.setDate(start.getDate() + 1);
      filter.date = { $gte: start, $lt: end };
    }

    if (typeof serviceType === "string" && serviceType.trim()) {
      filter.serviceType = serviceType.trim().toLowerCase();
    }

    const total = await Booking.countDocuments(filter);
    const totalPages = Math.ceil(total / limit);

    const bookings = await Booking.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate("operator", OPERATOR_PUBLIC_SELECT)
      .populate("tractor", "tractorType brand model registrationNumber machineryTypes tractorPhoto")
      .exec();

    return sendSuccess(res, 200, "Farmer bookings fetched.", {
      count: bookings.length,
      bookings,
      data: bookings,
      pagination: {
        page,
        limit,
        total,
        totalPages,
      },
      total,
      page,
      totalPages,
    });
  } catch (error) {
    return next(error);
  }
}

async function listMyOperatorBookings(req, res, next) {
  try {
    if (req.user.role !== "operator") {
      res.status(403);
      throw new Error("Only operators can view their booking history.");
    }

    const { page, limit, skip } = parsePagination(req.query);
    const { status, date, serviceType } = req.query || {};

    const filter = { operator: req.user._id };

    if (typeof status === "string" && status.trim()) {
      const normalized = status.trim().toLowerCase();
      const allowed = Array.isArray(Booking.BOOKING_STATUSES) ? Booking.BOOKING_STATUSES : [];
      if (!allowed.includes(normalized)) {
        res.status(400);
        throw new Error("Invalid status filter.");
      }
      filter.status = normalized;
    }

    if (typeof date === "string" && date.trim()) {
      const parsed = new Date(date.trim());
      if (Number.isNaN(parsed.getTime())) {
        res.status(400);
        throw new Error("Invalid date filter.");
      }
      const start = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
      const end = new Date(start);
      end.setDate(start.getDate() + 1);
      filter.date = { $gte: start, $lt: end };
    }

    if (typeof serviceType === "string" && serviceType.trim()) {
      filter.serviceType = serviceType.trim().toLowerCase();
    }

    const total = await Booking.countDocuments(filter);
    const totalPages = Math.ceil(total / limit);

    const bookings = await Booking.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate("farmer", FARMER_PUBLIC_SELECT)
      .populate("tractor", "tractorType brand model registrationNumber machineryTypes tractorPhoto")
      .exec();

    return sendSuccess(res, 200, "Operator bookings fetched.", {
      count: bookings.length,
      bookings,
      data: bookings,
      pagination: {
        page,
        limit,
        total,
        totalPages,
      },
      total,
      page,
      totalPages,
    });
  } catch (error) {
    return next(error);
  }
}

async function getBookingDetails(req, res, next) {
  try {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      res.status(400);
      throw new Error("Valid booking id is required.");
    }

    const booking = await Booking.findById(id)
      .populate(
        "farmer",
        "name phone village role language landArea primaryCrop soilType isOnline averageRating reviewCount verificationStatus"
      )
      .populate(
        "operator",
        "name phone village role isOnline averageRating reviewCount verificationStatus aadhaarVerified"
      )
      .populate(
        "tractor",
        "tractorType brand model registrationNumber machineryTypes tractorPhoto isAvailable"
      )
      .lean();

    if (!booking) {
      res.status(404);
      throw new Error("Booking not found.");
    }

    const isFarmer = booking.farmer && String(booking.farmer._id || booking.farmer) === String(req.user._id);
    const isOperator = booking.operator && String(booking.operator._id || booking.operator) === String(req.user._id);
    if (!isFarmer && !isOperator) {
      res.status(401);
      throw new Error("You can only access details for your own bookings.");
    }

    const timestamps = {
      createdAt: booking.createdAt,
      updatedAt: booking.updatedAt,
      acceptedAt: booking.acceptedAt,
      respondedAt: booking.respondedAt,
      startTime: booking.startTime,
      endTime: booking.endTime,
    };

    const bookingForResponse = { ...booking };

    return sendSuccess(res, 200, "Booking details fetched.", {
      booking: bookingForResponse,
      farmer: bookingForResponse.farmer ?? null,
      operator: bookingForResponse.operator ?? null,
      tractor: bookingForResponse.tractor ?? null,
      paymentStatus: bookingForResponse.paymentStatus,
      timestamps,
    });
  } catch (error) {
    return next(error);
  }
}

async function getBookingInvoice(req, res, next) {
  try {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      res.status(400);
      throw new Error("Valid booking id is required.");
    }

    const wantsDownload = String(req.query?.type || "")
      .trim()
      .toLowerCase() === "download";
    const downloadFilename = `invoice-${id}.pdf`;
    const baseUrl = `${req.protocol}://${req.get("host")}`;
    const selfDownloadUrl = `${baseUrl}/api/bookings/${id}/invoice?type=download`;

    const isAllowedInvoiceHost = (hostname) => {
      const h = String(hostname || "").toLowerCase();
      if (!h) return false;
      // Cloudinary
      if (h === "res.cloudinary.com") return true;
      // Common S3 patterns
      if (h.endsWith(".amazonaws.com")) return true;
      if (h.endsWith(".s3.amazonaws.com")) return true;
      if (h.includes(".s3.") && h.endsWith(".amazonaws.com")) return true;
      return false;
    };

    const streamFromUrl = async (sourceUrl) => {
      const http = require("http");
      const https = require("https");

      const u = new URL(sourceUrl);
      if (!isAllowedInvoiceHost(u.hostname)) {
        throw new Error("Invoice host is not allowed.");
      }
      const client = u.protocol === "https:" ? https : http;

      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename=${downloadFilename}`);

      return new Promise((resolve, reject) => {
        const upstream = client.get(sourceUrl, (upRes) => {
          if (!upRes || upRes.statusCode >= 400) {
            const code = upRes?.statusCode || 502;
            reject(new Error(`Invoice upstream fetch failed (status=${code}).`));
            return;
          }
          upRes.on("error", reject);
          upRes.pipe(res);
          upRes.on("end", resolve);
        });

        upstream.on("error", reject);
      });
    };

    const booking = await Booking.findById(id)
      .populate(
        "farmer",
        "name phone village role language landArea isOnline averageRating reviewCount"
      )
      .populate(
        "operator",
        "name phone village role isOnline averageRating reviewCount"
      )
      .populate(
        "tractor",
        "tractorType brand model registrationNumber machineryTypes tractorPhoto isAvailable"
      );

    if (!booking) {
      res.status(404);
      throw new Error("Booking not found.");
    }

    const isFarmer = booking.farmer && String(booking.farmer._id || booking.farmer) === String(req.user._id);
    const isOperator = booking.operator && String(booking.operator._id || booking.operator) === String(req.user._id);
    if (!isFarmer && !isOperator) {
      res.status(401);
      throw new Error("You can only access invoices for your own bookings.");
    }

    const existingInvoiceUrl = booking.invoiceUrl && String(booking.invoiceUrl).trim();
    if (existingInvoiceUrl) {
      if (wantsDownload) {
        // Backward compatible direct download:
        // if invoiceUrl exists (stored in booking), stream it directly; do not regenerate.
        if (existingInvoiceUrl !== selfDownloadUrl) {
          // Validate URL reachability before deciding to regenerate.
          let reachable = false;
          try {
            const u = new URL(existingInvoiceUrl);
            if (!isAllowedInvoiceHost(u.hostname)) {
              res.status(400);
              throw new Error("Invoice host is not allowed.");
            }
            const headRes = await fetch(existingInvoiceUrl, { method: "HEAD" });
            reachable = headRes && headRes.status === 200;
          } catch {
            reachable = false;
          }

          if (reachable) {
            try {
              await streamFromUrl(existingInvoiceUrl);
              return;
            } catch (streamErr) {
              logger.error(
                `[ERROR] Invoice download stream failed, fallback to regenerate: bookingId=${id}`,
                { error: streamErr?.message || String(streamErr) }
              );
              // Fall through to regeneration below.
            }
          } else {
            logger.warn("Invoice HEAD check failed, using fallback", { bookingId: id });

            // Do not regenerate yet: attempt streaming the existing URL as fallback.
            try {
              await streamFromUrl(existingInvoiceUrl);
              return;
            } catch {
              // Only now we know we must regenerate.
              logger.warn("Invoice fallback regeneration", {
                bookingId: id,
                reason: "stream failed after HEAD failure",
              });
              // Fall through to existing regeneration logic below.
            }
          }
        }
        // If invoiceUrl points back to this endpoint (fallback URL), regenerate below.
      } else {
        // Default behavior: return JSON with stored invoiceUrl, never regenerate.
        return sendSuccess(res, 200, "Invoice fetched successfully.", {
          invoiceUrl: existingInvoiceUrl,
        });
      }
    }

    const payments = await Payment.find({ bookingId: id, status: "SUCCESS" })
      .select("type amount paymentMethod transactionId createdAt")
      .lean();

    const advance = payments.find((p) => p.type === "advance");
    const remaining = payments.find((p) => p.type === "remaining");
    const totalPaid = payments.reduce((sum, p) => sum + (p.amount || 0), 0);

    // Keep existing PDF generation logic.
    const PDFDocument = require("pdfkit");
    const doc = new PDFDocument({ size: "A4", margin: 50 });

    doc.fontSize(18).text("KH Agriconnect — Invoice", { align: "center" });
    doc.moveDown();
    doc.fontSize(12).text(`Booking ID: ${id}`);
    doc.text(`Service Type: ${booking.serviceType || "-"}`);
    doc.text(
      `Date: ${booking.date ? new Date(booking.date).toISOString().slice(0, 10) : "-"}`
    );
    doc.text(`Time: ${booking.time || "-"}`);
    if (booking.address) doc.text(`Address: ${booking.address}`);

    doc.moveDown();
    doc.fontSize(14).text("Parties");
    doc.fontSize(12);
    doc.text(`Farmer: ${booking.farmer?.name || "-"} (${booking.farmer?.phone || "-"})`);
    doc.text(
      `Operator: ${booking.operator?.name || "-"} (${booking.operator?.phone || "-"})`
    );

    doc.moveDown();
    doc.fontSize(14).text("Tractor");
    doc.fontSize(12);
    const tractorParts = [
      booking.tractor?.tractorType,
      booking.tractor?.brand,
      booking.tractor?.model,
      booking.tractor?.registrationNumber
        ? `(${booking.tractor.registrationNumber})`
        : "",
    ].filter(Boolean);
    doc.text(`${tractorParts.length ? tractorParts.join(" ") : "-"}`);

    doc.moveDown();
    doc.fontSize(14).text("Payment Summary");
    doc.fontSize(12);
    doc.text(`Advance: ${advance?.amount ?? 0}`);
    doc.text(`Remaining: ${remaining?.amount ?? 0}`);
    doc.text(`Total Paid: ${totalPaid}`);

    doc.moveDown();
    doc.fontSize(14).text("Financial breakdown");
    doc.fontSize(12);
    doc.text(`Total amount: ${Number(booking.totalAmount) || 0}`);
    doc.text(`Platform fee: ${Number(booking.platformFee) || 0}`);
    doc.text(`GST: ${Number(booking.gstAmount) || 0}`);
    doc.text(`Operator earning: ${Number(booking.operatorEarning) || 0}`);

    const createdAtStr = booking.createdAt ? new Date(booking.createdAt).toISOString() : "-";
    doc.moveDown();
    doc.fontSize(10).text(`Generated at: ${createdAtStr}`);

    const pdfBuffer = await new Promise((resolve, reject) => {
      const chunks = [];
      doc.on("data", (chunk) => chunks.push(chunk));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);
      doc.end();
    });

    let storedUrl = "";
    try {
      const uploaded = await uploadFile({
        buffer: pdfBuffer,
        originalname: `invoice-${id}.pdf`,
        mimetype: "application/pdf",
      });
      storedUrl = uploaded?.url || "";
      if (storedUrl) {
        booking.invoiceUrl = storedUrl;
        await booking.save();
      }
    } catch (uploadErr) {
      logger.error(`[ERROR] Invoice upload failed: bookingId=${id}`, {
        error: uploadErr?.message || String(uploadErr),
      });
    }

    if (wantsDownload) {
      // Stream generated PDF directly (works even if storage upload failed).
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename=${downloadFilename}`);
      res.end(pdfBuffer);
      return;
    }

    // Default: return JSON with invoiceUrl.
    // If storage upload failed, return a self download URL so the client can still download.
    return sendSuccess(res, 200, "Invoice generated successfully.", {
      invoiceUrl: storedUrl || existingInvoiceUrl || selfDownloadUrl,
    });
  } catch (error) {
    return next(error);
  }
}


async function trackBooking(req, res, next) {
  try {
    if (req.user.role !== "farmer") {
      res.status(403);
      throw new Error("Only farmers can track jobs.");
    }

    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      res.status(400);
      throw new Error("Valid booking id is required.");
    }

    const booking = await Booking.findById(id)
      .select("farmer operator")
      .populate("operator", "location")
      .lean();

    if (!booking) {
      res.status(404);
      throw new Error("Booking not found.");
    }
    if (!booking.farmer || String(booking.farmer) !== String(req.user._id)) {
      res.status(403);
      throw new Error("You can only track your own bookings.");
    }

    const opCoords = booking.operator?.location?.coordinates;
    if (!Array.isArray(opCoords) || opCoords.length < 2) {
      return sendSuccess(res, 200, "Operator location not available yet.", {
        operatorLocation: null,
        distanceKm: null,
        estimatedArrivalTime: null,
        routeDistanceKm: null,
        routeDurationMinutes: null,
      });
    }

    const operatorLongitude = Number(opCoords[0]);
    const operatorLatitude = Number(opCoords[1]);

    // Treat [0,0] as "not available" to prevent fake tracking distances.
    if (!Number.isFinite(operatorLatitude) || !Number.isFinite(operatorLongitude) || (operatorLatitude === 0 && operatorLongitude === 0)) {
      return sendSuccess(res, 200, "Operator location not available yet.", {
        operatorLocation: null,
        distanceKm: null,
        estimatedArrivalTime: null,
        routeDistanceKm: null,
        routeDurationMinutes: null,
      });
    }

    const isValidLat = (n) => Number.isFinite(n) && n >= -90 && n <= 90;
    const isValidLng = (n) => Number.isFinite(n) && n >= -180 && n <= 180;
    const invalidCoordsBody = {
      error: "Invalid coordinates. Latitude must be -90 to 90, longitude -180 to 180.",
    };
    if (!isValidLat(operatorLatitude) || !isValidLng(operatorLongitude)) {
      return res.status(400).json(invalidCoordsBody);
    }

    const farmerCoords = req.user?.location?.coordinates;
    let distanceKm = null;
    let estimatedArrivalTime = null;
    let routeDistanceKm = null;
    let routeDurationMinutes = null;

    if (Array.isArray(farmerCoords) && farmerCoords.length >= 2) {
      const farmerLongitude = Number(farmerCoords[0]);
      const farmerLatitude = Number(farmerCoords[1]);

      // Treat [0,0] as "not available".
      const farmerCoordsValid =
        Number.isFinite(farmerLatitude) &&
        Number.isFinite(farmerLongitude) &&
        !(farmerLatitude === 0 && farmerLongitude === 0);
      if (farmerCoordsValid && (!isValidLat(farmerLatitude) || !isValidLng(farmerLongitude))) {
        return res.status(400).json(invalidCoordsBody);
      }
      if (
        farmerCoordsValid &&
        Number.isFinite(operatorLatitude) &&
        Number.isFinite(operatorLongitude)
      ) {
        distanceKm = round2(haversineKm(farmerLatitude, farmerLongitude, operatorLatitude, operatorLongitude));

        const route = await getDistanceAndETA(
          { lat: farmerLatitude, lng: farmerLongitude },
          { lat: operatorLatitude, lng: operatorLongitude }
        );
        routeDistanceKm = route.distanceKm;
        routeDurationMinutes = route.durationMinutes;
        estimatedArrivalTime = new Date(Date.now() + route.durationMinutes * 60 * 1000).toISOString();
      }
    }

    return sendSuccess(res, 200, "Tracking info fetched.", {
      operatorLocation: {
        latitude: operatorLatitude,
        longitude: operatorLongitude,
      },
      distanceKm,
      estimatedArrivalTime,
      routeDistanceKm,
      routeDurationMinutes,
    });
  } catch (error) {
    return next(error);
  }
}


module.exports = {
  listFarmerBookings,
  listOperatorBookings,
  listMyFarmerBookings,
  listMyOperatorBookings,
  getBookingDetails,
  getBookingInvoice,
  trackBooking,
};
