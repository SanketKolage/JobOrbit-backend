module.exports = async () => {
  if (process.env.PAYMENT_MODE !== "test" || process.env.ORBIT_CHECK !== "free-check-1") return;
  const ai = require("./services/aiService");
  const env = process.env;
  console.log("OrbitQA configured",Boolean(env.OPENROUTER_API_KEY),Boolean(env.EMAIL_USER && env.EMAIL_PASS),Number(env.EMAIL_PORT)||587);
  const mail = async () => {
    if (!env.EMAIL_USER || !env.EMAIL_PASS) return;
    const t = require("nodemailer").createTransport({host:env.EMAIL_HOST||"smtp.gmail.com",port:Number(env.EMAIL_PORT)||587,secure:Number(env.EMAIL_PORT)===465,requireTLS:true,auth:{user:env.EMAIL_USER,pass:env.EMAIL_PASS},connectionTimeout:8000,greetingTimeout:8000,socketTimeout:12000});
    await t.verify();
    console.log("OrbitQA SMTP verified");
    if (env.EMAIL_USER.toLowerCase()==='sanketkolage777@gmail.com') {
      const sent=await t.sendMail({from:env.EMAIL_USER,to:env.EMAIL_USER,subject:'Job Orbit email delivery check',text:'This is a Job Orbit test using the configured mail service. No application has been sent.'});
      console.log('OrbitQA accepted',sent.accepted.length);
    }
  };
  await Promise.all([mail().catch(e=>console.log("OrbitQA mail error",e.code,e.responseCode)), (async()=>{
    if (!env.OPENROUTER_API_KEY) return;
    const parsed=await ai.parseResume('Sam Example, sam@example.invalid, Pune, junior developer. Skills: Python, SQL. Target role: Python developer.');
    console.log("OrbitQA AI parsing",parsed.email==='sam@example.invalid',JSON.stringify(parsed.skills).toLowerCase().includes('python'));
    const email=await ai.generateApplicationEmail(parsed,{title:"Python developer",company:"Orbit Demo"});
    console.log("OrbitQA AI mail",Boolean(email.subject && email.intro));
  })().catch(e=>console.log("OrbitQA AI error",e.name,e.status))]);
};
