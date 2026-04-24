/**
 * Jest global teardown: release MongoDB Memory Server and Redis handles.
 */
module.exports = async function globalTeardown() {
  if (global.__MONGO_MEMORY_SERVER__) {
    try {
      await global.__MONGO_MEMORY_SERVER__.stop();
    } catch (error) {
      console.warn("Mongo memory server stop warning:", error?.message || String(error));
    }
    delete global.__MONGO_MEMORY_SERVER__;
  }
  try {
    const { teardownAllTestResources } = require("./helpers/mongoMemoryHarness");
    await teardownAllTestResources();
  } catch (error) {
    console.warn("Global teardown warning:", error?.message || String(error));
  }
};
