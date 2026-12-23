const express = require("express");
const { signup, login, logout, refreshToken, getCurrentUser } = require("../controllers/authController");
const authMiddleware = require("../middleware/auth");
const rateLimit = require("../middleware/rateLimit");

const router = express.Router();

const recovery = require("../controllers/recoveryController");
router.post("/forgot-password", rateLimit({limit:5,windowMs:900000}), recovery.requestCode);
router.post("/reset-password", rateLimit({limit:10,windowMs:900000}), recovery.reset);

router.post("/signup", rateLimit({ limit: 5, windowMs: 60 * 60 * 1000 }), signup);
router.post("/login", rateLimit({ limit: 10, windowMs: 15 * 60 * 1000 }), login);
router.post("/logout", authMiddleware, logout);
router.post("/refresh", rateLimit({ limit: 20, windowMs: 15 * 60 * 1000 }), refreshToken);
router.get("/me", authMiddleware, getCurrentUser);

module.exports = router;
