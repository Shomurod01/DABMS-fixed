const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

// slots are handled as plain "YYYY-MM-DD" / "HH:mm" strings, so "now" has to be
// worked out in the clinic's timezone (the server itself runs in UTC on Render)
const clinicTimezone = () => {
  const tz = process.env.APP_TIMEZONE || 'Europe/Warsaw';
  try { new Intl.DateTimeFormat('en-CA', { timeZone: tz }); return tz; } catch { return 'UTC'; }
};

const nowInClinic = () => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: clinicTimezone(),
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date());
  const get = (type) => parts.find((p) => p.type === type).value;
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
};

const isPastSlot = (date, time) => {
  const now = nowInClinic();
  return date < now.date || (date === now.date && time <= now.time);
};

module.exports = { DATE_RE, TIME_RE, nowInClinic, isPastSlot };
