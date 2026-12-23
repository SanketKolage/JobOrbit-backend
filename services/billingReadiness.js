const axios=require("axios");
const endpoint="https://joborbit-backend-1yz3.onrender.com/api/subscription/webhook";
const expected=["subscription.authenticated","subscription.activated","subscription.charged","subscription.pending","subscription.halted","subscription.cancelled","subscription.completed","subscription.paused","subscription.resumed","payment_link.paid","payment_link.expired","payment_link.cancelled"];
const log=(...args)=>console.log("OrbitBilling",...args);
module.exports=async function audit(){
 const env=process.env;
 const mode=env.PAYMENT_MODE;
 const key=env.RAZORPAY_KEY_ID||"";
 const secret=env.RAZORPAY_KEY_SECRET;
 const hook=env.RAZORPAY_WEBHOOK_SECRET;
 const origin=env.CLIENT_URL?.split(",")[0];
 const cycles=Number(env.PRO_BILLING_CYCLES||120);
 log("live",mode==="live","keyLive",key.startsWith("rzp_live_"),"hookSecretDistinct",!!hook && hook!==secret,"returnOrigin",origin==="https://joborbit-frontend.onrender.com","cycles120",cycles===120);
 if(mode!=="live" || !key.startsWith("rzp_live_") || !secret)return;
 const api=axios.create({baseURL:"https://api.razorpay.com/v1/",auth:{username:key,password:secret},timeout:12000,maxRedirects:0});
 async function check(label,fn){
   try{await fn()}catch(e){log(label,"failed",e.response?.status||"network",e.response?.data?.error?.code||"unavailable")}
 }
 await Promise.all([
 ...[["PREMIUM",14900],["PRO",24900]].map(([name,price])=>check(name,async()=>{
   const id=String(env["RAZORPAY_PLAN_ID_"+name]||"").trim();
   if(!/^plan_[A-Za-z0-9]+$/.test(id))return log(name,"invalid plan id");
   const {data:p}=await api.get("plans/"+id);
   log(name,"matched",p.id===id,"monthly",p.period==="monthly" && p.interval===1,"INR",p.item?.currency==="INR","correctPrice",p.item?.amount===price,"appPrice",Number(env[name+"_PLAN_PRICE_PAISE"])===price);
 })),
 check("webhooks",async()=>{
   const {data}=await api.get("webhooks",{params:{count:50}});
   const list=Array.isArray(data)?data:data.items;
   if(!Array.isArray(list))return log("hook list unavailable");
   const ours=list.filter(x=>x.url===endpoint);
   log("matching hooks",ours.length,"near matches",list.filter(x=>x.url?.startsWith("https://joborbit-backend-1yz3.onrender.com/")).length);
   if (ours.length===1 && env.ORBIT_CHECK?.startsWith("alerts:")) {
     const existing=ours[0], recipient=env.ORBIT_CHECK.slice(7);
     if (existing.active===true && (existing.alert_email===null || existing.alert_email==="") && existing.secret_exists!==false &&
         /^[a-zA-Z0-9_]+$/.test(existing.id) && Array.isArray(existing.events) &&
         expected.every(e=>existing.events.includes(e)) && /^[a-zA-Z0-9._+-]+@gmail[.]com$/.test(recipient)){
       const {data:updated}=await api.put("webhooks/"+existing.id,{
         url:endpoint,events:existing.events,alert_email:recipient,active:true,secret:hook
       });
       log("failure alerts updated",updated.alert_email===recipient,updated.active===true,updated.url===endpoint);
       ours[0]=updated;
     } else log("alert check",typeof existing.alert_email,existing.alert_email===null,Array.isArray(existing.events),existing.secret_exists===true);
   }
   for(const item of ours){
     const events=Array.isArray(item.events)?item.events:Object.keys(item.events||{}).filter(k=>item.events[k]);
     log("hook active",item.active??item.is_active??item.status??"unspecified","missing",expected.filter(x=>!events.includes(x)).join(",")||"none","alertEmail",Boolean(item.alert_email));
   }
 }),
 check("payment links",async()=>{
   const {data}=await api.get("payment_links",{params:{count:1,reference_id:"jo-readiness-no-customer"}});
   log("payment links readable",Array.isArray(data.payment_links)||Array.isArray(data.items));
 })
 ]);
};
