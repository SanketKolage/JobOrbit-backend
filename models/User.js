const mongoose = require("mongoose");

const UserSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    password: { type: String, required: true },
    role: {
      type: String,
      enum: ["user", "admin"],
      default: "user",
    },
    resetHash: { type: String, select: false },
    resetExpires: { type: Date, select: false },
    resetSentAt: { type: Date, select: false },
    sessionVersion: { type: Number, default: 0 },
    refreshTokenHash: { type: String, default: null },
    lastLoginAt: { type: Date, default: null },
    subscription: {
      plan: { type: String, enum: ["free", "premium", "pro"], default: "free" },
      status: { type: String, enum: ["inactive", "created", "authenticated", "active", "pending", "paused", "halted", "expired", "cancelled", "completed"], default: "inactive" },
      mode: { type: String, enum: ["test", "live"], default: "test" },
      provider: { type: String, enum: ["razorpay", null], default: null },
      months: { type: Number, enum: [0,1,2], default: 0 },
      linkId: String,
      linkUrl: String,
      amountPaise: Number,
      providerSubscriptionId: { type: String, default: null },
      currentPeriodEnd: { type: Date, default: null },
      paidThrough: { type: Date, default: null },
      lastPaymentId: { type: String, default: null },
      cancelAtPeriodEnd: { type: Boolean, default: false },
      policyVersion: { type: String, default: null },
      termsAcceptedAt: { type: Date, default: null },
      checkoutStartedAt: { type: Date, default: null },
      updatedAt: { type: Date, default: Date.now },
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("User", UserSchema);
