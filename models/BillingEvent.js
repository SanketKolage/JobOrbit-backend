const mongoose = require("mongoose");

const BillingEventSchema = new mongoose.Schema({
  eventId: { type: String, required: true, unique: true, index: true },
  eventType: { type: String, required: true },
  subscriptionId: { type: String, default: null },
  paymentId: { type: String, default: null },
  processedAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model("BillingEvent", BillingEventSchema);
