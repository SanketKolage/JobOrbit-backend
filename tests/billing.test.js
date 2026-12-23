const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const axios = require("axios");
const User = require("../models/User");
const BillingEvent = require("../models/BillingEvent");
const billing = require("../controllers/subscriptionController");

for (const [plan, amount] of [["premium",14900],["pro",24900]]) {
  test(plan + " grants access only for captured charges, extends on renewal and ignores retries", async t => {
    Object.assign(process.env, {
      PAYMENT_MODE:"test", RAZORPAY_KEY_ID:"rzp_test_mock", RAZORPAY_KEY_SECRET:"mock",
      RAZORPAY_WEBHOOK_SECRET:"fixture", ["RAZORPAY_PLAN_ID_"+plan.toUpperCase()]:"plan_"+plan,
      [plan.toUpperCase()+"_PLAN_PRICE_PAISE"]:String(amount)
    });
    const user = new User({subscription:{mode:"test",plan,providerSubscriptionId:"sub_example"}});
    const events = new Set();
    const updates = [];
    t.mock.method(User,"findOne",async () => user);
    t.mock.method(User,"updateOne",async (_,update) => {
      updates.push(update);
      if(update.$max) user.subscription.paidThrough = update.$max["subscription.paidThrough"];
    });
    t.mock.method(BillingEvent,"exists",async ({eventId}) => events.has(eventId));
    t.mock.method(BillingEvent,"create",async ({eventId}) => events.add(eventId));
    const entity = {id:"sub_example",plan_id:"plan_"+plan,status:"active",current_end:Math.floor(Date.now()/1000)+28*86400};
    const payment = {id:"pay_first",amount,currency:"INR",status:"authorized",subscription_id:entity.id};
    t.mock.method(axios,"get",async url => ({data:url.includes("/payments/") ? payment : entity}));
    async function send(eventId,event="subscription.charged",valid=true) {
      const body = Buffer.from(JSON.stringify({event,payload:{subscription:{entity},payment:{entity:payment}}}));
      const signature = crypto.createHmac("sha256","fixture").update(body).digest("hex");
      const res = {code:200,status(code){this.code=code;return this},json(data){return {...data,code:this.code}}};
      return billing.webhook({body,get:key=>key==="x-razorpay-event-id"?eventId:valid?signature:"invalid"},res);
    }
    assert.equal((await send("bad",undefined,false)).code,401);
    assert.equal((await send("activation","subscription.activated")).code,200);
    assert.equal((await send("authorized")).code,409);
    payment.status="captured";
    payment.amount++;
    assert.equal((await send("wrong_amount")).code,409);
    payment.amount--;
    assert.equal(user.subscription.paidThrough,null);
    assert.equal((await send("first")).received,true);
    assert.equal(+user.subscription.paidThrough,entity.current_end*1000);
    assert.equal((await send("first")).duplicate,true);
    entity.current_end+=30*86400;
    payment.id="pay_renewal";
    assert.equal((await send("renewal")).received,true);
    assert.equal(+user.subscription.paidThrough,entity.current_end*1000);
    assert.equal(updates.length,3);
    process.env.PAYMENT_MODE="live";
    assert.equal((await send("sandbox_event")).ignored,true);
  });
}
