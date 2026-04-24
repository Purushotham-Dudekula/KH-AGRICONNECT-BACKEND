const mongoose = require("mongoose");
const Admin = require("../../models/admin.model");
const AdminAuditLog = require("../../models/adminAuditLog.model");
const AdminActivityLog = require("../../models/adminActivityLog.model");
const { sendSuccess } = require("../../utils/apiResponse");
const { logger } = require("../../utils/logger");
const { AppError } = require("../../utils/AppError");
const { logAdminActivity } = require("../../services/adminActivityLog.service");
const { logAuditAction } = require("../../services/auditLog.service");

function parsePagination(query = {}) {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limitRaw = parseInt(query.limit, 10);
  const limit = Math.min(Math.max(1, Number.isFinite(limitRaw) ? limitRaw : 10), 100);
  const skip = (page - 1) * limit;
  return { page, limit, skip };
}

function adminPublic(adminDoc) {
  if (!adminDoc) return null;
  const o = adminDoc.toObject ? adminDoc.toObject() : { ...adminDoc };
  delete o.password;
  return {
    id: o._id,
    name: o.name,
    email: o.email,
    role: o.role,
    isActive: o.isActive,
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
  };
}

async function createAdmin(req, res, next) {
  try {
    const { name, email } = req.body || {};
    if (!name || !String(name).trim()) {
      return next(new AppError("name is required.", 400));
    }
    if (!email || !String(email).trim()) {
      return next(new AppError("email is required.", 400));
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const exists = await Admin.exists({ email: normalizedEmail });
    if (exists) {
      return next(new AppError("Email already registered.", 409));
    }

    const admin = await Admin.create({
      name: String(name).trim(),
      email: normalizedEmail,
      role: "admin",
      isActive: true,
    });

    logger.info(`[EVENT] Admin user created: ${admin._id.toString()}`);
    void logAuditAction(req.admin?._id, "ADMIN_APPROVAL_CREATE_ADMIN");
    void logAdminActivity({
      adminId: req.admin?._id,
      action: "ADMIN_CREATED",
      targetId: admin._id,
      targetType: "admin",
      metadata: { role: admin.role, isActive: Boolean(admin.isActive) },
    });
    return sendSuccess(res, 201, "Admin created successfully", {
      admin: adminPublic(admin),
    });
  } catch (error) {
    if (error.code === 11000) {
      return next(new AppError("Email already registered.", 409));
    }
    return next(error);
  }
}

async function bootstrapSuperAdmin(req, res, next) {
  try {
    const exists = await Admin.exists({});
    if (exists) {
      res.status(409);
      throw new Error("Super admin already initialized");
    }

    const { name, email } = req.body || {};
    if (!name || !String(name).trim()) {
      res.status(400);
      throw new Error("name is required.");
    }
    if (!email || !String(email).trim()) {
      res.status(400);
      throw new Error("email is required.");
    }

    const admin = await Admin.create({
      name: String(name).trim(),
      email: String(email).trim().toLowerCase(),
      role: "super_admin",
      isActive: true,
    });

    logger.info(`[EVENT] Super admin bootstrapped: ${admin._id.toString()}`);
    void logAuditAction(admin._id, "ADMIN_APPROVAL_BOOTSTRAP_SUPER_ADMIN");
    return sendSuccess(res, 201, "Super admin created successfully", {
      admin: adminPublic(admin),
    });
  } catch (error) {
    if (error.code === 11000) {
      res.status(409);
      return next(new Error("Email already registered."));
    }
    return next(error);
  }
}

async function deactivateAdmin(req, res, next) {
  try {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return next(new AppError("Valid admin id is required.", 400));
    }

    const target = await Admin.findById(id);
    if (!target) {
      return next(new AppError("Admin not found.", 404));
    }
    if (target.role === "super_admin") {
      return next(new AppError("Cannot manage super admin.", 403));
    }
    if (target.role !== "admin") {
      return next(new AppError("Only admin accounts can be managed.", 400));
    }
    if (target._id.equals(req.admin._id)) {
      return next(new AppError("Cannot deactivate yourself.", 400));
    }

    const hasExplicitActive = typeof req.body?.active === "boolean";
    target.isActive = hasExplicitActive ? req.body.active : !Boolean(target.isActive);
    await target.save();

    const event = target.isActive ? "activated" : "deactivated";
    logger.info(`[EVENT] Admin ${event}: ${target._id.toString()}`);
    void logAdminActivity({
      adminId: req.admin?._id,
      action: target.isActive ? "ADMIN_ACTIVATED" : "ADMIN_DEACTIVATED",
      targetId: target._id,
      targetType: "admin",
      metadata: { isActive: Boolean(target.isActive) },
    });
    return sendSuccess(res, 200, `Admin ${event}.`, {
      admin: adminPublic(target),
    });
  } catch (error) {
    return next(error);
  }
}

async function listAdmins(_req, res, next) {
  try {
    const { page, limit, skip } = parsePagination(_req.query);
    const total = await Admin.countDocuments({ role: "admin" });
    const admins = await Admin.find({ role: "admin" })
      .select("name email role isActive createdAt")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();
    const totalPages = Math.max(1, Math.ceil(total / limit));

    return sendSuccess(res, 200, "Admins fetched.", {
      admins,
      data: admins,
      count: total,
      total,
      page,
      totalPages,
    });
  } catch (error) {
    return next(error);
  }
}

async function listAdminAuditLogs(req, res, next) {
  try {
    const { page, limit, skip } = parsePagination(req.query);
    const [total, logs] = await Promise.all([
      AdminAuditLog.countDocuments({}),
      AdminAuditLog.find({})
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate("adminId", "name email role")
        .lean(),
    ]);
    const totalPages = Math.max(1, Math.ceil(total / limit));
    return sendSuccess(res, 200, "Admin audit logs fetched.", {
      count: total,
      logs,
      data: logs,
      total,
      page,
      totalPages,
    });
  } catch (error) {
    return next(error);
  }
}

async function listAdminActivity(req, res, next) {
  try {
    const adminId = typeof req.query?.adminId === "string" ? req.query.adminId.trim() : "";
    const action = typeof req.query?.action === "string" ? req.query.action.trim() : "";
    const page = Math.max(1, parseInt(req.query?.page, 10) || 1);
    const limitRaw = parseInt(req.query?.limit, 10);
    const limit = Math.min(Math.max(1, Number.isFinite(limitRaw) ? limitRaw : 20), 100);
    const skip = (page - 1) * limit;

    const filter = {};
    if (adminId) filter.adminId = adminId;
    if (action) filter.action = action;

    const [total, logs] = await Promise.all([
      AdminActivityLog.countDocuments(filter),
      AdminActivityLog.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate("adminId", "name email role")
        .lean(),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / limit));
    return sendSuccess(res, 200, "Admin activity fetched.", {
      count: total,
      logs,
      data: logs,
      total,
      page,
      totalPages,
    });
  } catch (error) {
    return next(error);
  }
}

async function getAdminMe(req, res, next) {
  try {
    const admin = req.admin;
    if (!admin) {
      res.status(401);
      throw new Error("Admin not found.");
    }

    return sendSuccess(res, 200, "Admin profile fetched.", {
      name: admin.name || null,
      email: admin.email || null,
      role: admin.role || null,
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  createAdmin,
  bootstrapSuperAdmin,
  deactivateAdmin,
  listAdmins,
  listAdminAuditLogs,
  listAdminActivity,
  getAdminMe,
  __testables: {
    parsePagination,
    adminPublic,
  },
};
