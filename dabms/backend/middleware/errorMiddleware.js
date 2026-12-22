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

const DATABASE_ERRORS = {
  '22P02': { statusCode: 404, message: 'Could not find what you were looking for' }, // an id that isn't a valid id
  '22007': { statusCode: 400, message: 'That date or time is not valid' },
  '22008': { statusCode: 400, message: 'That date or time is not valid' },           // e.g. 31 February
  '22021': { statusCode: 400, message: 'Some of the text you entered is not valid' },
  '23505': { statusCode: 400, message: 'That value is already taken' },
  '23514': { statusCode: 400, message: 'Some of the details you entered are not valid' },
};
const UNIQUE_MESSAGES = {
  users_email_key:              'That email is already taken',
  appointments_one_live_booking: 'That time slot is no longer available',
};

// sits at the bottom of the middleware stack and handles any error that bubbles up
const errorHandler = (err, req, res, next) => {
  let statusCode = err.statusCode || err.status || 500;
  let message    = err.message;

  // Postgres error codes: https://www.postgresql.org/docs/current/errcodes-appendix.html
  const known = DATABASE_ERRORS[err.code];
  if (known)                              { statusCode = known.statusCode; message = UNIQUE_MESSAGES[err.constraint] || known.message; }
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
