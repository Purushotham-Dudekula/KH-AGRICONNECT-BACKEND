/**
 * Per test file: release DB/Redis handles so Jest can exit without --forceExit.
 */
const mongoose = require("mongoose");

// Keep this aligned with `jest.config.js` (testTimeout: 120000).
// GitHub Actions runners are slower; 30s can cause flaky timeouts.
jest.setTimeout(120000);

// Track timers created by app code so Jest can exit cleanly.
// Some code paths schedule background timeouts/intervals that would otherwise
// keep the event loop alive after tests finish.
const timerHandles = new Set();
let originalSetTimeout;
let originalSetInterval;
let originalSetImmediate;

let consoleLogSpy;
let consoleInfoSpy;
let consoleWarnSpy;
beforeAll(() => {
  if (String(process.env.NODE_ENV || "").trim().toLowerCase() === "test") {
    consoleLogSpy = jest.spyOn(console, "log").mockImplementation(() => {});
    consoleInfoSpy = jest.spyOn(console, "info").mockImplementation(() => {});
    consoleWarnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
  }

  if (!global.__TIMER_TRACKING_INSTALLED__) {
    global.__TIMER_TRACKING_INSTALLED__ = true;
    originalSetTimeout = global.setTimeout;
    originalSetInterval = global.setInterval;
    originalSetImmediate = global.setImmediate;

    global.setTimeout = (...args) => {
      const h = originalSetTimeout(...args);
      timerHandles.add(h);
      return h;
    };
    global.setInterval = (...args) => {
      const h = originalSetInterval(...args);
      timerHandles.add(h);
      return h;
    };
    global.setImmediate = (...args) => {
      const h = originalSetImmediate(...args);
      timerHandles.add(h);
      return h;
    };
  }
});

afterAll(async () => {
  for (const h of timerHandles) {
    try {
      clearTimeout(h);
      clearInterval(h);
      clearImmediate(h);
    } catch {
      // ignore
    }
  }
  timerHandles.clear();

  try {
    const { closeRedis } = require("../src/services/redis.service");
    await closeRedis();
  } catch {
    // ignore
  }
  try {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  } catch {
    // ignore
  }
  consoleLogSpy?.mockRestore();
  consoleInfoSpy?.mockRestore();
  consoleWarnSpy?.mockRestore();
});
