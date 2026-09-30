// where the frontend lives. On Render, RENDER_EXTERNAL_URL is set automatically,
// so the app works out of the box when the API also serves the frontend.
const splitUrls = (value) =>
  (value || '').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);

const frontendUrl = () =>
  splitUrls(process.env.FRONTEND_URL)[0] ||
  splitUrls(process.env.RENDER_EXTERNAL_URL)[0] ||
  'http://localhost:5173';

const allowedOrigins = () => [
  ...splitUrls(process.env.FRONTEND_URL),
  ...splitUrls(process.env.RENDER_EXTERNAL_URL),
  'http://localhost:5173',
];

module.exports = { frontendUrl, allowedOrigins };
