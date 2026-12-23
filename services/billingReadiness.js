const alerts=require("./billingAlerts");
const axios=require("axios");
const endpoint="https://joborbit-backend-1yz3.onrender.com/api/subscription/webhook";
const expected=["subscription.authenticated","subscription.activated","subscription.charged","subscription.pending","subscription.halted","subscription.cancelled","subscription.completed","subscription.paused","subscription.resumed","payment_link.paid","payment_link.expired","payment_link.cancelled"];
const log=(...args)=>console.log("OrbitBilling",...args);
function alertDestination(item, owner) {
  // Only inspect notification fields on the exact Job Orbit endpoint.
  const fields=Object.entries(item).filter(([key])=>/mail|alert|notification|contact/i.test(key));
  if (!fields.length) return "unreported";
  const addresses=[];
  function collect(value) {
    if (Array.isArray(value)) return value.forEach(collect);
    if (value && typeof value==="object") return Object.values(value).forEach(collect);
    if (typeof value==="string") addresses.push(...value.toLowerCase().split(/[,;\s<>]+/).filter(x=>x.includes("@")));
  }
  fields.forEach(([,value])=>collect(value));
  if (owner && addresses.includes(owner.trim().toLowerCase())) return "owner-match";
  if (!addresses.length) return fields.every(([,v])=>v==null || v==="" || (Array.isArray(v)&&!v.length)) ? "empty":"unreported";
  return !owner || addresses.some(a=>a.includes("*")) ? "present":"other";
}
module.exports=async function audit(){
 const env=process.env;
 const mode=env.PAYMENT_MODE;
 const key=env.RAZORPAY_KEY_ID||"";
 const secret=env.RAZORPAY_KEY_SECRET;
 const hook=env.RAZORPAY_WEBHOOK_SECRET;
 const origin=env.CLIENT_URL?.split(",")[0];
 const cycles=Number(env.PRO_BILLING_CYCLES||120);
 log("live",mode==="live","keyLive",key.startsWith("rzp_live_"),"hookSecretDistinct",!!hook && hook!==secret,"returnOrigin",origin==="https://joborbit-frontend.onrender.com","cycles120",cycles===120);
 if(mode!=="live")return;
 if(!key.startsWith("rzp_live_") || !secret || !hook || hook===secret || origin!=="https://joborbit-frontend.onrender.com" || cycles!==120) {
   await alerts.notify("configuration");
   if(!key.startsWith("rzp_live_") || !secret)return;
 }
 const api=axios.create({baseURL:"https://api.razorpay.com/v1/",auth:{username:key,password:secret},timeout:12000,maxRedirects:0});
 async function check(label,fn){
   try{await fn()}catch(e){log(label,"failed",e.response?.status||"network",e.response?.data?.error?.code||"unavailable");await alerts.notify("provider")}
 }
 await Promise.all([
 ...[["PREMIUM",14900],["PRO",24900]].map(([name,price])=>check(name,async()=>{
   const id=String(env["RAZORPAY_PLAN_ID_"+name]||"").trim();
   if(!/^plan_[A-Za-z0-9]+$/.test(id))return alerts.notify("configuration");
   const {data:p}=await api.get("plans/"+id);
   if (p.id!==id || p.period!=="monthly" || p.interval!==1 || p.item?.currency!=="INR" ||
       p.item?.amount!==price || Number(env[name+"_PLAN_PRICE_PAISE"])!==price) await alerts.notify("configuration");
   log(name,"matched",p.id===id,"monthly",p.period==="monthly" && p.interval===1,"INR",p.item?.currency==="INR","correctPrice",p.item?.amount===price,"appPrice",Number(env[name+"_PLAN_PRICE_PAISE"])===price);
 })),
 check("webhooks",async()=>{
   const {data}=await api.get("webhooks",{params:{count:50}});
   const list=Array.isArray(data)?data:data.items;
   if(!Array.isArray(list))return alerts.notify("provider");
   const ours=list.filter(x=>x.url===endpoint);
   log("matching hooks",ours.length,"near matches",list.filter(x=>x.url?.startsWith("https://joborbit-backend-1yz3.onrender.com/")).length);
   if(ours.length!==1) await alerts.notify("webhook");
   for(const item of ours){
     const events=Array.isArray(item.events)?item.events:Object.keys(item.events||{}).filter(k=>[1,true,"1","true"].includes(item.events[k]));
     const alertState=alertDestination(item,env.BILLING_ALERT_EMAIL);
     if (item.updated_at && Number.isFinite(Number(item.updated_at))) log("hook modified epoch",Number(item.updated_at));
     if (!(item.active===true || item.active===1 || item.is_active===true || item.status==="active") ||
         item.secret_exists===false || expected.some(event=>!events.includes(event))) await alerts.notify("webhook");
     log("hook active",item.active??item.is_active??item.status??"unspecified","missing",expected.filter(x=>!events.includes(x)).join(",")||"none","alertEmail",alertState,"secretSet",item.secret_exists===true);
   }
 }),
 check("payment links",async()=>{
   const {data}=await api.get("payment_links",{params:{count:1,reference_id:"jo-readiness-no-customer"}});
   if(!Array.isArray(data.payment_links) && !Array.isArray(data.items)) await alerts.notify("provider");
   log("payment links readable",Array.isArray(data.payment_links)||Array.isArray(data.items));
 })
 ]);
};

module.exports.alertDestination=alertDestination;
