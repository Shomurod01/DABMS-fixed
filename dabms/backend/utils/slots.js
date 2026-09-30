const Doctor      = require('../models/Doctor');
const Appointment = require('../models/Appointment');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

// slots are stored as plain "YYYY-MM-DD" / "HH:mm" strings, so "now" has to be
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

// mark a slot as booked in ONE atomic step, so two patients can't grab the same slot.
// returns null if the slot doesn't exist or somebody else already took it.
const claimSlot = (doctorId, date, time) =>
  Doctor.findOneAndUpdate(
    { _id: doctorId, slots: { $elemMatch: { date, startTime: time, isBooked: false } } },
    { $set: { 'slots.$.isBooked': true } },
    { new: true }
  );

// free a slot again (cancellations, failed bookings)
const releaseSlot = (doctorId, date, time) =>
  Doctor.updateOne(
    { _id: doctorId },
    { $set: { 'slots.$[s].isBooked': false } },
    { arrayFilters: [{ 's.date': date, 's.startTime': time }] }
  );

// cancel a pending/confirmed appointment and free its slot.
// returns null when nothing matched (wrong id, not yours, or already finished)
const cancelAppointmentAtomically = async (filter, reason, cancelledBy) => {
  const appointment = await Appointment.findOneAndUpdate(
    { ...filter, status: { $in: ['pending', 'confirmed'] } },
    { $set: { status: 'cancelled', cancelReason: reason || '', cancelledBy } },
    { new: true }
  );
  if (!appointment) return null;
  await releaseSlot(appointment.doctor, appointment.slotDate, appointment.slotTime);
  return appointment;
};

module.exports = {
  DATE_RE, TIME_RE, nowInClinic, isPastSlot,
  claimSlot, releaseSlot, cancelAppointmentAtomically,
};
