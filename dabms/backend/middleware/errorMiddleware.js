// a simple error class so we can throw errors with a status code attached
class AppError extends Error {
  constructor(message, statusCode) {
    super(message);
    this.statusCode = statusCode;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

// wraps async route handlers so we don't need try/catch everywhere
const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

// unknown /api routes
const apiNotFound = (req, res) => {
  res.status(404).json({ success: false, message: 'This route does not exist' });
};

// sits at the bottom of the middleware stack and handles any error that bubbles up
const errorHandler = (err, req, res, next) => {
  let statusCode = err.statusCode || err.status || 500;
  let message    = err.message;

  if (err.name === 'CastError')           { statusCode = 404; message = 'Could not find what you were looking for'; }
  if (err.code === 11000)                 { statusCode = 400; message = `That ${Object.keys(err.keyValue || {})[0] || 'value'} is already taken`; }
  if (err.name === 'ValidationError')     { statusCode = 400; message = Object.values(err.errors).map((v) => v.message).join(', '); }
  if (err.name === 'JsonWebTokenError')   { statusCode = 401; message = 'Invalid login token'; }
  if (err.name === 'TokenExpiredError')   { statusCode = 401; message = 'Your session has expired, please log in again'; }
  if (err.name === 'MulterError')         { statusCode = 400; message = err.code === 'LIMIT_FILE_SIZE' ? 'That file is too large' : err.message; }
  if (err.type === 'entity.parse.failed') { statusCode = 400; message = 'Request body is not valid JSON'; }

  // AppErrors carry a message meant for the user (even the 5xx ones, like "PayPal is down").
  // Anything else is a bug — log it fully and don't leak internals in production.
  if (statusCode >= 500 && !err.isOperational) {
    console.error(err.stack || err);
    if (process.env.NODE_ENV === 'production') message = 'Something went wrong on our end';
  } else if (statusCode >= 500) {
    console.error(`[${statusCode}] ${err.message}`);
  }

  res.status(statusCode).json({
    success: false,
    message: message || 'Something went wrong',
    ...(process.env.NODE_ENV === 'development' && statusCode >= 500 && { stack: err.stack }),
  });
};

module.exports = { AppError, asyncHandler, errorHandler, apiNotFound };
