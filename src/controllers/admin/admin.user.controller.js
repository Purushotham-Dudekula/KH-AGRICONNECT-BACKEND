const mongoose = require("mongoose");
const User = require("../../models/user.model");
const { hasOperatorDocumentsForApproval } = require("../../utils/verification");
const { cleanUserResponse } = require("../../utils/cleanUserResponse");
const { sendSuccess } = require("../../utils/apiResponse");
const { logger } = require("../../utils/logger");
const { notifyUser } = require("../../services/notification.service");
const { getSecureFileUrl } = require("../../services/storage.service");
const { logAuditAction } = require("../../services/auditLog.service");
const { logAdminActivity } = require("../../services/adminActivityLog.service");
const { logAdminAction } = require("../../services/adminAuditLog.service");
const { invalidateUserAuthCache } = require("../../middleware/auth.middleware");

function parsePagination(query = {}) {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limitRaw = parseInt(query.limit, 10);
  const limit = Math.min(Math.max(1, Number.isFinite(limitRaw) ? limitRaw : 10), 100);
  const skip = (page - 1) * limit;
  return { page, limit, skip };
}

async function verifyOperator(req, res, next) {
  try {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      res.status(400);
      throw new Error("Valid operator id is required.");
    }
    const user = await User.findById(id);
    if (!user || user.role !== "operator") {
      res.status(404);
      throw new Error("Operator not found.");
    }
    if (!hasOperatorDocumentsForApproval(user)) {
      res.status(400);
      throw new Error("Operator does not meet verification requirements.");
    }
    user.verificationStatus = "approved";
    user.aadhaarVerified = true;
    user.licenseVerified = true;
    await user.save();
    logger.info(`[EVENT] Admin verify operator: ${user._id.toString()}`);
    void logAuditAction(req.admin?._id, "ADMIN_APPROVAL_VERIFY_OPERATOR");
    void logAdminActivity({
      adminId: req.admin?._id,
      action: "OPERATOR_APPROVED",
      targetId: user._id,
      targetType: "operator",
      metadata: { verificationStatus: user.verificationStatus },
    });
    return sendSuccess(res, 200, "Operator verified.", { user: cleanUserResponse(user) });
  } catch (error) {
    return next(error);
  }
}

async function rejectOperator(req, res, next) {
  try {
    const { id } = req.params;
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      res.status(400);
      throw new Error("Valid operator id is required.");
    }
    const user = await User.findById(id);
    if (!user || user.role !== "operator") {
      res.status(404);
      throw new Error("Operator not found.");
    }
    user.verificationStatus = "rejected";
    user.aadhaarVerified = false;
    user.licenseVerified = false;
    await user.save();
    logger.info(`[EVENT] Admin reject operator: ${user._id.toString()}`);
    void logAuditAction(req.admin?._id, "ADMIN_APPROVAL_REJECT_OPERATOR");
    void logAdminActivity({
      adminId: req.admin?._id,
      action: "OPERATOR_REJECTED",
      targetId: user._id,
      targetType: "operator",
      metadata: { verificationStatus: user.verificationStatus },
    });
    return sendSuccess(res, 200, "Operator rejected.", {
      reason: reason || null,
      user: cleanUserResponse(user),
    });
  } catch (error) {
    return next(error);
  }
}

async function listUsers(req, res, next) {
  try {
    const { page, limit, skip } = parsePagination(req.query);
    const filter = {};
    const [total, users] = await Promise.all([
      User.countDocuments(filter),
      User.find(filter).select("-otp -otpExpiry").sort({ createdAt: -1 }).skip(skip).limit(limit),
    ]);
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const mapped = users.map(cleanUserResponse);
    return sendSuccess(res, 200, "Users fetched.", {
      count: total,
      users: mapped,
      data: mapped,
      total,
      page,
      totalPages,
    });
  } catch (error) {
    return next(error);
  }
}

async function blockUser(req, res, next) {
  try {
    const { id } = req.params;
    const { isBlocked = true } = req.body || {};
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      res.status(400);
      throw new Error("Valid user id is required.");
    }
    const target = await User.findById(id).select("role");
    if (!target) {
      res.status(404);
      throw new Error("User not found.");
    }
    if (!["farmer", "operator"].includes(target.role)) {
      res.status(400);
      throw new Error("Only farmer or operator accounts can be blocked.");
    }

    const desired = Boolean(isBlocked);
    let user = await User.findOneAndUpdate(
      { _id: id, isBlocked: { $ne: desired } },
      { $set: { isBlocked: desired } },
      { new: true, runValidators: true }
    ).select("-otp -otpExpiry");
    if (!user) {
      user = await User.findById(id).select("-otp -otpExpiry");
      if (!user) {
        res.status(404);
        throw new Error("User not found.");
      }
    }
    logger.info(`[EVENT] Admin block user: ${user._id.toString()} isBlocked=${user.isBlocked}`);
    await invalidateUserAuthCache(user._id);
    await logAdminAction(req.admin?._id, user.isBlocked ? "BLOCK_USER" : "UNBLOCK_USER", user._id, {
      isBlocked: user.isBlocked,
    });
    return sendSuccess(res, 200, "User block status updated.", {
      user: cleanUserResponse(user),
    });
  } catch (error) {
    return next(error);
  }
}

async function getSecureOperatorDocument(req, res, next) {
  try {
    const { id, type } = req.params || {};
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      res.status(400);
      throw new Error("Valid operator id is required.");
    }

    const docType = typeof type === "string" ? type.trim().toLowerCase() : "";
    if (!["aadhaar", "license"].includes(docType)) {
      res.status(400);
      throw new Error('Invalid document type. Use "aadhaar" or "license".');
    }

    const user = await User.findById(id);
    if (!user || user.role !== "operator") {
      res.status(404);
      throw new Error("Operator not found.");
    }

    const documentUrl =
      docType === "aadhaar"
        ? String(user.aadhaarDocument || "").trim()
        : String(user.drivingLicenseDocument || "").trim();

    if (!documentUrl) {
      res.status(404);
      throw new Error("Document not found.");
    }

    const url = await getSecureFileUrl(documentUrl);
    return res.status(200).json({ success: true, url });
  } catch (error) {
    return next(error);
  }
}

async function verifyOperatorDocuments(req, res, next) {
  try {
    const { id } = req.params || {};
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      res.status(400);
      throw new Error("Valid operator id is required.");
    }

    const aadhaarStatus =
      typeof req.body?.aadhaarStatus === "string" ? req.body.aadhaarStatus.trim().toLowerCase() : "";
    const licenseStatus =
      typeof req.body?.licenseStatus === "string" ? req.body.licenseStatus.trim().toLowerCase() : "";
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";

    const valid = ["approved", "rejected"];
    if (!valid.includes(aadhaarStatus) || !valid.includes(licenseStatus)) {
      res.status(400);
      throw new Error('aadhaarStatus and licenseStatus must be "approved" or "rejected".');
    }

    const user = await User.findById(id);
    if (!user || user.role !== "operator") {
      res.status(404);
      throw new Error("Operator not found.");
    }

    user.aadhaarVerified = aadhaarStatus === "approved";
    user.licenseVerified = licenseStatus === "approved";

    if (user.aadhaarVerified && user.licenseVerified) {
      user.verificationStatus = "approved";
    } else if (aadhaarStatus === "rejected" || licenseStatus === "rejected") {
      user.verificationStatus = "rejected";
    } else {
      user.verificationStatus = "pending";
    }

    await user.save();

    try {
      if (user.verificationStatus === "rejected") {
        await notifyUser({
          req,
          app: null,
          userId: user._id,
          title: "Document Rejected",
          message: reason || "Please re-upload valid documents",
          type: "alert",
        });
      } else if (user.verificationStatus === "approved") {
        await notifyUser({
          req,
          app: null,
          userId: user._id,
          title: "Verification Approved",
          message: "Your documents are verified",
          type: "alert",
        });
      }
    } catch {
      // Non-blocking: verification should succeed even if notification fails.
    }

    void logAdminActivity({
      adminId: req.admin?._id,
      action: "OPERATOR_DOCUMENTS_VERIFIED",
      targetId: user._id,
      targetType: "operator",
      metadata: {
        aadhaarVerified: Boolean(user.aadhaarVerified),
        licenseVerified: Boolean(user.licenseVerified),
        verificationStatus: user.verificationStatus,
      },
    });
    return sendSuccess(res, 200, "Operator documents verification updated.", {
      operatorId: user._id,
      aadhaarVerified: user.aadhaarVerified,
      licenseVerified: user.licenseVerified,
      verificationStatus: user.verificationStatus,
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  verifyOperator,
  rejectOperator,
  listUsers,
  blockUser,
  getSecureOperatorDocument,
  verifyOperatorDocuments,
};
