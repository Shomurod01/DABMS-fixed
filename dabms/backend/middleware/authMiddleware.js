const jwt  = require('jsonwebtoken');
const User = require('../models/User');

const UUID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// check if the request has a valid token before letting it through
const protect = async (req, res, next) => {
  let token;

  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    token = req.headers.authorization.split(' ')[1];
  }

  if (!token) {
    return res.status(401).json({ success: false, message: 'You need to be logged in to do that' });
  }

  let userId;
  try {
    userId = jwt.verify(token, process.env.JWT_SECRET).id;
  } catch (error) {
    return res.status(401).json({ success: false, message: 'Your session has expired. Please log in again.' });
  }

  // logins from before the move to Supabase carry an old-style id: ask those people to log in again
  if (!UUID_RE.test(userId)) {
    return res.status(401).json({ success: false, message: 'Your session has expired. Please log in again.' });
  }

  try {
    req.user = await User.findById(userId);

    if (!req.user) {
      return res.status(401).json({ success: false, message: 'This account no longer exists' });
    }

    if (!req.user.isActive) {
      return res.status(401).json({ success: false, message: 'Your account has been disabled. Please contact support.' });
    }

    next();
  } catch (error) {
    // the database is unreachable — that's our problem, not a reason to log the user out
    next(error);
  }
};

// only let through users with the right role
const authorize = (...roles) => {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: `You don't have permission to do this`,
      });
    }
    next();
  };
};

const adminOnly   = authorize('admin');
const doctorOnly  = authorize('doctor');
const patientOnly = authorize('patient');
const doctorOrAdmin = authorize('doctor', 'admin');

module.exports = { protect, authorize, adminOnly, doctorOnly, patientOnly, doctorOrAdmin };
