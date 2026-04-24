const createControllers = require("./booking.create.controller");
const lifecycleControllers = require("./booking.lifecycle.controller");
const paymentControllers = require("./booking.payment.controller");
const cancelControllers = require("./booking.cancel.controller");
const queryControllers = require("./booking.query.controller");
const {
  isPaidLikePaymentStatus,
  assertBookingTransition,
  assertNotActionBlocked,
  assertPaymentNotTerminal,
  assertStatus,
  assertPaymentStatus,
  withStatusMessage,
  isFarmerActiveBookingDuplicateKey,
  isMachineSlotBookingDuplicateKey,
  parsePagination,
} = require("./_shared");

module.exports = {
  ...createControllers,
  ...lifecycleControllers,
  ...paymentControllers,
  ...cancelControllers,
  ...queryControllers,
  __testables: {
    isPaidLikePaymentStatus,
    assertBookingTransition,
    assertNotActionBlocked,
    assertPaymentNotTerminal,
    assertStatus,
    assertPaymentStatus,
    withStatusMessage,
    isFarmerActiveBookingDuplicateKey,
    isMachineSlotBookingDuplicateKey,
    parsePagination,
  },
};
