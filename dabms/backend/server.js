const path = require('path');
const fs   = require('fs');
const express  = require('express');
const cors     = require('cors');
const dotenv   = require('dotenv');

dotenv.config();

const { errorHandler, apiNotFound } = require('./middleware/errorMiddleware');
const { rateLimit }       = require('./utils/rateLimit');
const { allowedOrigins }  = require('./utils/urls');
const { query, connectDB, closeDB } = require('./config/db');

const app = express();

// Render (and most hosts) put a proxy in front of the app
app.set('trust proxy', 1);
app.disable('x-powered-by');

const origins = allowedOrigins();
app.use(cors({
  // requests without an Origin header (same-origin, curl, health checks) are always fine
  origin: (origin, cb) => cb(null, !origin || origins.includes(origin)),
  credentials: true,
}));

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  });
  next();
});

app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// slow down password guessing / spam sign-ups
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: 'Too many attempts. Please wait a few minutes and try again.',
});
['login', 'register', 'forgot-password', 'reset-password'].forEach((p) =>
  app.use(`/api/auth/${p}`, authLimiter)
);

app.use('/api/auth',         require('./routes/authRoutes'));
app.use('/api/patient',      require('./routes/patientRoutes'));
app.use('/api/doctor',       require('./routes/doctorRoutes'));
app.use('/api/admin',        require('./routes/adminRoutes'));
app.use('/api/appointments', require('./routes/appointmentRoutes'));
app.use('/api/payment',      require('./routes/paymentRoutes'));

app.get('/api/health', async (req, res) => {
  const connected = await query('select 1').then(() => true, () => false);
  res.json({
    status: 'OK',
    db: connected ? 'connected' : 'disconnected',
    timestamp: new Date(),
  });
});

app.use('/api', apiNotFound);

// In production the built React app is served from here too, so the whole thing
// runs as ONE service (no CORS setup, no separate static site, deep links work).
const clientDist = path.join(__dirname, '..', 'frontend', 'dist');
if (process.env.SERVE_FRONTEND !== 'false' && fs.existsSync(path.join(clientDist, 'index.html'))) {
  app.use('/assets', express.static(path.join(clientDist, 'assets'), { maxAge: '1y', immutable: true }));
  app.use(express.static(clientDist, { index: false }));
  // anything that isn't the API, an upload, or a file (has an extension) is a React route
  app.get(/^\/(?!api\/|uploads\/)(?!.*\.\w+$).*/, (req, res) => {
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

app.use((req, res) => {
  res.status(404).json({ success: false, message: 'This route does not exist' });
});

app.use(errorHandler);

const start = async () => {
  // stop early with a clear message instead of failing later
  const missing = ['DATABASE_URL', 'JWT_SECRET'].filter((k) => !process.env[k]);
  if (missing.length) {
    console.error(`Missing required environment variable(s): ${missing.join(', ')}`);
    process.exit(1);
  }
  if (process.env.NODE_ENV === 'production' && process.env.JWT_SECRET.length < 32) {
    console.error('JWT_SECRET must be at least 32 characters long in production');
    process.exit(1);
  }

  const PORT = process.env.PORT || 5000;

  try {
    await connectDB();
    console.log('Supabase database connected');
  } catch (err) {
    console.error('Could not use the Supabase database:', err.message);
    console.error(err.code === '42P01' || err.code === '3F000'
      ? 'The tables are missing. Run the SQL in supabase/migrations first (see DEPLOY.md).'
      : 'Check that DATABASE_URL is the "Session pooler" address from Supabase, with your real password, and that the project is not paused.');
    process.exit(1);
  }

  const server = app.listen(PORT, () => console.log(`Server running on port ${PORT}`));

  server.on('error', (err) => {
    console.error(err.code === 'EADDRINUSE' ? `Port ${PORT} is already in use.` : `Server error: ${err.message}`);
    process.exit(1);
  });

  // Render sends SIGTERM on every deploy — finish in-flight requests first
  process.on('SIGTERM', () => {
    server.close(() => closeDB().finally(() => process.exit(0)));
  });
};

if (require.main === module) start();

module.exports = app;
