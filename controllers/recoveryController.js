const { randomBytes, createHash } = require("node:crypto");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const mail = require("../services/emailService");
const digest = value => createHash("sha256").update(value).digest("hex");
const address = value => typeof value === "string" ? value.trim().toLowerCase() : "";
const reply = { success:true, message:"If an account exists, a code will arrive shortly. Check your spam folder too." };

exports.requestCode = async (req,res) => {
  const email = address(req.body?.email);
  if (!mail.configured()) return res.status(503).json({message:"Email recovery is temporarily unavailable."});
  if (!/^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(email)) return res.status(400).json({message:"Enter a valid email address."});
  // Complete the response before contacting Brevo to avoid exposing account existence.
  const code = randomBytes(16).toString("hex");
  const hash = digest(code);
  const now = Date.now();
  const user = await User.findOneAndUpdate({email,$or:[{resetSentAt:null},{resetSentAt:{$lte:new Date(now-120000)}}]},
    {$set:{resetHash:hash,resetExpires:new Date(now+900000),resetSentAt:new Date(now)}},
    {returnDocument:"after",projection:{_id:1}});
  res.status(202).json(reply);
  if (!user) return;
  try {
    await mail.sendApplicationEmail({to:email,subject:"Your Job Orbit password reset code",
      intro:"Copy this code into Job Orbit within 15 minutes to reset your password.\n\n"+code+"\n\nNever share this code. If you did not request it, ignore this email."});
  } catch (e) {
    console.warn("Recovery email unconfirmed",e.status||e.name);
    if ([400,401,403,422,429].includes(e.status)) await User.updateOne({_id:user._id,resetHash:hash},
      {$unset:{resetHash:1,resetExpires:1}}).catch(()=>{});
  }
};

exports.reset = async (req,res) => {
  const {code,password} = req.body||{};
  const email = address(req.body?.email);
  const invalid = () => res.status(400).json({message:"Invalid or expired code. Request a new code and try again."});
  if (typeof code!=="string" || !/^[a-f0-9]{32}$/i.test(code.trim()) || !email) return invalid();
  if (typeof password!=="string" || password.length<10 || Buffer.byteLength(password)>72)
    return res.status(422).json({message:"Use at least 10 characters and at most 72 bytes."});
  const hash = await bcrypt.hash(password,10);
  const result = await User.updateOne({email,resetHash:digest(code.trim().toLowerCase()),resetExpires:{$gt:new Date()}},
    {$set:{password:hash,refreshTokenHash:null},$inc:{sessionVersion:1},$unset:{resetHash:1,resetExpires:1,resetSentAt:1}});
  if (!result.modifiedCount) return invalid();
  return res.json({success:true,message:"Password updated. Sign in with your new password."});
};
