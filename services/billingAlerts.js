const mongoose = require("mongoose");
const mail = require("./emailService");
const reasons = {
  configuration: "The live Razorpay credentials, plan prices or checkout return address need review.",
  webhook: "Check the Job Orbit webhook URL, enabled status, secret and event selection in Razorpay.",
  processing: "Job Orbit could not finish processing a signed event. Review billing logs and Razorpay delivery history before retrying.",
  provider: "Razorpay did not return the expected billing configuration. Check API access and the latest Render logs.",
  confirmation: "Job Orbit billing alerts are configured. This is a one-time delivery check. No payment was requested and no incident was detected."
};

function enabled() {
  return process.env.PAYMENT_MODE === "live" && mail.configured() &&
    /^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(process.env.BILLING_ALERT_EMAIL || "");
}

// Fixed categories only. Never put customer information, provider payloads or credentials into email.
async function notify(kind) {
  if (!enabled() || !Object.hasOwn(reasons, kind)) return false;
  const confirmation = kind === "confirmation";
  const now = new Date();
  const key = "billing-" + kind;
  try {
    const store = mongoose.connection.collection("billing_alerts");
    const filter = confirmation ? {_id:key} : {_id:key, nextAt:{$lte:now}};
    const fields = {lastAttempt:now,nextAt:new Date(now.getTime()+6*3600000)};
    const result = await store.updateOne(filter, confirmation ? {$setOnInsert:fields} : {$set:fields}, {upsert:true});
    if (!result.upsertedCount && (confirmation || !result.modifiedCount)) return false;
    const subject = confirmation ? "Job Orbit billing alerts enabled" : "Job Orbit billing alert - " + kind;
    await mail.sendApplicationEmail({to:process.env.BILLING_ALERT_EMAIL, subject,
      intro:reasons[kind]+"\n\nChecked at "+now.toISOString()+"\nhttps://dashboard.razorpay.com/"});
    console.log("OrbitBilling owner email accepted",kind);
    return true;
  } catch(error) {
    // A duplicate key means another instance already owns this alert window.
    if (error.code!==11000) console.warn("OrbitBilling owner email unavailable",kind);
    return false;
  }
}

function observeSignedResponse(res) {
  if (!enabled() || typeof res.once!=="function") return;
  let handled=false;
  function report() {
    if (handled) return;
    handled=true;
    if (!res.writableFinished || res.statusCode>=400) void notify("processing");
  }
  res.once("finish",report);
  res.once("close",report);
}
module.exports={enabled,notify,observeSignedResponse};
