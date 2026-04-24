const mongoose = require("mongoose");
const Booking = require("../../models/booking.model");
const Complaint = require("../../models/complaint.model");
const { sendSuccess } = require("../../utils/apiResponse");
const { logger } = require("../../utils/logger");

function parsePagination(query = {}) {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limitRaw = parseInt(query.limit, 10);
  const limit = Math.min(Math.max(1, Number.isFinite(limitRaw) ? limitRaw : 10), 100);
  const skip = (page - 1) * limit;
  return { page, limit, skip };
}

function shouldIncludeDemandLocations(includeLocations) {
  return includeLocations === true || includeLocations === "true" || includeLocations === "1";
}

async function listBookings(req, res, next) {
  try {
    const { page, limit, skip } = parsePagination(req.query);
    const filter = {};
    const [total, bookings] = await Promise.all([
      Booking.countDocuments(filter),
      Booking.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate("farmer", "name phone role")
        .populate("operator", "name phone role")
        .populate("tractor", "tractorType brand model registrationNumber"),
    ]);
    const totalPages = Math.max(1, Math.ceil(total / limit));
    return sendSuccess(res, 200, "Bookings fetched.", {
      count: total,
      bookings,
      data: bookings,
      total,
      page,
      totalPages,
    });
  } catch (error) {
    return next(error);
  }
}

async function getLiveBookings(req, res, next) {
  try {
    const statuses = ["accepted", "confirmed", "en_route", "in_progress"];

    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limitRaw = parseInt(req.query.limit, 10);
    const limit = Math.min(Math.max(1, Number.isFinite(limitRaw) ? limitRaw : 20), 50);
    const skip = (page - 1) * limit;

    const filter = { status: { $in: statuses } };

    const [total, bookings] = await Promise.all([
      Booking.countDocuments(filter),
      Booking.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate("farmer", "name phone village location")
        .populate("operator", "name phone village location")
        .populate("tractor", "tractorType brand model registrationNumber tractorPhoto isAvailable verificationStatus")
        .lean(),
    ]);

    const pages = Math.max(1, Math.ceil(total / limit));

    const statusToLive = (s) => {
      if (s === "accepted") return "ACCEPTED";
      if (s === "confirmed") return "ON_THE_WAY";
      if (s === "en_route") return "EN_ROUTE";
      if (s === "in_progress") return "STARTED";
      return s;
    };

    const data = bookings.map((b) => ({
      ...b,
      liveStatus: statusToLive(b.status),
      timestamps: {
        createdAt: b.createdAt,
        updatedAt: b.updatedAt,
        respondedAt: b.respondedAt,
        startTime: b.startTime,
        endTime: b.endTime,
      },
      locations: {
        farmer: b.farmer?.location ?? null,
        operator: b.operator?.location ?? null,
      },
    }));

    return sendSuccess(res, 200, "Live bookings fetched.", {
      total,
      page,
      pages,
      data,
    });
  } catch (error) {
    return next(error);
  }
}

async function listComplaints(req, res, next) {
  try {
    const { page, limit, skip } = parsePagination(req.query);
    const filter = {};
    const [total, complaints] = await Promise.all([
      Complaint.countDocuments(filter),
      Complaint.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate("bookingId", "status date time")
        .populate("userId", "name phone role")
        .populate("farmerId", "name phone")
        .populate("operatorId", "name phone"),
    ]);
    const totalPages = Math.max(1, Math.ceil(total / limit));
    return sendSuccess(res, 200, "Complaints fetched.", {
      count: total,
      complaints,
      data: complaints,
      total,
      page,
      totalPages,
    });
  } catch (error) {
    return next(error);
  }
}

async function respondComplaint(req, res, next) {
  try {
    const { id } = req.params;
    const { adminResponse, status } = req.body || {};
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      res.status(400);
      throw new Error("Valid complaint id is required.");
    }
    if (!adminResponse || typeof adminResponse !== "string" || !adminResponse.trim()) {
      res.status(400);
      throw new Error("adminResponse is required.");
    }
    if (!["in_progress", "resolved"].includes(status)) {
      res.status(400);
      throw new Error('status must be "in_progress" or "resolved".');
    }
    const complaint = await Complaint.findByIdAndUpdate(
      id,
      { adminResponse: adminResponse.trim(), status },
      { new: true, runValidators: true }
    );
    if (!complaint) {
      res.status(404);
      throw new Error("Complaint not found.");
    }
    logger.info(`[EVENT] Admin respond complaint: ${complaint._id.toString()}`);
    return sendSuccess(res, 200, "Complaint updated.", { complaint });
  } catch (error) {
    return next(error);
  }
}

async function getAdminDemandAnalytics(req, res, next) {
  try {
    const { startDate, endDate, includeLocations } = req.query || {};

    const match = {};

    if (typeof startDate === "string" && startDate.trim()) {
      const s = new Date(startDate.trim());
      if (Number.isNaN(s.getTime())) {
        res.status(400);
        throw new Error("startDate must be a valid date.");
      }
      match.date = match.date || {};
      match.date.$gte = s;
    }
    if (typeof endDate === "string" && endDate.trim()) {
      const e = new Date(endDate.trim());
      if (Number.isNaN(e.getTime())) {
        res.status(400);
        throw new Error("endDate must be a valid date.");
      }
      match.date = match.date || {};
      match.date.$lte = e;
    }

    const wantLocations = shouldIncludeDemandLocations(includeLocations);

    const pipeline = [
      ...(Object.keys(match).length > 0 ? [{ $match: match }] : []),
      {
        $facet: {
          serviceDemand: [
            { $group: { _id: "$serviceType", count: { $sum: 1 } } },
            { $project: { _id: 0, serviceType: "$_id", count: 1 } },
            { $sort: { count: -1, serviceType: 1 } },
          ],
          monthlyDemand: [
            {
              $group: {
                _id: { $dateToString: { format: "%Y-%m", date: "$date" } },
                totalBookings: { $sum: 1 },
              },
            },
            { $project: { _id: 0, month: "$_id", totalBookings: 1 } },
            { $sort: { month: 1 } },
          ],
          peakHours: [
            { $match: { time: { $type: "string", $ne: "" } } },
            { $group: { _id: "$time", count: { $sum: 1 } } },
            { $project: { _id: 0, time: "$_id", count: 1 } },
            { $sort: { count: -1, time: 1 } },
            { $limit: 20 },
          ],
          ...(wantLocations
            ? {
                topLocations: [
                  {
                    $lookup: {
                      from: "users",
                      localField: "farmer",
                      foreignField: "_id",
                      as: "farmerDoc",
                    },
                  },
                  { $unwind: { path: "$farmerDoc", preserveNullAndEmptyArrays: true } },
                  {
                    $group: {
                      _id: "$farmerDoc.village",
                      count: { $sum: 1 },
                    },
                  },
                  {
                    $project: {
                      _id: 0,
                      village: { $ifNull: ["$_id", ""] },
                      count: 1,
                    },
                  },
                  { $match: { village: { $ne: "" } } },
                  { $sort: { count: -1, village: 1 } },
                  { $limit: 20 },
                ],
              }
            : {}),
        },
      },
    ];

    const agg = await Booking.aggregate(pipeline);
    const row = agg?.[0] || {};

    const totalBookings = Array.isArray(row.serviceDemand)
      ? row.serviceDemand.reduce((sum, r) => sum + (r?.count || 0), 0)
      : 0;
    const topServiceTypes = Array.isArray(row.serviceDemand) ? row.serviceDemand.slice(0, 5) : [];

    const now = new Date();
    const start = new Date(now);
    start.setDate(start.getDate() - 6);
    start.setHours(0, 0, 0, 0);
    const end = new Date(now);
    end.setHours(23, 59, 59, 999);

    const bookingsByDateAgg = await Booking.aggregate([
      {
        $match: {
          date: { $gte: start, $lte: end },
        },
      },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: "$date" } },
          count: { $sum: 1 },
        },
      },
      { $project: { _id: 0, date: "$_id", count: 1 } },
      { $sort: { date: 1 } },
    ]);

    const bookingsByDate = bookingsByDateAgg.map((r) => ({
      date: r.date,
      count: r.count,
    }));

    return sendSuccess(res, 200, "Demand analytics fetched.", {
      serviceDemand: row.serviceDemand || [],
      monthlyDemand: row.monthlyDemand || [],
      peakHours: row.peakHours || [],
      totalBookings,
      topServiceTypes,
      bookingsByDate,
      ...(wantLocations ? { topLocations: row.topLocations || [] } : {}),
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  listBookings,
  getLiveBookings,
  listComplaints,
  respondComplaint,
  getAdminDemandAnalytics,
  __testables: {
    parsePagination,
    shouldIncludeDemandLocations,
  },
};
