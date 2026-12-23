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
      const user = await User.findOne({email,name:'Job Orbit QA'});
      const sub=user?.subscription.providerSubscriptionId;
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
      if (s.status!=='active'||s.paid_count!==1||!(user.subscription.paidThrough>new Date())) continue;
      const req={user:{id:user.id},body:{}};
      const res={status(n){this.code=n;return this},json(data){return data}};
      const check=()=>require('./middleware/requirePro')(req,res,err=>err?'error':'allowed');
      console.log('OrbitQA',plan,'Pro tools', (await check())==='allowed','paid until',user.subscription.paidThrough.toISOString());
      step='cancel';
      const result=await billing.cancelSubscription(req,res);
      const saved=await User.findById(user.id);
      console.log('OrbitQA',plan,'cancel accepted',result.success,'cycle end',saved.subscription.cancelAtPeriodEnd,'kept access',+saved.subscription.paidThrough===+user.subscription.paidThrough,'Pro after cancel',(await check())==='allowed');
    } catch (e) { console.warn('OrbitQA',plan,step,e.response?.status,e.response?.data?.error?.code,e.name); }
  }

  const key=crypto.randomUUID();
  const account={name:'Job Orbit QA',email:'joborbit-'+key+'@example.invalid',password:crypto.randomUUID()};
  const api=axios.create({baseURL:'http://127.0.0.1:'+(process.env.PORT||5000)+'/api',timeout:30000,proxy:false});
  let uid;
  try {
    const created=await api.post('/auth/signup',account);
    uid=created.data.user.id;
    const login=await api.post('/auth/login',account);
    api.defaults.headers.common.Authorization='Bearer '+login.data.token;
    const profile=await api.get('/profile');
    console.log('OrbitQA signup login profile',created.status,login.status,profile.status);
    const jobs=await api.post('/jobs/search',{query:'software developer',location:'Pune',page:1});
    console.log('OrbitQA JSearch',jobs.status,jobs.data.jobs.length,'jobs',jobs.data.jobs.filter(j=>j.applyUrl?.startsWith('https://')).length,'links');
    await api.post('/auth/logout');
  } catch(err){console.log('OrbitQA app check error',err.config?.url,err.response?.status,err.code)}
  finally {
    if(uid && await User.exists({_id:uid,email:account.email})){
      await require('./models/Job').deleteMany({userId:uid});
      await require('./models/UserProfile').deleteMany({userId:uid});
      await User.deleteOne({_id:uid,email:account.email});
    }
  }
};
