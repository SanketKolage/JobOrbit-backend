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
        const user = await User.findOne({ _id: profile.userId, "subscription.plan": "pro", "subscription.status": "active", $or: [{ "subscription.currentPeriodEnd": null }, { "subscription.currentPeriodEnd": { $gt: new Date() } }] }).select("_id");
        if (!user) {
          profile.jobAlertsEnabled = false;
          await profile.save();
          continue;
        }
        const role = profile.preferredJobTitles?.[0] || profile.currentRole || "software developer";
        const skills = (profile.preferredTechnologies?.length ? profile.preferredTechnologies : profile.technicalSkills || []).slice(0, 3).join(" ");
        const locations = (profile.preferredLocations?.length ? profile.preferredLocations : [profile.location]).filter(Boolean).slice(0, 2);
        const jobs = await searchJobs({ query: `${role} ${skills}`.trim(), location: locations[0], isRemote: profile.remotePreference === "remote", page: 1, numPages: 1 });
        const saved = await upsertUniqueJobs(jobs.map((job) => ({ ...job, externalId: job.externalId || job.sourceJobId, sourceJobId: job.sourceJobId || job.externalId, userId: user._id })), user._id);
        const freshCount = saved.filter((job) => new Date(job.createdAt || 0) > cutoff).length;
        if (freshCount > 0) {
          await Notification.create({ userId: user._id, title: "New jobs found for your profile", message: `${freshCount} job${freshCount === 1 ? "" : "s"} matched ${role}. Review them in Find Jobs.`, type: "success", metadata: { route: "/jobs", count: freshCount } });
        }
        profile.lastJobAlertAt = new Date();
        await profile.save();
      } catch (error) {
        console.error("Job alert run failed for profile", String(profile.userId), error.message);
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
