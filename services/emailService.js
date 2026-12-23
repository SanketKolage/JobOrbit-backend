const nodemailer = require("nodemailer");
const path = require("node:path");
const address = value => typeof value === "string" && /^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(value);
function configured() {
  return Boolean(process.env.BREVO_API_KEY && address(process.env.BREVO_SENDER_EMAIL));
}
function compose({to,subject,intro,coverLetter,attachment,fileName,candidateName,candidateEmail}) {
  if (!address(to)) throw new Error("Invalid recipient");
  if (attachment && !Buffer.isBuffer(attachment)) throw new Error("Invalid attachment");
  return {
    to, subject:String(subject).replace(/[\r\n]/g," ").slice(0,180),
    text:[intro,coverLetter,candidateName,candidateEmail].filter(Boolean).join("\n\n"),
    ...(address(candidateEmail) ? {replyTo:candidateEmail}:{}),
    attachments:attachment ? [{filename:path.basename(fileName).replace(/[\r\n]/g,""),content:attachment}]:[]
  };
}
async function draft(input) {
  const transport = nodemailer.createTransport({streamTransport:true,buffer:true,newline:"windows"});
  const info = await transport.sendMail({...compose(input),headers:{"X-Unsent":"1"}});
  return info.message;
}
async function sendApplicationEmail(input) {
  if (!configured()) throw new Error("Email delivery unavailable");
  const mail=compose(input);
  const response=await fetch("https://api.brevo.com/v3/smtp/email",{
    method:"POST",signal:AbortSignal.timeout(15000),redirect:"error",
    headers:{"api-key":process.env.BREVO_API_KEY,"Content-Type":"application/json"},
    body:JSON.stringify({
      sender:{email:process.env.BREVO_SENDER_EMAIL,name:"Job Orbit"},
      to:[{email:mail.to}],subject:mail.subject,textContent:mail.text,
      ...(mail.replyTo?{replyTo:{email:mail.replyTo}}:{}),
      ...(mail.attachments.length?{attachment:mail.attachments.map(a=>({name:a.filename,content:a.content.toString("base64")}))}:{})
    })
  });
  const data=await response.json().catch(()=>({}));
  if(!response.ok || !data.messageId) throw Object.assign(new Error("Email delivery could not be confirmed"),{status:response.status});
  return {messageId:data.messageId};
}
async function sendFollowUpEmail(input) {
  return sendApplicationEmail({...input,subject:"Following up on "+input.jobTitle,
    intro:"Dear Hiring Manager,\n\nI’m following up on my application for "+input.jobTitle+" at "+input.companyName+". I would appreciate an update when convenient.\n\nBest regards,"});
}
module.exports={configured,draft,sendApplicationEmail,sendFollowUpEmail};
