const db = require('../config/db');
const { doctorRules, checkFields } = require('../utils/validate');
const { containsPattern, conditions, assignments, flattenAddress } = require('../utils/query');

const COLUMNS = {
  speciality: 'speciality', degree: 'degree', experience: 'experience', about: 'about', fees: 'fees',
  addressLine1: 'address_line1', addressLine2: 'address_line2', available: 'available',
};

// slots as a JSON list, in the "YYYY-MM-DD" / "HH:mm" text the frontend works with
const SLOTS_SQL = `coalesce((
  select json_agg(json_build_object(
    '_id', s.id, 'date', to_char(s.slot_date, 'YYYY-MM-DD'),
    'startTime', to_char(s.start_time, 'HH24:MI'), 'endTime', to_char(s.end_time, 'HH24:MI'),
    'isBooked', s.is_booked) order by s.slot_date, s.start_time)
  from dabms.doctor_slots s where s.doctor_id = d.id), '[]'::json) as slots`;

// the account fields that may be shown next to a doctor
const USER_SQL = `json_build_object(
  '_id', u.id, 'name', u.name, 'email', u.email, 'profileImage', u.profile_image,
  'phone', u.phone, 'gender', u.gender, 'isActive', u.is_active) as "user"`;

const pick = (obj, keys) => obj && Object.fromEntries(['_id', ...keys].map((k) => [k, obj[k]]));

const toDoctor = (row) => row && {
  _id:                   row.id,
  user:                  row.user ?? row.user_id,
  speciality:            row.speciality,
  degree:                row.degree,
  experience:            row.experience,
  about:                 row.about ?? undefined,
  fees:                  row.fees,
  address:               { line1: row.address_line1, line2: row.address_line2 },
  available:             row.available,
  isVerified:            row.is_verified,
  slots:                 row.slots,
  totalEarnings:         row.total_earnings,
  completedAppointments: row.completed_appointments,
  createdAt:             row.created_at,
  updatedAt:             row.updated_at,
};

// one doctor with their slots; `user` is the account's id
const findOneBy = async (column, value, client = db) => {
  const { rows } = await client.query(
    `select d.*, ${SLOTS_SQL} from dabms.doctors d where d.${column} = $1`, [value]
  );
  return toDoctor(rows[0]);
};
const findById     = (id, client) => findOneBy('id', id, client);
const findByUserId = (userId)     => findOneBy('user_id', userId);

// one doctor with their slots and account details
const findWithUser = async (id) => {
  const { rows } = await db.query(
    `select d.*, ${SLOTS_SQL}, ${USER_SQL}
       from dabms.doctors d join dabms.users u on u.id = d.user_id where d.id = $1`, [id]
  );
  return toDoctor(rows[0]);
};

const create = async ({ user, isVerified = false, slots = [], ...input }, client = db) => {
  const { speciality = '', degree = '', experience = '', fees = '' } = input;
  const f = checkFields(doctorRules, { ...input, speciality, degree, experience, fees });
  const { rows } = await client.query(
    `insert into dabms.doctors
       (user_id, speciality, degree, experience, about, fees, address_line1, address_line2, available, is_verified)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
    [user, f.speciality, f.degree, f.experience, f.about ?? null, f.fees,
      f.address?.line1 ?? '', f.address?.line2 ?? '', f.available ?? true, isVerified]
  );
  await insertSlots(client, rows[0].id, slots);
  return findById(rows[0].id, client);
};

const update = async (id, input) => {
  const { sql, values } = assignments(COLUMNS, flattenAddress(checkFields(doctorRules, input)), 2);
  if (sql) await db.query(`update dabms.doctors set ${sql} where id = $1`, [id, ...values]);
  return findById(id);
};

const toggleVerified = async (id) => {
  const { rows } = await db.query(
    'update dabms.doctors set is_verified = not is_verified where id = $1 returning is_verified', [id]
  );
  return rows[0] && { isVerified: rows[0].is_verified };
};

// what visitors see: verified, available doctors whose account is switched on
const listPublic = async ({ speciality, search, limit, skip }) => {
  const c = conditions();
  c.add((p) => `d.is_verified and d.available and u.is_active and u.role = ${p}`, 'doctor');
  if (search)     c.add((p) => `u.name ilike ${p}`, containsPattern(search));
  if (speciality) c.add((p) => `d.speciality ilike ${p}`, containsPattern(speciality));
  const from = `from dabms.doctors d join dabms.users u on u.id = d.user_id ${c.where()}`;

  const [{ rows }, count] = await Promise.all([
    db.query(`select d.*, ${USER_SQL} ${from} order by d.created_at desc, d.id limit ${limit} offset ${skip}`, c.values),
    db.query(`select count(*)::int as total ${from}`, c.values),
  ]);
  const doctors = rows.map(toDoctor).map(({ slots, totalEarnings, completedAppointments, ...d }) => ({
    ...d, user: pick(d.user, ['name', 'profileImage', 'gender']),
  }));
  return { doctors, total: count.rows[0].total };
};

const listAll = async ({ verified, limit, skip }) => {
  const c = conditions();
  if (verified !== undefined) c.add((p) => `d.is_verified = ${p}`, verified);
  const [{ rows }, count] = await Promise.all([
    db.query(
      `select d.*, ${SLOTS_SQL}, ${USER_SQL} from dabms.doctors d join dabms.users u on u.id = d.user_id
       ${c.where()} order by d.created_at desc, d.id limit ${limit} offset ${skip}`, c.values
    ),
    db.query(`select count(*)::int as total from dabms.doctors d ${c.where()}`, c.values),
  ]);
  return { doctors: rows.map(toDoctor), total: count.rows[0].total };
};

const specialities = async () => {
  const { rows } = await db.query(
    'select distinct speciality from dabms.doctors where is_verified order by speciality'
  );
  return rows.map((r) => r.speciality);
};

const counts = async () => {
  const { rows } = await db.query(
    'select count(*)::int as total, (count(*) filter (where not is_verified))::int as unverified from dabms.doctors'
  );
  return rows[0];
};

// ─── Slots ────────────────────────────────────────────────────────────────────

// a time that already exists (because it's booked) is left as it is
const insertSlots = (client, doctorId, slots) =>
  client.query(
    `insert into dabms.doctor_slots (doctor_id, slot_date, start_time, end_time)
     select $1, * from unnest($2::date[], $3::time[], $4::time[])
     on conflict (doctor_id, slot_date, start_time) do nothing`,
    [doctorId, slots.map((s) => s.date), slots.map((s) => s.startTime), slots.map((s) => s.endTime)]
  );

// replace the free slots on the given dates; booked ones stay
const replaceFreeSlots = (doctorId, dates, slots) =>
  db.transaction(async (client) => {
    await client.query(
      'delete from dabms.doctor_slots where doctor_id = $1 and slot_date = any($2::date[]) and not is_booked',
      [doctorId, dates]
    );
    await insertSlots(client, doctorId, slots);
    return (await findById(doctorId, client)).slots;
  });

// mark a slot as booked in ONE atomic step, so two patients can't grab the same slot.
// returns false if the slot doesn't exist or somebody else already took it.
const claimSlot = async (client, doctorId, date, time) => {
  const { rowCount } = await client.query(
    `update dabms.doctor_slots set is_booked = true
      where doctor_id = $1 and slot_date = $2 and start_time = $3 and not is_booked`,
    [doctorId, date, time]
  );
  return rowCount === 1;
};

const releaseSlot = (client, doctorId, date, time) =>
  client.query(
    'update dabms.doctor_slots set is_booked = false where doctor_id = $1 and slot_date = $2 and start_time = $3',
    [doctorId, date, time]
  );

module.exports = {
  pick, findById, findByUserId, findWithUser, create, update, toggleVerified,
  listPublic, listAll, specialities, counts, replaceFreeSlots, claimSlot, releaseSlot,
};
