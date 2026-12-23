const express = require("express");
const router = express.Router();
const authMiddleware = require("../middleware/auth");
const requirePro = require("../middleware/requirePro");
const {
  createApplication,
  getApplications,
  getApplication,
  updateStatus,
  generateCoverLetter,
  generateTailoring,
  sendEmail,
  addFollowUp,
  addInterview,
  updateCoverLetter,
  deleteApplication,
  getStats,
  autoApplyJobs,
} = require("../controllers/applicationController");

router.use(authMiddleware);
router.get("/stats", getStats);
router.post("/auto-apply", autoApplyJobs);
router.post("/", createApplication);
router.get("/", getApplications);
router.get("/:id", getApplication);
router.patch("/:id/status", updateStatus);
router.post("/:id/cover-letter", requirePro, generateCoverLetter);
router.patch("/:id/cover-letter", updateCoverLetter);
router.post("/:id/tailoring", requirePro, generateTailoring);
router.post("/:id/send-email", requirePro, require("../middleware/rateLimit")({limit: 5, windowMs: 3600000}), sendEmail);
router.post("/:id/follow-up", require("../middleware/rateLimit")({limit:5,windowMs:3600000}), (req,res,next)=>req.body?.type==="email"?requirePro(req,res,next):next(), addFollowUp);
router.post("/:id/interview", addInterview);
router.delete("/:id", deleteApplication);

module.exports = router;
