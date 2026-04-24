const authController = require("./admin.auth.controller");
const bookingController = require("./admin.booking.controller");
const paymentController = require("./admin.payment.controller");
const userController = require("./admin.user.controller");
const tractorController = require("./admin.tractor.controller");

module.exports = {
  ...authController,
  ...bookingController,
  ...paymentController,
  ...userController,
  ...tractorController,
  __testables: {
    parsePagination: authController.__testables.parsePagination,
    adminPublic: authController.__testables.adminPublic,
    shouldIncludeDemandLocations: bookingController.__testables.shouldIncludeDemandLocations,
  },
};
