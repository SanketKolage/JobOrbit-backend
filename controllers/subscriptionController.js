const prepaid = require("../services/prepaid");
const crypto = require("crypto");
const axios = require("axios");
const User = require("../models/User");
const BillingEvent = require("../models/BillingEvent");

const mode = () => process.env.PAYMENT_MODE || "test";
const cycles = () => Number(process.env.PRO_BILLING_CYCLES || 120);
const POLICY_VERSION = "2026-12-23-v2";
const CONFIG = {
  premium: { name: "Job Orbit Premium", priceEnv: "PREMIUM_PLAN_PRICE_PAISE", planEnv: "RAZORPAY_PLAN_ID_PREMIUM" },
  pro: { name: "Job Orbit Pro", priceEnv: "PRO_PLAN_PRICE_PAISE", planEnv: "RAZORPAY_PLAN_ID_PRO" },
};
const SUB_ID = /^sub_[A-Za-z0-9]{1,120}$/;
const PAY_ID = /^pay_[A-Za-z0-9]{1,120}$/;

function planDetails(id) {
  const config = CONFIG[id];
  const pricePaise = Number(process.env[config.priceEnv]);
  const planId = String(process.env[config.planEnv] || "").trim();
  if (!Number.isSafeInteger(pricePaise) || pricePaise <= 0 || !/^plan_[A-Za-z0-9]{1,120}$/.test(planId)) return null;
  return { id, name: process.env[`${id.toUpperCase()}_PLAN_NAME`] || config.name, pricePaise, planId };
}

function razorpayConfig() {
  const mode = String(process.env.PAYMENT_MODE || "test").toLowerCase();
  const keyId = process.env.RAZORPAY_KEY_ID || "";
  const keySecret = process.env.RAZORPAY_KEY_SECRET || "";
  const expectedPrefix = mode === "live" ? "rzp_live_" : mode === "test" ? "rzp_test_" : "";
  if (!expectedPrefix || !keyId.startsWith(expectedPrefix) || !keySecret) {
    const error = new Error("Razorpay billing mode and credentials are not configured together.");
    error.status = 503;
    throw error;
  }
  return { keyId, keySecret };
}

async function verifyProviderPlan(details, config) {
  const { data } = await axios.get(`https://api.razorpay.com/v1/plans/${encodeURIComponent(details.planId)}`, {
    auth: { username: config.keyId, password: config.keySecret }, timeout: 12000,
  });
  if (data?.id !== details.planId || data?.period !== "monthly" || data?.interval !== 1
      || data?.item?.amount !== details.pricePaise || data?.item?.currency !== "INR") {
    const error = new Error("The configured Razorpay plan must be monthly and match the advertised INR price.");
    error.status = 503;
    throw error;
  }
}

function ready() {
  try { return Boolean(razorpayConfig() && process.env.RAZORPAY_WEBHOOK_SECRET); }
  catch { return false; }
}

// No merchant approval for Job Orbit. Keep checkout confined to automated tests.
const sandboxOnly = () => process.env.NODE_ENV === "test" && mode() === "test";

exports.getPlans = (_req, res) => {
  const plans = [{ id: "free", name: "Free", price: 0, currency: "INR", interval: "month" }];
  for (const id of Object.keys(CONFIG)) {
    const details = planDetails(id);
    const pricePaise = Number(process.env[CONFIG[id].priceEnv]);
    if (Number.isSafeInteger(pricePaise) && pricePaise > 0) {
      plans.push({ id, name: process.env[`${id.toUpperCase()}_PLAN_NAME`] || CONFIG[id].name,
        price: pricePaise / 100, currency: "INR", interval: "month", checkoutAvailable: sandboxOnly() && Boolean(details) && ready() });
    }
  }
  return res.json({ success: true, policyVersion: POLICY_VERSION, maxMonthlyCharges:cycles(), mode: process.env.PAYMENT_MODE || "test", plans });
};

exports.getSubscription = async (req, res) => {
  let user = await User.findById(req.user.id).select("subscription");
  if (user?.subscription.linkId && user.subscription.status === "created" && user.subscription.mode === mode()) {
    try { user = await prepaid.sync(user,razorpayConfig()); }
    catch { return res.status(503).json({message:"Payment confirmation is delayed. Refresh status before paying again."}); }
  }
  if (!user) return res.status(404).json({ success: false, message: "User not found" });
  user.subscription.linkUrl = undefined;
  return res.json({ success: true, subscription: user.subscription.mode === mode() ? user.subscription : {plan:"free",status:"inactive"} });
};

exports.createCheckout = async (req, res) => {
  if (!sandboxOnly()) return res.status(403).json({ success: false, message: "New purchases are paused. You can continue using the free plan." });
  let claimAt;
  try {
    const planId = req.body?.plan;
    const months = req.body?.months;
    if (![0,1,2].includes(months)) return res.status(422).json({message:"Choose a billing duration."});
    if (typeof planId !== "string" || !Object.hasOwn(CONFIG, planId)) return res.status(422).json({ success: false, message: "Choose a valid monthly plan." });
    if (req.body?.acceptedTerms !== true || req.body?.policyVersion !== POLICY_VERSION) {
      return res.status(422).json({ success: false, message: "Accept the selected billing terms first." });
    }
    const config = razorpayConfig();
    const plan = planDetails(planId);
    if (!plan || !ready()) return res.status(503).json({ success: false, message: "This monthly plan is not configured yet." });

    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ success: false, message: "User not found" });
    if (!months && (!Number.isSafeInteger(cycles()) || cycles()<1 || cycles()>120)) {
      return res.status(503).json({message:"Monthly renewal is unavailable. Choose a prepaid plan."});
    }
    if (!months) await verifyProviderPlan(plan, config);
    const migrating = mode() === "live" && user.subscription.mode === "test";
    if (!migrating && user.subscription.mode !== mode()) return res.status(409).json({ message:"Billing environment changed." });
    const paidThrough = migrating ? null : user.subscription?.paidThrough;
    if (paidThrough && paidThrough > new Date()) {
      return res.status(409).json({ success: false, message: "Your current paid subscription period has not ended." });
    }
    if (!migrating && user.subscription.status === "created" && user.subscription.linkId) {
      if (user.subscription.plan !== planId || months !== user.subscription.months || user.subscription.amountPaise !== months*plan.pricePaise)
        return res.status(409).json({message:"Finish or cancel the existing checkout first."});
      const current = await prepaid.sync(user,config);
      if (current.subscription.status !== "created") return res.status(409).json({message:"Payment status changed. Refresh billing."});
      return res.json({success:true,paymentUrl:current.subscription.linkUrl});
    }
    if (!migrating && user.subscription?.status === "created" && user.subscription?.providerSubscriptionId) {
      if (months) return res.status(409).json({message:"Cancel the pending monthly subscription first."});
      if (user.subscription.plan !== planId || user.subscription.policyVersion !== POLICY_VERSION) return res.status(409).json({ success: false, message: "A subscription checkout is already pending." });
      const { data: pending } = await axios.get("https://api.razorpay.com/v1/subscriptions/" + encodeURIComponent(user.subscription.providerSubscriptionId),
        { auth: { username: config.keyId, password: config.keySecret }, timeout: 8000 });
      if (pending.status !== "created" || pending.plan_id !== plan.planId) return res.status(409).json({ message: "Refresh your subscription status before retrying." });
      return res.status(200).json({ success: true, keyId: config.keyId, subscriptionId: user.subscription.providerSubscriptionId, name: user.name, email: user.email });
    }
    if (user.subscription?.checkoutStartedAt && Date.now() - new Date(user.subscription.checkoutStartedAt).getTime() < 60000) {
      return res.status(409).json({ success: false, message: "Subscription setup is already in progress. Refresh billing status shortly." });
    }

    claimAt = new Date();
    const claimFilter = {
      _id: user._id,
      "subscription.status": { $in: [null, "inactive", "cancelled", "completed", "expired"] },
      "subscription.checkoutStartedAt": user.subscription?.checkoutStartedAt || null,
      "subscription.providerSubscriptionId":user.subscription.providerSubscriptionId || null,
      "subscription.linkId":user.subscription.linkId || null,
    };
    if (user.subscription?.status === "created" && !user.subscription.providerSubscriptionId && user.subscription.checkoutStartedAt) {
      claimFilter["subscription.status"] = "created";
      claimFilter["subscription.providerSubscriptionId"] = null;
    }
    if (migrating) {
      delete claimFilter["subscription.status"];
      claimFilter["subscription.mode"] = { $in: [null, "test"] };
    }
    const claim = await User.findOneAndUpdate(
      claimFilter,
      { $set: {
        "subscription.months":months,"subscription.linkId":null,"subscription.linkUrl":null,"subscription.amountPaise":months*plan.pricePaise,
        "subscription.mode": mode(), "subscription.paidThrough": null, "subscription.currentPeriodEnd": null,
        "subscription.lastPaymentId": null, "subscription.plan": planId, "subscription.status": "created", "subscription.provider": "razorpay",
        "subscription.providerSubscriptionId": null, "subscription.checkoutStartedAt": claimAt,
        "subscription.policyVersion": POLICY_VERSION, "subscription.termsAcceptedAt": claimAt,
        "subscription.cancelAtPeriodEnd": false,
      } },
      { new: true }
    );
    if (!claim) return res.status(409).json({ success: false, message: "A subscription request is already in progress. Refresh billing status." });

    if (months) {
      const link = await prepaid.create(user,plan,months,config);
      const result = await User.updateOne({_id:user._id,"subscription.checkoutStartedAt":claimAt},
        {$set:{"subscription.linkId":link.id,"subscription.linkUrl":link.short_url,"subscription.checkoutStartedAt":null}});
      if (!result.matchedCount) return res.status(409).json({message:"Checkout changed. Refresh billing."});
      return res.status(201).json({success:true,paymentUrl:link.short_url});
    }
    const { data } = await axios.post("https://api.razorpay.com/v1/subscriptions", {
      plan_id: plan.planId,
      total_count: cycles(),
      quantity: 1,
      customer_notify: true,
      notes: { userId: String(user._id), product: "Job Orbit", plan: planId, policyVersion: POLICY_VERSION },
    }, { auth: { username: config.keyId, password: config.keySecret }, timeout: 15000 });
    if (!SUB_ID.test(data?.id || "") || data.plan_id !== plan.planId || data.status !== "created") {
      await User.updateOne({ _id: user._id, "subscription.checkoutStartedAt": claimAt }, { $set: { "subscription.status": "inactive", "subscription.checkoutStartedAt": null } });
      return res.status(502).json({ success: false, message: "Razorpay returned an unexpected subscription." });
    }
    const saved = await User.findOneAndUpdate(
      { _id: user._id, "subscription.checkoutStartedAt": claimAt },
      { $set: { "subscription.providerSubscriptionId": data.id, "subscription.status": data.status, "subscription.checkoutStartedAt": null, "subscription.updatedAt": new Date() } },
      { new: true }
    );
    if (!saved) return res.status(409).json({ success: false, message: "Subscription setup changed. Check billing status before retrying." });
    return res.status(201).json({ success: true, keyId: config.keyId, subscriptionId: data.id, name: user.name, email: user.email });
  } catch (error) {
    if (claimAt) await User.updateOne({ _id: req.user.id, "subscription.checkoutStartedAt": claimAt }, { $set: { "subscription.status": "inactive", "subscription.checkoutStartedAt": null } }).catch(() => {});
    const status = error.status || error.response?.status || 502;
    return res.status(status).json({ success: false, message: "Could not start checkout. Refresh billing before retrying." });
  }
};

exports.verifyCheckout = async (req, res) => {
  try {
    const { razorpay_payment_id: paymentId, razorpay_subscription_id: subscriptionId, razorpay_signature: signature } = req.body || {};
    const user = await User.findById(req.user.id);
    if (!user || user.subscription.mode !== mode() || !PAY_ID.test(paymentId || "") || !SUB_ID.test(subscriptionId || "") || !/^[a-f0-9]{64}$/i.test(signature || "")
        || user.subscription?.providerSubscriptionId !== subscriptionId) {
      return res.status(400).json({ success: false, message: "Invalid subscription verification details." });
    }
    const { keySecret } = razorpayConfig();
    const expected = crypto.createHmac("sha256", keySecret).update(`${paymentId}|${subscriptionId}`).digest("hex");
    const a = Buffer.from(expected); const b = Buffer.from(signature);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(400).json({ success: false, message: "Payment signature verification failed." });
    // A Checkout callback is only an authorization signal. Access waits for a verified captured charge webhook.
    return res.json({ success: true, message: "Authorization received. Your plan activates after Razorpay confirms a captured subscription charge." });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message || "Verification failed." });
  }
};

exports.cancelSubscription = async (req, res) => {
  try {
    const config = razorpayConfig();
    const user = await User.findById(req.user.id);
    if(user?.subscription.linkId && user.subscription.mode === mode() && user.subscription.status==="created") {
      const current=await prepaid.sync(user,config,true);
      if(current.subscription.status!=="cancelled") return res.status(409).json({message:"Refresh billing to check your payment."});
      return res.json({success:true,message:"Pending checkout cancelled."});
    }
    const id = user?.subscription?.providerSubscriptionId;
    if (!id || user.subscription.mode !== mode()) return res.status(404).json({ success: false, message: "No Razorpay subscription was found." });
    if (["cancelled", "completed"].includes(user.subscription.status) || user.subscription.cancelAtPeriodEnd) {
      return res.json({ success: true, message: "Future renewal is already stopped. Your paid access remains through its recorded expiry." });
    }
    const cancelAtCycleEnd = Boolean(user.subscription.paidThrough > new Date() && user.subscription.status === "active");
    await axios.post(`https://api.razorpay.com/v1/subscriptions/${encodeURIComponent(id)}/cancel`, {
      cancel_at_cycle_end: cancelAtCycleEnd,
    }, { auth: { username: config.keyId, password: config.keySecret }, timeout: 15000 });
    const patch = {
      "subscription.cancelAtPeriodEnd": cancelAtCycleEnd,
      "subscription.updatedAt": new Date(),
      ...(!cancelAtCycleEnd ? { "subscription.status": "cancelled" } : {}),
    };
    await User.updateOne({ _id: user._id, "subscription.providerSubscriptionId": id }, { $set: patch });
    return res.json({ success: true, message: cancelAtCycleEnd ? "Renewal cancellation requested. Access remains active until the paid period ends." : "Subscription cancelled. Any paid access continues until expiry." });
  } catch (error) {
    return res.status(error.status || error.response?.status || 502).json({ success: false, message: error.status ? error.message : "Could not cancel subscription." });
  }
};

exports.webhook = async (req, res) => {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  const signature = req.get("x-razorpay-signature");
  const eventId = req.get("x-razorpay-event-id");
  if (!secret || !Buffer.isBuffer(req.body) || !signature || !/^[A-Za-z0-9_-]{1,160}$/.test(eventId || "")) {
    return res.status(400).json({ success: false, message: "Invalid webhook configuration or payload." });
  }
  const expected = crypto.createHmac("sha256", secret).update(req.body).digest("hex");
  const a = Buffer.from(expected); const b = Buffer.from(signature);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    console.warn("OrbitBilling webhook signature rejected");
    return res.status(401).json({ success: false, message: "Invalid webhook signature." });
  }
  require("../services/billingAlerts").observeSignedResponse(res);
  try {
    const event = JSON.parse(req.body.toString("utf8"));
    if (await BillingEvent.exists({ eventId })) return res.json({ received: true, duplicate: true });
    if (["payment_link.paid","payment_link.cancelled","payment_link.expired"].includes(event.event)) {
      const linkId=event.payload?.payment_link?.entity?.id;
      if (typeof linkId!=="string" || !/^plink_[a-zA-Z0-9]+$/.test(linkId)) return res.status(400).json({received:false});
      const account=await User.findOne({"subscription.linkId":linkId,"subscription.mode":mode()});
      if (account) {
        const current=await prepaid.sync(account,razorpayConfig());
        if (current.subscription.status==="created") return res.status(503).json({received:false});
      }
      return res.json({received:true});
    }
    const entity = event.payload?.subscription?.entity;
    const payment = event.payload?.payment?.entity;
    const subscriptionId = entity?.id || payment?.subscription_id;
    const statusMap = {
      "subscription.activated": "active", "subscription.charged": "active",
      "subscription.authenticated": "authenticated", "subscription.pending": "pending",
      "subscription.halted": "halted", "subscription.cancelled": "cancelled", "subscription.completed": "completed",
      "subscription.expired": "expired", "subscription.paused": "paused", "subscription.resumed": "active",
    };
    const status = Object.hasOwn(statusMap, event.event) && statusMap[event.event];
    if (!status || !SUB_ID.test(subscriptionId || "")) return res.json({ received: true, ignored: true });
    const user = await User.findOne({ "subscription.providerSubscriptionId": subscriptionId });
    if (!user || user.subscription.mode !== mode()) return res.json({ received: true, ignored: true });

    const config = razorpayConfig();
    const plan = planDetails(user.subscription.plan);
    if (!plan || !ready()) return res.status(503).json({ success: false, message: "Subscription plan configuration is missing." });
    const { data: liveSubscription } = await axios.get(`https://api.razorpay.com/v1/subscriptions/${encodeURIComponent(subscriptionId)}`, {
      auth: { username: config.keyId, password: config.keySecret }, timeout: 12000,
    });
    if (liveSubscription?.id !== subscriptionId || liveSubscription?.plan_id !== plan.planId) {
      return res.status(409).json({ success: false, message: "Razorpay subscription does not match the account plan." });
    }
    let paidThrough = user.subscription.paidThrough || null;
    let paymentId = user.subscription.lastPaymentId || null;
    if (event.event === "subscription.charged") {
      const paymentIdFromEvent = payment?.id;
      if (!PAY_ID.test(paymentIdFromEvent || "")) return res.status(400).json({ success: false, message: "Invalid subscription charge ID." });
      const { data: verifiedPayment } = await axios.get(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentIdFromEvent)}`, {
        auth: { username: config.keyId, password: config.keySecret }, timeout: 12000,
      });
      if (verifiedPayment?.id !== paymentIdFromEvent || (verifiedPayment.subscription_id && verifiedPayment.subscription_id !== subscriptionId)
          || entity?.id !== subscriptionId || entity.plan_id !== plan.planId || verifiedPayment.amount_refunded > 0
          || verifiedPayment?.status !== "captured" || verifiedPayment?.amount !== plan.pricePaise || verifiedPayment?.currency !== "INR") {
        return res.status(409).json({ success: false, message: "Captured charge does not match the configured subscription." });
      }
      const cycleEnd = Number(entity?.current_end);
      if (!Number.isSafeInteger(cycleEnd) || cycleEnd <= 0 || cycleEnd > Math.floor(Date.now() / 1000) + 62 * 86400) {
        return res.status(400).json({ success: false, message: "Invalid subscription cycle end." });
      }
      const incomingEnd = new Date(cycleEnd * 1000);
      if (!paidThrough || incomingEnd > paidThrough) paidThrough = incomingEnd;
      paymentId = paymentIdFromEvent;
    }
    const currentStatus = liveSubscription.status;
    if (!User.schema.path("subscription.status").enumValues.includes(currentStatus)) {
      return res.status(503).json({ message: "Unknown subscription status." });
    }
    const update = { $set: { "subscription.status": currentStatus, "subscription.updatedAt": new Date() } };
    if (event.event === "subscription.charged") {
      update.$max = { "subscription.paidThrough": paidThrough, "subscription.currentPeriodEnd": paidThrough };
      update.$set["subscription.lastPaymentId"] = paymentId;
    }
    const filter = { _id: user._id, "subscription.providerSubscriptionId": subscriptionId };
    if (event.event === "subscription.charged") {
      filter.$or = [{"subscription.paidThrough":null},{"subscription.paidThrough":{$lt:new Date(entity.current_end*1000)}}];
    }
    await User.updateOne(filter, update);
    await BillingEvent.create({ eventId, eventType: event.event, subscriptionId, paymentId });
    return res.json({ received: true });
  } catch (error) {
    if (error.code === 11000) return res.json({ received: true, duplicate: true });
    return res.status(error.status || error.response?.status || 502).json({ success: false, message: error.status ? error.message : "Webhook reconciliation failed. Razorpay can retry this event." });
  }
};

exports.startReconciliation=()=>prepaid.startReconciliation(razorpayConfig);
exports.POLICY_VERSION = POLICY_VERSION;
