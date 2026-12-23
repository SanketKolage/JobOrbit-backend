const User=require("./models/User");
const billing=require("./controllers/subscriptionController");
module.exports=async()=>{
 if (process.env.PAYMENT_MODE!=="test" || !process.env.RAZORPAY_KEY_ID?.startsWith("rzp_test_") || process.env.ORBIT_CHECK!=="free-check-1") return;
 for(const [plan,months] of [["premium",1],["pro",2]]){
 const email="qa-3fbe38b708c5-"+plan+"@example.invalid";
 const user=await User.findOne({email,name:"Orbit Test"}) || await User.create({email,name:"Orbit Test",password:require("crypto").randomUUID()});
 const req={user:{id:user.id},body:{plan,months,policyVersion:billing.POLICY_VERSION,acceptedTerms:true}};
 const res={status(code){this.code=code;return this},json(data){return data}};
 const checkout=await billing.createCheckout(req,res);
 console.log("OrbitQA prepaid",plan,res.code,checkout.paymentUrl||checkout.message);
 const timer=setInterval(async()=>{
 try{
 const result=await billing.getSubscription(req,res);
 const s=result?.subscription;
 if(s?.paidThrough) { console.log("OrbitQA pass",plan,s.amountPaise,s.paidThrough.toISOString());clearInterval(timer); }
 else if (!s) {console.log("OrbitQA sync error",plan);clearInterval(timer);}
 }catch{clearInterval(timer);}
 },20000);
 setTimeout(()=>clearInterval(timer),900000).unref();
 }
};
