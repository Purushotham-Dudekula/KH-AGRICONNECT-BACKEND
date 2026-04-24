require("dotenv").config({ path: ".env.test" });

if (String(process.env.NODE_ENV || "").trim().toLowerCase() === "test") {
  if (typeof process.env.ENABLE_METRICS === "undefined") {
    process.env.ENABLE_METRICS = "false";
  }
  if (typeof process.env.DISABLE_METRICS === "undefined") {
    process.env.DISABLE_METRICS = "true";
  }

  const isCI = String(process.env.CI || "").trim().toLowerCase() === "true";
  if (isCI) {
    if (typeof process.env.REDIS_URL === "undefined") {
      process.env.REDIS_URL = "";
    }
    if (typeof process.env.RAZORPAY_KEY_ID === "undefined") {
      process.env.RAZORPAY_KEY_ID = "test_key";
    }
    if (typeof process.env.RAZORPAY_KEY_SECRET === "undefined") {
      process.env.RAZORPAY_KEY_SECRET = "test_secret";
    }
    if (typeof process.env.JWT_SECRET === "undefined") {
      process.env.JWT_SECRET = "test-jwt-secret-for-ci";
    }
    if (typeof process.env.MONGO_URI === "undefined") {
      process.env.MONGO_URI = "";
    }
  }
}
