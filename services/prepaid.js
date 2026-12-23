const axios = require("axios");
const User = require("../models/User");
const BillingEvent = require("../models/BillingEvent");
const base = "https://api.razorpay.com/v1/payment_links";
const options = config => ({ auth: { username: config.keyId, password: config.keySecret }, timeout: 12000, maxRedirects: 0 });
const mode = () => process.env.PAYMENT_MODE || "test";
function expiry(date, months) {
  const end = new Date(date);
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth()+months+1,0);
  end.setUTCDate(Math.min(day,end.getUTCDate()));
  return end;
}
function endpoint(id) {
  if (!/^plink_[a-z0-9]+$/i.test(id)) throw Error("Invalid payment reference");
  return base+"/"+id;
}
async function create(user, plan, months, config) {
  const origin = new URL(process.env.CLIENT_URL.split(",")[0]).origin;
  const amount = months * plan.pricePaise;
  const {data} = await axios.post(base,{
    amount, currency:"INR", accept_partial:false,
    description:"Job Orbit "+plan.id+" for "+months+" month"+(months===1?"":"s")+" (one payment)",
    reference_id:require("node:crypto").randomUUID(),
    notes:{product:"Job Orbit",userId:user.id,months:String(months),plan:plan.id},
    expire_by:Math.floor(Date.now()/1000)+3600,notify:{sms:false,email:false},reminder_enable:false,
    callback_url:origin+"/?orbit_return=1",callback_method:"get"
  },options(config));
  endpoint(data.id);
  if (data.amount!==amount || data.status!=="created" || data.currency!=="INR"
    || !/^https:\/\/(?:rzp\.io|rzp\.in|[a-z0-9.-]+\.razorpay\.com)\//i.test(data.short_url)) throw Error("Invalid payment link");
  return data;
}
async function sync(user,config,cancel=false) {
  const sub = user.subscription;
  if (!sub.months || sub.mode!==mode() || sub.status!=="created" || !sub.linkId) return user;
  const url = endpoint(sub.linkId);
  const {data:link} = cancel ? await axios.post(url+"/cancel",{},options(config)) : await axios.get(url,options(config));
  if (link.id!==sub.linkId || link.amount!==sub.amountPaise || link.currency!=="INR"
    || link.notes?.userId!==user.id || link.notes?.plan!==sub.plan || Number(link.notes?.months)!==sub.months) throw Error("Mismatched payment link");
  const patch={"subscription.updatedAt":new Date()};
  if (link.status==="paid" && link.amount_paid===sub.amountPaise) {
    const charge = link.payments?.find(p=>p.status==="captured" && p.amount===sub.amountPaise);
    const paymentId=charge?.payment_id || charge?.id;
    if (!/^pay_[A-Za-z0-9]+$/.test(paymentId||"")) throw Error("Waiting for captured payment");
    const {data:p}=await axios.get("https://api.razorpay.com/v1/payments/"+paymentId,options(config));
    if(p.id!==paymentId || p.amount!==sub.amountPaise || p.status!=="captured" || p.currency!=="INR" || p.amount_refunded>0 || !p.created_at) throw Error("Unconfirmed charge");
    const end=expiry(p.created_at*1000,sub.months);
    Object.assign(patch,{"subscription.status":"completed","subscription.lastPaymentId":paymentId,
      "subscription.paidThrough":end,"subscription.currentPeriodEnd":end});
    await BillingEvent.updateOne({eventId:"prepaid_"+paymentId},{$setOnInsert:{eventType:"payment_link.paid",subscriptionId:link.id,paymentId}},{upsert:true});
  } else if (["expired","cancelled"].includes(link.status)) {
    patch["subscription.status"]=link.status;
  } else return user;
  return await User.findOneAndUpdate({_id:user._id,"subscription.linkId":link.id,"subscription.mode":mode(),"subscription.status":"created"},
    {$set:patch,$unset:{"subscription.linkUrl":1}},{new:true}).select("subscription") || User.findById(user._id).select("subscription");
}
function startReconciliation(getConfig) {
  let running=false;
  async function sweep(){
    if(running)return;
    running=true;
    try {
      const pending=await User.find({"subscription.status":"created","subscription.mode":mode(),
        "subscription.months":{$in:[1,2]},"subscription.linkId":{$type:"string"}})
        .sort({"subscription.updatedAt":1}).limit(25).select("subscription");
      for(const user of pending){
        try { await sync(user,getConfig()); }
        catch { console.warn("Prepaid confirmation deferred"); }
        await User.updateOne({_id:user._id,"subscription.linkId":user.subscription.linkId,"subscription.status":"created"},
          {$set:{"subscription.updatedAt":new Date()}});
      }
    } finally { running=false; }
  }
  const run=()=>sweep().catch(()=>console.warn("Billing reconciliation deferred"));
  setInterval(run,300000).unref();
  run();
}
module.exports={expiry,create,sync,startReconciliation};
