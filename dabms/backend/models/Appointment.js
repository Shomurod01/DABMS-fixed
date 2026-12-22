const db     = require('../config/db');
const Doctor = require('./Doctor');
const { AppError }   = require('../middleware/errorMiddleware');
const { conditions } = require('../utils/query');

const STATUSES = ['pending', 'confirmed', 'completed', 'cancelled'];

const COLUMNS_SQL = `a.*, to_char(a.slot_time, 'HH24:MI') as slot_time_text`;

// the appointment with its patient and doctor attached
const DETAILS_SQL = `select ${COLUMNS_SQL},
    json_build_object('_id', p.id, 'name', p.name, 'email', p.email, 'profileImage', p.profile_image,
      'phone', p.phone, 'gender', p.gender, 'dob', p.dob,
      'address', json_build_object('line1', p.address_line1, 'line2', p.address_line2)) as patient,
    json_build_object('_id', d.id, 'speciality', d.speciality, 'degree', d.degree, 'experience', d.experience,
      'about', d.about, 'fees', d.fees,
      'address', json_build_object('line1', d.address_line1, 'line2', d.address_line2),
      'available', d.available, 'isVerified', d.is_verified,
      'user', json_build_object('_id', u.id, 'name', u.name, 'email', u.email,
        'profileImage', u.profile_image, 'phone', u.phone)) as doctor
  from dabms.appointments a
  join dabms.users   p on p.id = a.patient_id
  join dabms.doctors d on d.id = a.doctor_id
  join dabms.users   u on u.id = d.user_id`;

const toAppointment = (row) => row && {
  _id:      row.id,
  patient:  row.patient ?? row.patient_id,
  doctor:   row.doctor ?? row.doctor_id,
  slotDate: row.slot_date,
  slotTime: row.slot_time_text,
  status:   row.status,
  amount:   row.amount,
  payment: {
    status:        row.payment_status,
    method:        row.payment_method,
    transactionId: row.transaction_id,
    paypalOrderId: row.paypal_order_id,
    paidAt:        row.paid_at ?? undefined,
  },
  notes:        row.notes,
  cancelReason: row.cancel_reason ?? undefined,
  cancelledBy:  row.cancelled_by,
  patientData:  row.patient_data,
  doctorData:   row.doctor_data,
  isRead:       row.is_read,
  createdAt:    row.created_at,
  updatedAt:    row.updated_at,
};

// "only this patient's" / "only this doctor's" limits, shared by every lookup
const scopeConditions = ({ id, patientId, doctorId, status }) => {
  const c = conditions();
  if (id !== undefined)        c.add((p) => `a.id = ${p}`, id);
  if (patientId !== undefined) c.add((p) => `a.patient_id = ${p}`, patientId);
  if (doctorId !== undefined)  c.add((p) => `a.doctor_id = ${p}`, doctorId);
  if (status !== undefined)    c.add((p) => `a.status = ${p}`, status);
  return c;
};

const findWithDetails = async (id) => {
  const { rows } = await db.query(`${DETAILS_SQL} where a.id = $1`, [id]);
  return toAppointment(rows[0]);
};

const exists = async (scope) => {
  const c = scopeConditions(scope);
  const { rowCount } = await db.query(`select 1 from dabms.appointments a ${c.where()}`, c.values);
  return rowCount > 0;
};

const hasLiveBooking = async (patientId, doctorId, slotDate, slotTime) => {
  const { rowCount } = await db.query(
    `select 1 from dabms.appointments
      where patient_id = $1 and doctor_id = $2 and slot_date = $3 and slot_time = $4
        and status in ('pending', 'confirmed')`,
    [patientId, doctorId, slotDate, slotTime]
  );
  return rowCount > 0;
};

const ORDER = {
  newest: 'a.created_at desc, a.id',
  visit:  'a.slot_date desc, a.slot_time desc, a.id',
};

// leave out `limit` to get everything
const list = async ({ order = 'newest', limit = null, skip = 0, ...scope }) => {
  const c = scopeConditions(scope);
  const [{ rows }, count] = await Promise.all([
    db.query(`${DETAILS_SQL} ${c.where()} order by ${ORDER[order]} limit ${limit} offset ${skip}`, c.values),
    db.query(`select count(*)::int as total from dabms.appointments a ${c.where()}`, c.values),
  ]);
  return { appointments: rows.map(toAppointment), total: count.rows[0].total };
};

// how many appointments have each status, plus earnings from completed paid ones
const stats = async (scope) => {
  const c = scopeConditions(scope);
  const { rows } = await db.query(
    `select count(*)::int as total,
       ${STATUSES.map((s) => `(count(*) filter (where a.status = '${s}'))::int as ${s}`).join(', ')},
       coalesce(sum(a.amount) filter (where a.status = 'completed' and a.payment_status = 'paid'), 0) as earnings
     from dabms.appointments a ${c.where()}`, c.values
  );
  return rows[0];
};

const totalRevenue = async () => {
  const { rows } = await db.query(
    `select coalesce(sum(amount), 0) as total from dabms.appointments where payment_status = 'paid'`
  );
  return rows[0].total;
};

// the newest 12 months that had paid appointments, oldest first for the chart
const monthlyRevenue = async () => {
  const { rows } = await db.query(
    `select extract(year from created_at at time zone 'UTC')::int as year,
            extract(month from created_at at time zone 'UTC')::int as month,
            sum(amount) as total, count(*)::int as count
       from dabms.appointments where payment_status = 'paid'
      group by 1, 2 order by 1 desc, 2 desc limit 12`
  );
  return rows.reverse().map(({ year, month, total, count }) => ({ _id: { year, month }, total, count }));
};

const patientsOf = async (doctorId) => {
  const { rows } = await db.query(
    `select u.id as "_id", u.name, u.email, u.profile_image as "profileImage", u.phone, u.gender, u.dob
       from dabms.users u
      where exists (select 1 from dabms.appointments a where a.patient_id = u.id and a.doctor_id = $1)
      order by u.name, u.id`, [doctorId]
  );
  return rows;
};

// takes the slot and saves the appointment together: if either fails, neither happens
const book = ({ patientId, doctorId, slotDate, slotTime, amount, notes, patientData, doctorData }) =>
  db.transaction(async (client) => {
    const claimed = await Doctor.claimSlot(client, doctorId, slotDate, slotTime);
    if (!claimed) throw new AppError('That time slot is no longer available', 400);

    const { rows } = await client.query(
      `insert into dabms.appointments as a
         (patient_id, doctor_id, slot_date, slot_time, amount, notes, patient_data, doctor_data)
       values ($1, $2, $3, $4, $5, $6, $7, $8) returning ${COLUMNS_SQL}`,
      [patientId, doctorId, slotDate, slotTime, amount, notes, patientData, doctorData]
    );
    return toAppointment(rows[0]);
  });

const confirm = async (id, doctorId) => {
  const { rows } = await db.query(
    `update dabms.appointments a set status = 'confirmed'
      where id = $1 and doctor_id = $2 and status = 'pending' returning ${COLUMNS_SQL}`, [id, doctorId]
  );
  return toAppointment(rows[0]);
};

// status flips confirmed → completed exactly once, so earnings can't be counted twice.
// a visit that wasn't paid online is assumed to be paid in cash.
const complete = (id, doctorId) =>
  db.transaction(async (client) => {
    const { rows } = await client.query(
      `update dabms.appointments a
          set status = 'completed',
              payment_method = case when payment_status = 'paid' then payment_method else 'cash' end,
              paid_at        = case when payment_status = 'paid' then paid_at else now() end,
              payment_status = 'paid'
        where id = $1 and doctor_id = $2 and status = 'confirmed' returning ${COLUMNS_SQL}`, [id, doctorId]
    );
    if (!rows[0]) return undefined;
    await client.query(
      `update dabms.doctors
          set completed_appointments = completed_appointments + 1, total_earnings = total_earnings + $2
        where id = $1`, [doctorId, rows[0].amount]
    );
    return toAppointment(rows[0]);
  });

// cancel a pending/confirmed appointment and free its slot, together.
// returns nothing when no appointment matched (wrong id, not yours, or already finished)
const cancel = ({ id, patientId, doctorId }, reason, cancelledBy) =>
  db.transaction(async (client) => {
    const c = scopeConditions({ id, patientId, doctorId });
    const { rows } = await client.query(
      `update dabms.appointments a
          set status = 'cancelled', cancel_reason = ${c.param(reason || '')}, cancelled_by = ${c.param(cancelledBy)}
        ${c.where()} and a.status in ('pending', 'confirmed') returning ${COLUMNS_SQL}`, c.values
    );
    const appointment = toAppointment(rows[0]);
    if (appointment) await Doctor.releaseSlot(client, appointment.doctor, appointment.slotDate, appointment.slotTime);
    return appointment;
  });

const savePayPalOrder = (id, orderId) =>
  db.query('update dabms.appointments set paypal_order_id = $2 where id = $1', [id, orderId]);

// The money has been taken, so the payment is always recorded. The visit is only confirmed
// if it's still waiting — it may have been cancelled while the patient was paying.
const markPaidWithPayPal = async (id, transactionId) => {
  const { rows } = await db.query(
    `update dabms.appointments a
        set payment_status = 'paid', payment_method = 'paypal', transaction_id = $2, paid_at = now(),
            status = case when status = 'pending' then 'confirmed' else status end
      where id = $1 returning ${COLUMNS_SQL}`, [id, transactionId]
  );
  return toAppointment(rows[0]);
};

module.exports = {
  STATUSES, findWithDetails, exists, hasLiveBooking, list, stats, totalRevenue, monthlyRevenue, patientsOf,
  book, confirm, complete, cancel, savePayPalOrder, markPaidWithPayPal,
};
