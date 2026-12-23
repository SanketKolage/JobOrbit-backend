const test = require("node:test");
const assert = require("node:assert/strict");
const mail = require("../services/emailService");
const prepaid = require("../services/prepaid");
const ai = require("../services/aiService");
const axios = require("axios");
const User = require("../models/User");
const BillingEvent = require("../models/BillingEvent");
const input={to:"test@example.invalid",candidateEmail:"demo@example.invalid",subject:"Sample",intro:"Hello",attachment:Buffer.from("test resume"),fileName:"resume.pdf"};

test("Unsent email draft preserves the resume and recipient",async()=>{
  const draft=(await mail.draft(input)).toString();
  assert.match(draft,/X-Unsent: 1/);
  assert.match(draft,/To: test@example.invalid/);
  assert.match(draft,/resume.pdf/);
  assert.ok(draft.includes(input.attachment.toString("base64")));
  await assert.rejects(mail.draft({...input,to:"a@example.invalid, b@example.invalid"}));
});
test("Brevo uses HTTPS with a single recipient and rejects failed deliveries",async t=>{
  process.env.BREVO_SENDER_EMAIL="sender@example.invalid";
  process.env.BREVO_API_KEY="test";
  let ok=true;
  t.mock.method(global,"fetch",async (url,options)=>{
    assert.equal(url,"https://api.brevo.com/v3/smtp/email");
    const body=JSON.parse(options.body);
    assert.deepEqual(body.to,[{email:input.to}]);
    assert.equal(body.attachment[0].content,input.attachment.toString("base64"));
    assert.equal(body.replyTo.email,input.candidateEmail);
    return {ok,status:ok?201:401,json:async()=>ok?{messageId:"mock"}:{}};
  });
  assert.equal((await mail.sendApplicationEmail(input)).messageId,"mock");
  ok=false;
  await assert.rejects(mail.sendApplicationEmail(input));
});
test("Prepaid expiry clamps to month end, including leap years",()=>{
  assert.equal(prepaid.expiry("2027-01-31T10:15:00Z",1).toISOString(),"2027-02-28T10:15:00.000Z");
  assert.equal(prepaid.expiry("2023-12-31T10:15:00Z",2).toISOString(),"2024-02-29T10:15:00.000Z");
});
for(const [plan,price] of [["premium",14900],["pro",24900]]) for(const months of [1,2]) {
  test(plan+" prepaid "+months+" verifies ownership, amount and capture before enabling access",async t=>{
    process.env.PAYMENT_MODE="test";
    const amount=price*months;
    const user=new User({subscription:{months,plan,amountPaise:amount,linkId:"plink_mock",status:"created",mode:"test"}});
    const link={id:"plink_mock",amount,amount_paid:amount,status:"paid",currency:"INR",notes:{userId:"wrong",plan,months:String(months)},payments:[{payment_id:"pay_mock",status:"captured",amount}]};
    const payment={id:"pay_mock",amount,currency:"INR",status:"authorized",created_at:Math.floor(Date.now()/1000)};
    t.mock.method(axios,"get",async url=>({data:url.endsWith("pay_mock")?payment:link}));
    t.mock.method(BillingEvent,"updateOne",async()=>({}));
    let writes=0;
    t.mock.method(User,"findOneAndUpdate",(filter,update)=>({select:async()=>{
      assert.equal(filter["subscription.status"],"created");
      writes++;
      user.set(update.$set);return user;
    }}));
    await assert.rejects(prepaid.sync(user,{}));
    link.notes.userId=user.id;
    await assert.rejects(prepaid.sync(user,{}));
    payment.status="captured";payment.amount++;
    await assert.rejects(prepaid.sync(user,{}));
    payment.amount--;
    assert.equal(writes,0);
    await prepaid.sync(user,{});
    await prepaid.sync(user,{});
    assert.equal(writes,1);
    assert.equal(+user.subscription.paidThrough,+prepaid.expiry(payment.created_at*1000,months));
  });
}
test("Default provider excludes paid models even when their keys are configured",async t=>{
  delete process.env.ALLOW_PAID_AI;
  process.env.OPENAI_API_KEY="dummy";process.env.OPENROUTER_API_KEY="dummy";process.env.OPENROUTER_MODEL="paid";
  assert.deepEqual(ai.getConfiguredProviders(),["openrouter"]);
  t.mock.method(global,"fetch",async(url,options)=>{
    assert.equal(JSON.parse(options.body).model,"openrouter/free");
    return {ok:true,json:async()=>({choices:[{message:{content:'{"skills":["SQL"]}'}}]})};
  });
  assert.deepEqual((await ai.parseResume("SQL")).skills,["SQL"]);
});

test("Local resume fallback and letter preserve supplied evidence during provider outage",async()=>{
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.ALLOW_PAID_AI;
  const parsed=await ai.parseResume("Sam Example\nsam@example.invalid\nPython React SQL");
  assert.equal(parsed.source,"local");
  assert.ok(parsed.skills.includes("Python"));
  const letter=await ai.generateCoverLetter(parsed,{title:"Python developer",company:"Orbit Example"});
  assert.ok(letter.includes("Python"));
  assert.doesNotMatch(letter,/years of experience/);
});
