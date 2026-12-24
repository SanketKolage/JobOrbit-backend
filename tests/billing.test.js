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

test("Live checkout blocks all durations and both plans before any provider or account access",async t=>{
  Object.assign(process.env,{PAYMENT_MODE:"live",RAZORPAY_KEY_ID:"rzp_live_mock",RAZORPAY_KEY_SECRET:"fixture",RAZORPAY_WEBHOOK_SECRET:"fixture2",RAZORPAY_PLAN_ID_PRO:"plan_pro",PRO_PLAN_PRICE_PAISE:"24900",RAZORPAY_PLAN_ID_PREMIUM:"plan_premium",PREMIUM_PLAN_PRICE_PAISE:"14900"});
  const res={status(code){this.code=code;return this},json(data){return data}};
  const plans=billing.getPlans({},res).plans;
  assert.equal(plans.length,3);
  assert.ok(plans.every(p=>!p.checkoutAvailable));
  const reads=t.mock.method(User,"findById",async()=>null);
  const posts=t.mock.method(axios,"post",async()=>null);
  for(const plan of ["premium","pro"]) for(const months of [0,1,2]){
    res.code=0;
    await billing.createCheckout({user:{id:"mock"},body:{plan,months,acceptedTerms:true,policyVersion:billing.POLICY_VERSION}},res);
    assert.equal(res.code,403);
  }
  assert.equal(reads.mock.callCount()+posts.mock.callCount(),0);
});

test("Sandbox checkout rejects overlapping requests and does not trust browser pricing",async t=>{
  Object.assign(process.env,{NODE_ENV:"test",PAYMENT_MODE:"test",RAZORPAY_KEY_ID:"rzp_test_mock",RAZORPAY_KEY_SECRET:"fixture",RAZORPAY_WEBHOOK_SECRET:"fixture2",RAZORPAY_PLAN_ID_PRO:"plan_pro",PRO_PLAN_PRICE_PAISE:"24900",CLIENT_URL:"https://example.invalid"});
  const sample=new User({subscription:{mode:"test",status:"inactive",plan:"free"}});
  const req={user:{id:sample.id},body:{months:2,plan:"pro",acceptedTerms:true,policyVersion:billing.POLICY_VERSION,amount:1}};
  const res=()=>({status(code){this.code=code;return this},json(data){return {...data,code:this.code??200}}});
  t.mock.method(User,"findById",async()=>sample);
  let claimed=false;
  t.mock.method(User,"findOneAndUpdate",async(filter,update)=>{
    if(claimed)return null;
    assert.ok(filter["subscription.status"].$in.includes("inactive"));
    assert.equal(update.$set["subscription.paidThrough"],null);
    assert.equal(update.$set["subscription.mode"],"test");
    claimed=true;
    return sample;
  });
  t.mock.method(User,"updateOne",async()=>({matchedCount:1}));
  const calls=t.mock.method(axios,"post",async(url,body)=>{
    assert.equal(url,"https://api.razorpay.com/v1/payment_links");
    assert.equal(body.amount,49800);
    assert.equal(body.accept_partial,false);
    assert.equal(body.callback_url,"https://example.invalid/?orbit_return=1");
    return {data:{...body,id:"plink_demo",short_url:"https://rzp.io/example",status:"created"}};
  });
  const result=await Promise.all([billing.createCheckout(req,res()),billing.createCheckout(req,res())]);
  assert.deepEqual(result.map(r=>r.code).sort(),[201,409]);
  assert.equal(calls.mock.callCount(),1);
});

test("Startup billing audit is read-only and recognizes active events from the merchant API",async t=>{
  const expected=["subscription.authenticated","subscription.activated","subscription.charged","subscription.pending","subscription.halted","subscription.cancelled","subscription.completed","subscription.paused","subscription.resumed","payment_link.paid","payment_link.expired","payment_link.cancelled"];
  Object.assign(process.env,{PAYMENT_MODE:"live",RAZORPAY_KEY_ID:"rzp_live_mock",RAZORPAY_KEY_SECRET:"sample-key",RAZORPAY_WEBHOOK_SECRET:"sample-hook",RAZORPAY_PLAN_ID_PREMIUM:"plan_premium",RAZORPAY_PLAN_ID_PRO:"plan_pro",PREMIUM_PLAN_PRICE_PAISE:"14900",PRO_PLAN_PRICE_PAISE:"24900"});
  delete process.env.BILLING_ALERT_EMAIL;
  const records=[];
  t.mock.method(console,"log",(...args)=>records.push(args.join(" ")));
  const hook={url:"https://joborbit-backend-1yz3.onrender.com/api/subscription/webhook",active:true,emails:["private@example.invalid"],secret_exists:true,events:Object.fromEntries(expected.map(e=>[e,true]))};
  t.mock.method(axios,"create",()=>({get:async path=>{
    if(path==="webhooks")return {data:{items:[hook]}};
    if(path==="payment_links")return {data:{payment_links:[]}};
    const id=path.split("/")[1];
    return {data:{id,period:"monthly",interval:1,item:{currency:"INR",amount:id==="plan_pro"?24900:14900}}};
  }}));
  const audit=require("../services/billingReadiness");
  await audit();
  assert.ok(records.some(s=>s.includes("missing none alertEmail present")));
  hook.events["subscription.charged"]=false;
  await audit();
  assert.ok(records.some(s=>s.includes("missing subscription.charged")));
  assert.doesNotMatch(records.join(" "),/sample-key|sample-hook|private@example/);
});

test("Webhook email comparison distinguishes a hidden field from an exact owner match",()=>{
  const check=require("../services/billingReadiness").alertDestination;
  const owner="owner@example.invalid";
  assert.equal(check({active:true},owner),"unreported");
  assert.equal(check({alert_email:null},owner),"empty");
  assert.equal(check({emails:["OTHER@example.invalid"]},owner),"other");
  assert.equal(check({alert_email:"o***@example.invalid"},owner),"present");
  assert.equal(check({alert_email:"Owner@example.invalid"},owner),"owner-match");
  assert.equal(check({notification_emails:[{address:owner}]},owner),"owner-match");
  assert.equal(check({url:owner,notes:owner},owner),"unreported");
});
