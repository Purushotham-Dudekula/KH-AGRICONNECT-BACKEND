const { MongoMemoryReplSet } = require("mongodb-memory-server");

module.exports = async function globalSetup() {
  const useExternal =
    String(process.env.USE_EXTERNAL_TEST_DB || "").trim().toLowerCase() === "true";
  if (useExternal) {
    return;
  }

  const mongod = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: "wiredTiger" },
  });
  const uri = mongod.getUri();

  global.__MONGO_MEMORY_SERVER__ = mongod;
  process.env.MONGO_URI = uri;
  process.env.MONGODB_URI = uri;
};
