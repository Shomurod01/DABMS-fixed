// One-off repair script: recomputes every doctor's totals from the appointments themselves.
// Safe to run more than once (the old version added to the totals on every run).
//   node fixEarnings.js
const mongoose = require('mongoose');
const dotenv = require('dotenv');
const Appointment = require('./models/Appointment');
const Doctor = require('./models/Doctor');

dotenv.config();

const fixDb = async () => {
  try {
    await mongoose.connect(process.env.MONGODB_URI);
    console.log('MongoDB connected');

    // completed appointments must count as paid (cash at the clinic)
    const fixed = await Appointment.updateMany(
      { status: 'completed', 'payment.status': { $ne: 'paid' } },
      { $set: { 'payment.status': 'paid', 'payment.method': 'cash' } }
    );
    console.log(`Marked ${fixed.modifiedCount} completed appointment(s) as paid.`);

    const totals = await Appointment.aggregate([
      { $match: { status: 'completed' } },
      { $group: { _id: '$doctor', earnings: { $sum: '$amount' }, count: { $sum: 1 } } },
    ]);

    await Doctor.updateMany({}, { $set: { totalEarnings: 0, completedAppointments: 0 } });
    for (const t of totals) {
      await Doctor.updateOne({ _id: t._id }, { $set: { totalEarnings: t.earnings, completedAppointments: t.count } });
    }

    console.log(`Recalculated totals for ${totals.length} doctor(s).`);
    process.exit(0);
  } catch (err) {
    console.error('Error fixing DB:', err);
    process.exit(1);
  }
};

fixDb();
