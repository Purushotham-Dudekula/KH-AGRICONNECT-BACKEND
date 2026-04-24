const mongoose = require('mongoose');
require('dotenv').config({ path: '.env.test' });
const jwt = require('jsonwebtoken');
const User = require('../../src/models/user.model');
const Tractor = require('../../src/models/tractor.model');
const Service = require('../../src/models/service.model');
const Commission = require('../../src/models/commission.model');
const Booking = require('../../src/models/booking.model');
const { invalidateServiceCache } = require('../../src/services/serviceCache.service');

const TEST_DB_NAME = 'kha_test_' + Date.now();

async function connect() {
  const baseUri = String(process.env.MONGO_URI || process.env.MONGODB_URI || '').trim();
  if (!baseUri) {
    throw new Error('Missing test mongo URI. Expected MONGO_URI or MONGODB_URI.');
  }

  await mongoose.connect(baseUri, {
    dbName: TEST_DB_NAME
  });
  try {
    await mongoose.connection.syncIndexes();
  } catch (e) {
    console.warn('syncIndexes warning (continuing tests):', e.message);
  }
  console.warn('Connected to test DB:', TEST_DB_NAME);
}

async function disconnect() {
  try {
    await mongoose.connection.dropDatabase();
    console.warn('Dropped test DB:', TEST_DB_NAME);
  } catch(e) {
    console.warn('Drop DB error (safe to ignore):', e.message);
  }
  await mongoose.disconnect();
}

async function clearCollections() {
  const collections = mongoose.connection.collections;
  await Promise.all(
    Object.values(collections).map(c =>
      c.deleteMany({}).catch((_err) => null)
    )
  );
}

async function resetDatabase() {
  if (mongoose.connection.readyState !== 1) return;
  await mongoose.connection.dropDatabase();
}

async function teardownAllTestResources() {
  await disconnect();
  try {
    const { closeRedis } = require('../../src/services/redis.service');
    await closeRedis();
  } catch (_err) {
    // ignore teardown closeRedis errors
  }
}

async function seedBookingFixtures() {
  invalidateServiceCache();
  const uniq = Date.now();

  await Commission.create({ percentage: 10, active: true });
  await Service.create({
    name: 'Integration Test Service',
    code: 'int_test_svc',
    pricePerAcre: 500,
    pricePerHour: 0,
    isActive: true,
    types: [],
  });

  const operator = await User.create({
    phone: `+9199999${String(uniq).slice(-5)}`,
    role: 'operator',
    verificationStatus: 'approved',
    name: 'Op Test',
    landArea: 0,
  });

  const farmer = await User.create({
    phone: `+9188888${String(uniq).slice(-5)}`,
    role: 'farmer',
    name: 'Farmer Test',
    landArea: 10,
  });

  const tractor = await Tractor.create({
    operatorId: operator._id,
    tractorType: 'medium',
    brand: 'BrandX',
    model: 'ModelY',
    registrationNumber: `REG-INT-${uniq}`,
    machineryTypes: ['int_test_svc'],
    verificationStatus: 'approved',
    isAvailable: true,
  });

  invalidateServiceCache();

  const farmerToken = jwt.sign({ id: String(farmer._id) }, process.env.JWT_SECRET, {
    expiresIn: '1h',
  });

  const operatorToken = jwt.sign({ id: String(operator._id) }, process.env.JWT_SECRET, {
    expiresIn: '1h',
  });

  return { farmer, operator, tractor, farmerToken, operatorToken };
}

function futureBookingDate() {
  const d = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
  return d.toISOString().split('T')[0];
}

async function createPendingBookingForFarmer({ farmerId, operatorId, tractorId }) {
  const bookingDate = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
  return Booking.create({
    farmer: farmerId,
    operator: operatorId,
    tractor: tractorId,
    status: 'pending',
    paymentStatus: 'no_payment',
    landArea: 5,
    serviceType: 'int_test_svc',
    date: bookingDate,
    time: '10:00',
    address: 'Test address',
    baseAmount: 2500,
    gstAmount: 0,
    platformFee: 250,
    totalAmount: 2750,
    estimatedAmount: 2750,
    finalAmount: 2750,
    advanceAmount: 825,
    remainingAmount: 1925,
  });
}

module.exports = {
  connect,
  disconnect,
  clearCollections,
  connectMongoMemory: connect,
  disconnectMongoMemory: disconnect,
  resetDatabase,
  teardownAllTestResources,
  seedBookingFixtures,
  futureBookingDate,
  createPendingBookingForFarmer,
};
