const axios = require("axios");
const {randomUUID}=require("crypto");
const prepaid=require("./prepaid");
const log=(...fields)=>console.log("OrbitBilling",...fields);
module.exports=async function checkUnpaid(){
 const env=process.env;
 if(env.PAYMENT_MODE!=="live" || env.ORBIT_CHECK!=="links-23dec-1" ||
    !env.RAZORPAY_KEY_ID?.startsWith("rzp_live_") || !env.RAZORPAY_KEY_SECRET ||
    env.CLIENT_URL?.split(",")[0] !== "https://joborbit-frontend.onrender.com" ||
    !env.RAZORPAY_WEBHOOK_SECRET) return;
 const config={keyId:env.RAZORPAY_KEY_ID,keySecret:env.RAZORPAY_KEY_SECRET};
 const api=axios.create({baseURL:"https://api.razorpay.com/v1/payment_links/",auth:{username:config.keyId,password:config.keySecret},timeout:12000,maxRedirects:0});
 const collection=require("mongoose").connection.collection("joborbit_qa");
 for(const [id,pricePaise] of [["premium",14900],["pro",24900]])for(const months of [1,2]){
   if(Number(env[id.toUpperCase()+"_PLAN_PRICE_PAISE"])!==pricePaise)continue;
   const owner="jo-check-"+randomUUID();
   const filter={_id:env.ORBIT_CHECK+"-"+id+"-"+months};
   const claim=await collection.updateOne(filter,{$setOnInsert:{owner,started:new Date()}},{upsert:true});
   if(!claim.upsertedCount)continue;
   let link;
   try{
     link=await prepaid.create({id:owner},{id,pricePaise},months,config);
     if(link.notes?.userId!==owner || link.amount_paid!==0) throw Error();
     await collection.updateOne(filter,{$set:{linkId:link.id}});
   }catch(e){log("link setup failed",id,months,e.response?.status||e.name)}
   if(!link) return;
   try{
     const {data:cancelled}=await api.post(link.id+"/cancel",{});
     const {data:verified}=await api.get(link.id);
     if(cancelled.id!==link.id || verified.status!=="cancelled" || verified.amount_paid!==0 || verified.amount!==pricePaise*months || verified.notes?.userId!==owner) throw Error();
     log(id,months,"cancelled INR",verified.amount/100,"paid",verified.amount_paid);
     await collection.updateOne(filter,{$set:{cancelled:true}});
   }catch(e){log("cancel check pending",id,months,e.response?.status||e.name);return}
 }
};
