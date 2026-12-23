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
