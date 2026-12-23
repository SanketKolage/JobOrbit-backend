require("dotenv").config();
const express = require("express");
const cors = require("cors");

const connectDB = require("./config/db");

const resumeRoutes = require("./routes/resumeRoutes");
const jobRoutes = require("./routes/jobRoutes");
const applicationRoutes = require("./routes/applicationRoutes");
const profileRoutes = require("./routes/profileRoutes");
const authRoutes = require("./routes/authRoutes");
const adminRoutes = require("./routes/adminRoutes");
const notificationRoutes = require("./routes/notificationRoutes");
const interviewRoutes = require("./routes/interviewRoutes");
const aiRoutes = require("./routes/aiRoutes");
const subscriptionRoutes = require("./routes/subscriptionRoutes");
const subscriptionController = require("./controllers/subscriptionController");

const app = express();

app.disable("x-powered-by");
app.set("trust proxy", 1);

// ── Middleware ────────────────────────────────────────────────────────────────
const allowedOrigins = (process.env.CLIENT_URL || "http://localhost:5173").split(",").map((value) => value.trim()).filter(Boolean);
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
      const error = new Error("Origin is not allowed by CORS");
      error.status = 403;
      return callback(error);
    },
    credentials: true,
  })
);
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});
// Razorpay requires the untouched request bytes to verify its webhook signature.
app.post("/api/subscription/webhook", express.raw({ type: "application/json", limit: "1mb" }), subscriptionController.webhook);
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true, limit: "2mb" }));
app.use("/api/subscription", subscriptionRoutes);

// ── Static Uploads ────────────────────────────────────────────────────────────
app.use("/uploads", (_req, res) => res.sendStatus(404));

// ── Routes ────────────────────────────────────────────────────────────────────
app.use("/api/auth", authRoutes);
app.use("/api/resume", resumeRoutes);
app.use("/api/jobs", jobRoutes);
app.use("/api/applications", applicationRoutes);
app.use("/api/profile", profileRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/interviews", interviewRoutes);
app.use("/api/ai", aiRoutes);

// ── Health Check ──────────────────────────────────────────────────────────────
app.get("/api/health", (req, res) => {
  const mongoose = require("mongoose");
  const ready = mongoose.connection.readyState === 1;
  res.status(ready ? 200 : 503).json({ status: ready ? "ok" : "not_ready", database: ready ? "connected" : "disconnected", service: "Job Orbit API" });
});

// ── Global Error Handler ──────────────────────────────────────────────────────
app.use((err, req, res, next) => {
  console.error("Unhandled server error:", err?.name);
  res.status(err.status || 500).json({
    success: false,
    message: process.env.NODE_ENV === "production" ? "Request failed. Check the input and retry." : err.message || "Internal Server Error",
    code: err.code || "SERVER_ERROR",
  });
});

const PORT = Number(process.env.PORT) || 5000;
if (require.main === module) {
  const missing = process.env.NODE_ENV === "production"
    ? ["MONGO_URI", "JWT_SECRET", "JWT_REFRESH_SECRET", "CLIENT_URL"].filter((key) => !process.env[key])
    : [];
  const invalidSecrets = process.env.NODE_ENV === "production" && process.env.JWT_SECRET && process.env.JWT_REFRESH_SECRET
    && (process.env.JWT_SECRET.length < 32 || process.env.JWT_REFRESH_SECRET.length < 32 || process.env.JWT_SECRET === process.env.JWT_REFRESH_SECRET);
  if (invalidSecrets) missing.push("distinct JWT secrets of at least 32 characters");
  if (missing.length) {
    console.error(`Missing required production configuration: ${missing.join(", ")}`);
    process.exit(1);
  }
  connectDB().then(() => {
    const server = app.listen(PORT, () => console.log(`Job Orbit API listening on port ${PORT}`));
    if (process.env.ENABLE_JOB_SCHEDULER === "true") require("./services/job/jobAlertScheduler.service").start();
    console.log("Job alert scheduler", process.env.ENABLE_JOB_SCHEDULER === "true" && process.env.RAPIDAPI_KEY ? "enabled" : "disabled");
    subscriptionController.startReconciliation();
    const audit=()=>require("./services/billingReadiness")().catch(()=>console.warn("OrbitBilling check unavailable"));
    audit();
    if (process.env.PAYMENT_MODE==="live") {
      const alerts=require("./services/billingAlerts");
      console.log("OrbitBilling owner alerts enabled",alerts.enabled());
      if (alerts.enabled()) void alerts.notify("confirmation");
      setInterval(audit,60*60*1000).unref();
    }
    require("./services/checkMail")().catch(() => console.warn("Mail test unavailable"));
    const shutdown = () => server.close(() => process.exit(0));
    process.on("SIGTERM", shutdown);
    process.on("SIGINT", shutdown);
  }).catch((error) => {
    console.error("Database startup failed:", error.message);
    process.exit(1);
  });
}

module.exports = { app };
