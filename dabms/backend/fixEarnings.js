// One-off repair script: recomputes every doctor's totals from the appointments themselves.
// Safe to run more than once (the old version added to the totals on every run).
//   node fixEarnings.js
const dotenv = require('dotenv');
const { connectDB, query } = require('./config/db');

dotenv.config();

const fixDb = async () => {
  try {
    await connectDB();
    console.log('Database connected');

    // completed appointments must count as paid (cash at the clinic)
    const fixed = await query(
      `update dabms.appointments set payment_status = 'paid', payment_method = 'cash'
        where status = 'completed' and payment_status <> 'paid'`
    );
    console.log(`Marked ${fixed.rowCount} completed appointment(s) as paid.`);

    const totals = await query(
      `update dabms.doctors d
          set total_earnings = t.earnings, completed_appointments = t.visits
         from (select d2.id, coalesce(sum(a.amount), 0) as earnings, count(a.id) as visits
                 from dabms.doctors d2
                 left join dabms.appointments a on a.doctor_id = d2.id and a.status = 'completed'
                group by d2.id) t
        where t.id = d.id`
    );
    console.log(`Recalculated totals for ${totals.rowCount} doctor(s).`);
    process.exit(0);
  } catch (err) {
    console.error('Error fixing DB:', err);
    process.exit(1);
  }
};

fixDb();
