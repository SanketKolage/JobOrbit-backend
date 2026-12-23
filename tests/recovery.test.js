const test=require("node:test");
const assert=require("node:assert/strict");
const bcrypt=require("bcryptjs");
const User=require("../models/User");
const mail=require("../services/emailService");
const recovery=require("../controllers/recoveryController");
const auth=require("../middleware/auth");
const controller=require("../controllers/authController");
const response=()=>({status(n){this.code=n;return this},json(body){this.body=body;return this}});
test("Recovery protects account privacy and rejects expired, reused and superseded credentials",async t=>{
  const email="demo@example.invalid";
  const user=new User({name:"QA",email,password:await bcrypt.hash("original password",10)});
  let pending,code,deliveries=0;
  t.mock.method(User,"findOne",async()=>user);
  t.mock.method(User,"findById",()=>({select:async()=>user}));
  t.mock.method(User,"findOneAndUpdate",async(query,update)=>{
    if(query.email!==email)return null;
    pending=update.$set;return user;
  });
  t.mock.method(User,"updateOne",async(query,update)=>{
    if(query.password===user.password){user.refreshTokenHash=update.$set.refreshTokenHash;return {matchedCount:1}}
    if(query.email!==email || !pending || query.resetHash!==pending.resetHash || query.resetExpires.$gt>=pending.resetExpires)return {modifiedCount:0};
    Object.assign(user,update.$set);user.sessionVersion+=update.$inc.sessionVersion;pending=null;
    return {modifiedCount:1};
  });
  t.mock.method(mail,"configured",()=>true);
  t.mock.method(mail,"sendApplicationEmail",async payload=>{
    deliveries++;code=payload.intro.split("\n\n")[1];
  });
  const login=response();
  await controller.login({body:{email,password:"original password"}},login);
  const headers={authorization:"Bearer "+login.body.token};
  assert.equal(await auth({headers},response(),()=>true),true);
  const known=response(),unknown=response();
  await recovery.requestCode({body:{email:"missing@example.invalid"}},unknown);
  await recovery.requestCode({body:{email}},known);
  assert.deepEqual(known.body,unknown.body);
  assert.equal(deliveries,1);
  assert.notEqual(pending.resetHash,code);
  const password="replacement password";
  const execute=async()=>{const r=response();await recovery.reset({body:{code,password,email}},r);return r.body.success===true};
  const end=pending.resetExpires;
  pending.resetExpires=new Date(0);
  assert.equal(await execute(),false);
  pending.resetExpires=end;
  assert.equal(await execute(),true);
  assert.equal(await execute(),false);
  assert.ok(await bcrypt.compare(password,user.password));
  assert.equal(user.refreshTokenHash,null);
  const expired=response();
  await auth({headers},expired,()=>assert.fail());
  assert.equal(expired.code,401);
});
