const test = require("node:test");
const assert = require("node:assert/strict");
const {EventEmitter}=require("node:events");
const mail=require("../services/emailService");
const mongoose=require("mongoose");
const alerts=require("../services/billingAlerts");
const billing=require("../controllers/subscriptionController");
const crypto=require("crypto");
const BillingEvent=require("../models/BillingEvent");

test("Owner alerts are private, live-only, and deduplicated across restarts and concurrent failures", async t=>{
  process.env.PAYMENT_MODE="test";
  process.env.BILLING_ALERT_EMAIL="owner@example.invalid";
  process.env.RAZORPAY_WEBHOOK_SECRET="fixture";
  const messages=[];
  t.mock.method(mail,"configured",()=>true);
  t.mock.method(mail,"sendApplicationEmail",async message=>messages.push(message));
  const state=new Map();
  t.mock.method(mongoose.connection,"collection",()=>({updateOne:async (filter,patch)=>{
    const previous=state.get(filter._id);
    if (previous && !filter.nextAt) return {upsertedCount:0,modifiedCount:0};
    if(previous && previous.nextAt>filter.nextAt.$lte)throw Object.assign(Error(),{code:11000});
    state.set(filter._id,patch.$set||patch.$setOnInsert);
    return {upsertedCount:previous?0:1,modifiedCount:previous?1:0};
  }}));
  assert.equal(await alerts.notify("webhook"),false);
  process.env.PAYMENT_MODE="live";
  await Promise.all([alerts.notify("confirmation"),alerts.notify("confirmation")]);
  assert.equal(messages.length,1);
  await Promise.all([alerts.notify("webhook"),alerts.notify("webhook")]);
  assert.equal(messages.length,2);
  state.get("billing-webhook").nextAt=new Date(0);
  assert.ok(await alerts.notify("webhook"));
  t.mock.method(BillingEvent,"exists",async()=>{throw Error("sensitive payload")});
  const body=Buffer.from('{"event":"subscription.charged"}');
  const signed=crypto.createHmac("sha256","fixture").update(body).digest("hex");
  async function send(signature){
    const res=Object.assign(new EventEmitter(),{status(n){this.statusCode=n;return this},json(){this.writableFinished=true;this.emit("finish");this.emit("close")}});
    await billing.webhook({body,get:key=>key==="x-razorpay-event-id"?"event_1":signature},res);
    await new Promise(r=>setImmediate(r));
    return res.statusCode;
  }
  assert.equal(await send("bad"),401);
  assert.equal(messages.length,3);
  assert.equal(await send(signed),502);
  assert.equal(messages.length,4);
  assert.match(messages.at(-1).subject,/processing/);
  assert.ok(messages.every(m=>m.to==="owner@example.invalid"));
  assert.doesNotMatch(JSON.stringify(messages),/sensitive|fixture|event_1/);
});
