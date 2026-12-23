const test=require("node:test");
const assert=require("node:assert/strict");
process.env.RAPIDAPI_KEY="fixture";
process.env.PAYMENT_MODE="test";
const profiles=require("../models/UserProfile");
const User=require("../models/User");
const Resume=require("../models/Resume");
const Application=require("../models/Application");
const Notification=require("../models/Notification");
const jobs=require("../services/jobSearchService");
const dedup=require("../services/job/duplicateDetector.service");

test("Alert scheduler prepares at most five fresh Pro matches and sends no application",async t=>{
  const profile={userId:"fixture",preferredJobTitles:["Developer"],preferredLocations:["Pune"],prepareMatches:true,save:async()=>{}};
  t.mock.method(profiles,"find",()=>({select:()=>({limit:async()=>[{_id:"test"}]})}));
  t.mock.method(profiles,"findOneAndUpdate",async()=>profile);
  t.mock.method(profiles,"updateOne",async()=>assert.fail("Alert run failed"));
  let tier="pro";
  t.mock.method(User,"findOne",query=>({select:async()=>{
    assert.equal(query["subscription.mode"],"test");
    assert.ok(query["subscription.paidThrough"].$gt instanceof Date);
    return {_id:"fixture",subscription:{plan:tier}};
  }}));
  t.mock.method(jobs,"searchJobs",async({location})=>{
    assert.equal(location,"Pune");
    return Array.from({length:9},(_,i)=>({_id:i,createdAt:i===0?new Date(0):new Date(),isHidden:i===1,applyUrl:i===2?"":"https://example.invalid/jobs/"+i}));
  });
  t.mock.method(dedup,"upsertUniqueJobs",async rows=>rows);
  t.mock.method(Resume,"findOne",()=>({sort:()=>({select:async()=>({_id:"sample"})})}));
  const queue=[];
  t.mock.method(Application,"updateOne",async(query,update)=>queue.push(update.$setOnInsert));
  const notify=t.mock.method(Notification,"create",async()=>{});
  const {runJobAlerts}=require("../services/job/jobAlertScheduler.service");
  await runJobAlerts();
  assert.deepEqual(queue.map(x=>x.jobId),[3,4,5,6,7]);
  assert.ok(queue.every(x=>x.status==="ready" && x.resumeId==="sample"));
  tier="premium";
  await runJobAlerts();
  assert.equal(queue.length,5);
  assert.equal(notify.mock.callCount(),2);
});
