module.exports = async () => {
  const mail = require("./services/emailService");
  if (process.env.PAYMENT_MODE!=="test" || !process.env.ORBIT_CHECK?.endsWith("@gmail.com")) return;
  if (!mail.configured()) return console.log("OrbitQA Brevo settings missing");
  const collection = require("mongoose").connection.collection("joborbit_qa");
  const claim=await collection.updateOne({_id:"mail-dec23-1"},{$setOnInsert:{startedAt:new Date()}},{upsert:true});
  if(!claim.upsertedCount) return;
  try {
    const response = await mail.sendApplicationEmail({to:process.env.ORBIT_CHECK,subject:"Job Orbit delivery check JO-2312",
      intro:"Your Job Orbit email integration is being tested. The attachment contains sample text only. No job application was submitted.",
      fileName:"JobOrbit-Test.txt",attachment:Buffer.from("Job Orbit sample attachment JO-2312")});
    console.log("OrbitQA Brevo accepted",Boolean(response.messageId));
  } catch(e) {console.warn("OrbitQA Brevo error",e.status||e.name);}
};

module.exports.checkApplication = async () => {
  if(process.env.PAYMENT_MODE!=="test" || !process.env.RAZORPAY_KEY_ID?.startsWith("rzp_test_") || process.env.ALLOW_PAID_AI==="true") return;
  const user=await require('./models/User').findOne({name:"Orbit Test",email:"qa-3fbe38b708c5-pro@example.invalid","subscription.mode":"test","subscription.plan":"pro","subscription.linkId":"plink_UFRc7CIsIB24HQ"});
  if (!user) return;
  const collection=require('mongoose').connection.collection("joborbit_qa");
  if (!(await collection.updateOne({_id:"workflow-dec23"},{$setOnInsert:{startedAt:new Date()}},{upsert:true})).upsertedCount) return;
  const id=user.id;
  const file=require("node:path").join(require("node:os").tmpdir(),require("node:crypto").randomUUID()+".txt");
  const text="Sam Example\nsam@example.invalid\nPython, SQL and React developer based in Pune. Built a sample Python dashboard.";
  const res={status(n){this.code=n;return this},json(data){this.data=data;return data}};
  const req={user:{id},file:{path:file,originalname:"OrbitSample.txt",mimetype:"text/plain"},body:{}};
  const controller=require("./controllers/applicationController");
  let job,application,resume;
  try {
    require("node:fs").writeFileSync(file,text);
    await require("./controllers/resumeController").uploadResume(req,res);
    resume=res.data?.resume;
    console.log("OrbitQA upload",res.code,Boolean(resume?.parsed?.skills?.length),res.data.message?.startsWith("Resume uploaded and parsed"));
    if(!resume)return;
    job=await require("./models/Job").create({userId:id,title:"Python developer",company:"Orbit Example",skills:["Python","SQL"],description:"Build dashboards with Python and SQL."});
    req.body={resumeId:resume.id,jobId:job.id};
    await controller.createApplication(req,res);
    application=res.data.application;
    console.log("OrbitQA application",res.code,Boolean(application));
    req.params={id:application.id};
    await controller.generateCoverLetter(req,res);
    console.log("OrbitQA letter",Boolean(res.data.coverLetter?.content?.length>80));
    await controller.generateTailoring(req,res);
    console.log("OrbitQA tips",Boolean(res.data.tailoring?.suggestions?.length),Number.isFinite(res.data.tailoring?.atsScore));
    req.body={to:"test@example.invalid",draft:true};
    await controller.sendEmail(req,res);
    console.log("OrbitQA draft",Boolean(res.data.draft && Buffer.from(res.data.draft,"base64").toString().includes("OrbitSample.txt")));
  }finally{
    for(const [model,doc] of [["Application",application],["Resume",resume],["Job",job]]) if(doc?.id) await require("./models/"+model).deleteOne({_id:doc.id,userId:id});
  }
};
