const Booking = require("../models/booking.model");
const { logger } = require("../utils/logger");

async function migrateBookingAdvanceAmountField() {
  try {
    const setAdvanceAmountResult = await Booking.updateMany(
      {
        $or: [{ advanceAmount: { $exists: false } }, { advanceAmount: null }],
        advancePayment: { $type: "number" },
      },
      [{ $set: { advanceAmount: "$advancePayment" } }]
    );

    const unsetLegacyFieldResult = await Booking.updateMany(
      { advancePayment: { $exists: true } },
      { $unset: { advancePayment: "" } }
    );

    const copied = Number(setAdvanceAmountResult?.modifiedCount || 0);
    const removed = Number(unsetLegacyFieldResult?.modifiedCount || 0);
    if (copied > 0 || removed > 0) {
      logger.info("Booking advance field migration applied", { copied, removed });
    }
  } catch (error) {
    logger.warn("Booking advance field migration failed", {
      message: error?.message || String(error),
    });
  }
}

module.exports = { migrateBookingAdvanceAmountField };
