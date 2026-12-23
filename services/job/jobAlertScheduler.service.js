const Application = require("../../models/Application");
const Resume = require("../../models/Resume");
const User = require("../../models/User");
const UserProfile = require("../../models/UserProfile");
const Notification = require("../../models/Notification");
const { searchJobs } = require("../jobSearchService");
const { upsertUniqueJobs } = require("./duplicateDetector.service");

const SIX_HOURS = 6 * 60 * 60 * 1000;
let running = false;

async function runJobAlerts() {
  if (running || !process.env.RAPIDAPI_KEY) return;
  running = true;
  try {
    const cutoff = new Date(Date.now() - SIX_HOURS);
    const pendingProfiles = await UserProfile.find({ jobAlertsEnabled: true, $or: [{ lastJobAlertAt: null }, { lastJobAlertAt: { $lte: cutoff } }] }).select("_id").limit(100);
    for (const candidate of pendingProfiles) {
      try {
        // Claim each profile atomically so multiple API replicas do not send duplicate alert batches.
        const profile = await UserProfile.findOneAndUpdate(
          { _id: candidate._id, jobAlertsEnabled: true, $or: [{ lastJobAlertAt: null }, { lastJobAlertAt: { $lte: cutoff } }] },
          { $set: { lastJobAlertAt: new Date() } }, { new: true }
        );
        if (!profile) continue;
        const user = await User.findOne({ _id: profile.userId, "subscription.mode": process.env.PAYMENT_MODE || "test", "subscription.plan": { $in: ["premium", "pro"] }, "subscription.paidThrough": { $gt: new Date() } }).select("_id subscription.plan");
        if (!user) {
          // Skip expired accounts without deleting their preferences.
          continue;
        }
        const role = profile.preferredJobTitles?.[0] || profile.currentRole || "software developer";
        const skills = (profile.preferredTechnologies?.length ? profile.preferredTechnologies : profile.technicalSkills || []).slice(0, 3).join(" ");
        const locations = (profile.preferredLocations?.length ? profile.preferredLocations : [profile.location]).filter(Boolean).slice(0, 2);
        const started = new Date();
        const jobs = await searchJobs({ query: `${role} ${skills}`.trim(), location: locations[0], isRemote: profile.remotePreference === "remote", page: 1, numPages: 1 });
        const saved = await upsertUniqueJobs(jobs.map((job) => ({ ...job, externalId: job.externalId || job.sourceJobId, sourceJobId: job.sourceJobId || job.externalId, userId: user._id })), user._id);
        const fresh = saved.filter(job => !job.isHidden && new Date(job.createdAt || 0) >= started);
        const freshCount = fresh.length;
        if (profile.prepareMatches && user.subscription.plan === "pro" && freshCount) {
          const resume = await Resume.findOne({ userId: user._id, status: "parsed" }).sort({ createdAt: -1 }).select("_id");
          if (resume) for (const job of fresh.filter(item => /^https:\/\//i.test(item.applyUrl)).slice(0, 5)) {
            const match = { userId: user._id, jobId: job._id };
            await Application.updateOne(match, { $setOnInsert: {
              ...match, resumeId: resume._id, status: "ready", applicationUrl: job.applyUrl,
              notes: "Matched from job alerts. Review and submit on the employer site."
            } }, { upsert: true });
          }
        }
        if (freshCount > 0) {
          await Notification.create({ userId: user._id, title: "New jobs found for your profile", message: `${freshCount} job${freshCount === 1 ? "" : "s"} matched ${role}. Review them in Find Jobs.`, type: "success", metadata: { route: "/jobs", count: freshCount } });
        }
        profile.lastJobAlertAt = new Date();
        await profile.save();
      } catch (error) {
        await UserProfile.updateOne({ _id: candidate._id }, { $set: { lastJobAlertAt: new Date(Date.now() - SIX_HOURS + 900000) } }).catch(() => {});
        console.error("Job alert run failed for profile", String(candidate._id), error.message);
      }
    }
  } finally {
    running = false;
  }
}

function start() {
  const timer = setInterval(() => runJobAlerts().catch((error) => console.error("Job scheduler error:", error.message)), 15 * 60 * 1000);
  timer.unref?.();
  runJobAlerts().catch((error) => console.error("Initial job scheduler run error:", error.message));
}

module.exports = { start, runJobAlerts };
