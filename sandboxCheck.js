const User = require('./models/User');
const BillingEvent = require('./models/BillingEvent');
const billing = require('./controllers/subscriptionController');
const axios = require('axios');
const crypto = require('crypto');
module.exports = async () => {
  if (process.env.PAYMENT_MODE !== 'test' || !process.env.RAZORPAY_KEY_ID?.startsWith('rzp_test_')) return;
  const opts = {auth:{username:process.env.RAZORPAY_KEY_ID,password:process.env.RAZORPAY_KEY_SECRET}, timeout:10000, maxRedirects:0};
  for (const plan of ['premium','pro']) {
    let step = 'plan';
    try {
      const id = process.env['RAZORPAY_PLAN_ID_'+plan.toUpperCase()];
      if (!/^plan_[A-Za-z0-9]+$/.test(id)) throw Error();
      const {data:p} = await axios.get('https://api.razorpay.com/v1/plans/'+id,opts);
      console.log('OrbitQA',plan,p.period,p.interval,p.item?.amount,p.item?.currency);
      if (p.item?.amount !== (plan==='premium'?14900:24900) || p.period!=='monthly'||p.interval!==1||p.item.currency!=='INR') continue;
      step='checkout';
      const email='orbitqa-7abb89f46d77-'+plan+'@example.invalid';
      const user = await User.findOneAndUpdate({email,name:'Job Orbit QA'},{$setOnInsert:{email,name:'Job Orbit QA',password:crypto.randomBytes(48).toString('hex')}},{new:true,upsert:true});
      let sub=user.subscription.providerSubscriptionId;
      if (!sub) {
        const res={status(n){this.code=n;return this},json(data){return data}};
        const body={plan,acceptedTerms:true,policyVersion:billing.POLICY_VERSION};
        const result=await billing.createCheckout({user:{id:user.id},body},res);
        console.log('OrbitQA',plan,'checkout',res.code);
        sub=result.subscriptionId;
      }
      if(!sub) continue;
      step='subscription';
      const {data:s}=await axios.get('https://api.razorpay.com/v1/subscriptions/'+encodeURIComponent(sub),opts);
      if(s.notes?.userId!==user.id || s.plan_id!==id) continue;
      console.log('OrbitQA',plan,s.status,'paidCount',s.paid_count);
      if(s.status==='created' && /^https:\/\/(rzp\.io|rzp\.in|[a-z.]+\.razorpay\.com)\//.test(s.short_url)) console.log('OrbitQA',plan,s.short_url);
      const report=async()=>{
        const current=await User.findById(user.id);
        const events=await BillingEvent.find({subscriptionId:sub}).distinct('eventType');
        console.log('OrbitQA',plan,'state',current.subscription.status,'entitled',current.subscription.paidThrough>new Date(),events.join(','));
      };
      await report();
      for (const t of [60,150,300,480,720,1000]) setTimeout(()=>report().catch(()=>{}),t*1000).unref();
    } catch (e) { console.warn('OrbitQA',plan,step,e.response?.status,e.response?.data?.error?.code,e.name); }
  }
};
