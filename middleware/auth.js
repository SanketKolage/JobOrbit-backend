const User = require("../models/User");
const jwt = require("jsonwebtoken");

const JWT_SECRET = process.env.JWT_SECRET || (process.env.NODE_ENV === "production" ? null : "local-development-only-jwt-secret");
if (!JWT_SECRET) throw new Error("JWT_SECRET must be configured in production.");

module.exports = async function authMiddleware(req, res, next) {
  try {
    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;

    if (!token) {
      return res.status(401).json({ success: false, message: "Authentication required" });
    }

    const decoded = jwt.verify(token, JWT_SECRET);
    if (decoded.tokenType !== "access" || !decoded.sub) {
      return res.status(401).json({ success: false, message: "Invalid token type" });
    }

    const current = await User.findById(decoded.sub).select("role sessionVersion");
    if (!current || (decoded.version ?? 0) !== (current.sessionVersion ?? 0)) {
      return res.status(401).json({success:false,message:"Session expired. Please sign in again."});
    }
    req.user = {
      id: decoded.sub,
      email: decoded.email,
      role: current.role || "user",
    };

    return next();
  } catch (error) {
    return res.status(401).json({ success: false, message: "Invalid or expired token" });
  }
};

module.exports.requireAdmin = function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== "admin") {
    return res.status(403).json({ success: false, message: "Admin access required" });
  }
  return next();
};
