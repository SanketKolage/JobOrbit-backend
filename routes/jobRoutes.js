const express = require("express");
const router = express.Router();
const authMiddleware = require("../middleware/auth");
const {
  searchJobs,
  getJobs,
  getJob,
  scoreJob,
  toggleSave,
  hideJob,
} = require("../controllers/jobController");

router.use(authMiddleware);
router.post("/search", require("../middleware/rateLimit")({ limit: 12, windowMs: 900000 }), searchJobs);
router.get("/", getJobs);
router.get("/:id", getJob);
router.post("/:id/score", scoreJob);
router.patch("/:id/save", toggleSave);
router.patch("/:id/hide", hideJob);

module.exports = router;
