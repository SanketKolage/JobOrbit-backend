// Read-only inventory. Never emit merchant IDs, URLs or customer details.
const axios = require("axios");
const User = require("../models/User");
module.exports = async function legacyBillingAudit() {
  const open = await User.countDocuments({
    "subscription.mode": "live",
    "subscription.status": { $in: ["created","authenticated","active","pending","paused","halted"] }
  });
  console.log("Legacy billing open local records", open);
  const { RAZORPAY_KEY_ID: username, RAZORPAY_KEY_SECRET: password } = process.env;
  if (!username?.startsWith("rzp_live_") || !password) return;
  const api = axios.create({baseURL:"https://api.razorpay.com/v1/",auth:{username,password},timeout:12000,maxRedirects:0});
  for (const resource of ["subscriptions","payment_links"]) {
    try {
      const {data} = await api.get(resource,{params:{count:100}});
      const items = data.items || data.payment_links;
      if (!Array.isArray(items)) throw Error();
      const ours = items.filter(x => x.notes?.product === "Job Orbit");
      const outstanding = ours.filter(x => !["cancelled","expired","completed","paid"].includes(x.status));
      console.log("Legacy billing",resource,"scanned",items.length,"Job Orbit",ours.length,"outstanding",outstanding.length);
    } catch { console.warn("Legacy billing unavailable",resource); }
  }
};
