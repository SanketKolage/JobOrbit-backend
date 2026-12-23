const User = require("../models/User");

module.exports = async function requirePro(req, res, next) {
  try {
    const user = await User.findById(req.user.id).select("subscription");
    const periodValid = !user?.subscription?.currentPeriodEnd || user.subscription.currentPeriodEnd > new Date();
    if (user?.subscription?.plan === "pro" && user.subscription.status === "active" && periodValid) return next();
    return res.status(402).json({ success: false, code: "PRO_REQUIRED", message: "This feature requires an active Job Orbit Pro subscription." });
  } catch (error) {
    return next(error);
  }
};
