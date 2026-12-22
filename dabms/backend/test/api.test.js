// Runs the whole API against a real, EMPTY Postgres database that has the migration applied:
//   TEST_DATABASE_URL=postgresql://postgres@localhost:5432/dabms_test npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

if (!process.env.TEST_DATABASE_URL) throw new Error('Set TEST_DATABASE_URL to an empty test database');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.JWT_SECRET   = 'test-secret-test-secret-test-secret';
process.env.EMAIL_PASS   = '';
process.env.PAYPAL_CLIENT_ID     = 'id';
process.env.PAYPAL_CLIENT_SECRET = 'secret';

const jwt  = require('jsonwebtoken');
const app  = require('../server');
const db   = require('../config/db');
const User = require('../models/User');
const Appointment = require('../models/Appointment');

let server, base, admin, doctor, doctorId, patient, other;
const DAY = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);

const call = async (method, path, { token, body } = {}) => {
  const res = await realFetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, ...(await res.json()) };
};
const register = (name, email) =>
  call('POST', '/auth/register', { body: { name, email, password: 'secret1' } });
const book = (token, slotTime, extra) =>
  call('POST', '/appointments/book', { token, body: { doctorId, slotDate: DAY, slotTime, ...extra } });
const setSlots = (times) =>
  call('PUT', '/doctor/me/slots', {
    token: doctor,
    body: { dates: [DAY], slots: times.map((t) => ({ date: DAY, startTime: t, endTime: `${t.slice(0, 3)}59` })) },
  });
const freeTimes = async () => (await call('GET', `/doctor/${doctorId}`)).doctor.slots.map((s) => s.startTime);

const realFetch = global.fetch;

before(async () => {
  const { rows } = await db.query('select count(*)::int as n from dabms.users');
  assert.equal(rows[0].n, 0, 'the test database must be empty');
  server = app.listen(0);
  base   = `http://127.0.0.1:${server.address().port}/api`;

  await User.create({ name: 'Admin', email: 'admin@test.dev', password: 'secret1', role: 'admin' });
  admin   = (await call('POST', '/auth/login', { body: { email: 'ADMIN@test.dev', password: 'secret1' } })).token;
  patient = (await register('Pat One', 'Pat@Test.dev')).token;
  other   = (await register('Pat Two', 'two@test.dev')).token;
  const added = await call('POST', '/admin/doctors', {
    token: admin,
    body: { name: 'Doc 100% Real', email: 'doc@test.dev', password: 'secret1', speciality: 'Cardiologist',
      degree: 'MD', experience: '7', fees: '99.50', address: '{"line1":"Main 1","line2":"Town"}' },
  });
  assert.equal(added.status, 201);
  assert.equal(added.doctor.fees, 99.5);
  assert.equal(JSON.stringify(added).includes('$2'), false, 'password hash leaked');
  doctorId = added.doctor._id;
  doctor   = (await call('POST', '/auth/login', { body: { email: 'doc@test.dev', password: 'secret1' } })).token;
});

after(async () => {
  global.fetch = realFetch;
  server.close();
  await db.closeDB();
});

test('accounts: validation, duplicates, login and old tokens', async () => {
  assert.equal((await register('Again', 'pat@test.dev')).status, 400);
  assert.match((await register('X', 'x@test.dev')).message, /at least 2/);
  assert.match((await register('Xavier', 'nope')).message, /valid email/);
  assert.equal((await call('POST', '/auth/login', { body: { email: 'pat@test.dev', password: 'wrong1' } })).status, 401);
  assert.equal((await call('GET', '/auth/me')).status, 401);
  const old = jwt.sign({ id: '507f1f77bcf86cd799439011' }, process.env.JWT_SECRET);
  assert.equal((await call('GET', '/auth/me', { token: old })).status, 401);
});

test('profile update and password change', async () => {
  const { user } = await call('PUT', '/auth/update-profile', {
    token: other, body: { phone: '123', gender: 'Other', dob: '1990-02-03', address: { line1: 'A', line2: 'B' } },
  });
  assert.equal(user.dob, '1990-02-03');
  assert.deepEqual(user.address, { line1: 'A', line2: 'B' });
  assert.equal(user.name, 'Pat Two');
  assert.equal((await call('PUT', '/auth/update-profile', { token: other, body: { gender: 'zzz' } })).status, 400);
  const change = (currentPassword) =>
    call('PUT', '/auth/change-password', { token: other, body: { currentPassword, newPassword: 'secret2' } });
  assert.equal((await change('bad')).status, 400);
  assert.equal((await change('secret1')).status, 200);
  assert.equal((await call('POST', '/auth/login', { body: { email: 'two@test.dev', password: 'secret2' } })).status, 200);
});

test('password reset link works once and expires', async () => {
  const crypto = require('node:crypto');
  const hash = (t) => crypto.createHash('sha256').update(t).digest('hex');
  const { _id } = await User.findByEmail('two@test.dev');
  const reset = (t) => call('PUT', `/auth/reset-password/${t}`, { body: { password: 'secret3' } });
  await User.saveResetToken(_id, hash('old'), new Date(Date.now() - 1000));
  assert.equal((await reset('old')).status, 400);
  await User.saveResetToken(_id, hash('good'), new Date(Date.now() + 60000));
  assert.equal((await reset('good')).status, 200);
  assert.equal((await reset('good')).status, 400);
  assert.equal((await call('POST', '/auth/forgot-password', { body: { email: 'nobody@test.dev' } })).status, 200);
});

test('public doctor pages hide private details, and search is literal', async () => {
  const list = await call('GET', '/doctor/list?search=100%25');
  assert.equal(list.total, 1);
  assert.equal((await call('GET', '/doctor/list?search=1%25R')).total, 0);
  assert.equal((await call('GET', '/doctor/list?speciality=cardio')).total, 1);
  const one = await call('GET', `/doctor/${doctorId}`);
  for (const d of [list.doctors[0], one.doctor]) {
    assert.deepEqual(Object.keys(d.user).sort(), ['_id', 'gender', 'name', 'profileImage']);
    assert.equal('totalEarnings' in d, false);
  }
  assert.deepEqual((await call('GET', '/doctor/specialities')).specialities, ['Cardiologist']);
  assert.equal((await call('GET', '/doctor/not-an-id')).status, 404);
});

test('booking: one winner per slot, booked slots survive edits, cancelling frees them', async () => {
  assert.equal((await setSlots(['09:00', '10:00', '11:00'])).slots.length, 3);
  const race = await Promise.all([book(patient, '09:00'), book(other, '09:00'), book(patient, '09:00')]);
  assert.deepEqual(race.map((r) => r.status).sort(), [201, 400, 400]);
  assert.deepEqual(await freeTimes(), ['10:00', '11:00']);

  const { slots } = await setSlots(['12:00']);
  assert.deepEqual(slots.map((s) => [s.startTime, s.isBooked]), [['09:00', true], ['12:00', false]]);

  const winner = race.find((r) => r.status === 201).appointment;
  assert.equal(winner.slotDate, DAY);
  assert.equal(winner.slotTime, '09:00');
  assert.equal((await call('PUT', `/admin/appointments/${winner._id}/cancel`, { token: admin, body: {} })).status, 200);
  assert.equal((await call('PUT', `/admin/appointments/${winner._id}/cancel`, { token: admin, body: {} })).status, 400);
  assert.deepEqual(await freeTimes(), ['09:00', '12:00']);

  assert.equal((await book(patient, '12:00', { notes: 'x'.repeat(501) })).status, 400);
  assert.equal((await book(patient, '12:00', { slotDate: '2099-02-31' })).status, 400);
  assert.equal((await book(doctor, '12:00')).status, 403);
});

test('visit lifecycle: confirm, complete once, earnings and dashboards', async () => {
  const { appointment } = await book(patient, '12:00', { notes: 'hi' });
  const url = `/doctor/me/appointment/${appointment._id}/complete`;
  assert.equal((await call('GET', `/appointments/${appointment._id}`, { token: other })).status, 403);
  assert.equal((await call('GET', `/appointments/${appointment._id}`, { token: doctor })).appointment.notes, 'hi');
  assert.equal((await call('PUT', url, { token: doctor })).status, 400);
  assert.equal((await call('PUT', `/appointments/${appointment._id}/confirm`, { token: doctor })).status, 200);
  const done = await Promise.all([1, 2].map(() => call('PUT', url, { token: doctor })));
  assert.deepEqual(done.map((r) => r.status).sort(), [200, 400]);

  const dash = await call('GET', '/doctor/me/dashboard', { token: doctor });
  assert.deepEqual([dash.stats.completed, dash.stats.earnings, dash.doctor.totalEarnings], [1, 99.5, 99.5]);
  const mine = await call('GET', '/patient/appointments?status=completed', { token: patient });
  assert.deepEqual([mine.total, mine.appointments[0].payment.method], [1, 'cash']);
  assert.equal((await call('GET', '/patient/dashboard', { token: patient })).stats.completed, 1);

  const adminDash = await call('GET', '/admin/dashboard', { token: admin });
  assert.equal(adminDash.stats.totalPatients, 2);
  assert.equal(adminDash.stats.totalRevenue, 99.5);
  assert.deepEqual([adminDash.monthlyRevenue[0].total, adminDash.monthlyRevenue[0]._id.year], [99.5, new Date().getUTCFullYear()]);

  const { patients } = await call('GET', '/doctor/me/patients', { token: doctor });
  assert.ok(patients.some((p) => p.name === 'Pat One'));
  const history = await call('GET', `/doctor/me/patient/${appointment.patient}/history`, { token: doctor });
  assert.ok(history.count >= 1);
});

test('PayPal: only our own order is accepted, and payment confirms the visit', async () => {
  await setSlots(['15:00']);
  const { appointment } = await book(patient, '15:00');
  global.fetch = async (url) => ({
    ok: true,
    json: async () => {
      if (url.endsWith('/token')) return { access_token: 't' };
      if (url.endsWith('/orders')) return { id: 'ORDER1' };
      return { status: 'COMPLETED', purchase_units: [{ reference_id: appointment._id, payments: { captures: [
        { id: 'CAP1', status: 'COMPLETED', amount: { currency_code: 'PLN', value: '99.50' } }] } }] };
    },
  });
  const pay = (token, paypalOrderId) =>
    call('POST', `/payment/capture-order/${appointment._id}`, { token, body: { paypalOrderId } });
  assert.equal((await call('POST', `/payment/create-order/${appointment._id}`, { token: patient })).orderId, 'ORDER1');
  assert.equal((await pay(patient, 'OTHER')).status, 400);
  assert.equal((await pay(other, 'ORDER1')).status, 403);
  const paid = await pay(patient, 'ORDER1');
  assert.deepEqual([paid.appointment.status, paid.appointment.payment.transactionId], ['confirmed', 'CAP1']);
  assert.equal((await call('GET', `/payment/verify/${appointment._id}`, { token: doctor })).paymentStatus, 'paid');

  // money that arrives after a cancellation is recorded, without reviving the visit
  await Appointment.cancel({ id: appointment._id }, '', 'patient');
  assert.equal((await Appointment.markPaidWithPayPal(appointment._id, 'CAP2')).status, 'cancelled');
});

test('admin: lists, updates, switching accounts off', async () => {
  assert.equal((await call('GET', '/admin/users?role=patient&search=one', { token: admin })).total, 1);
  assert.equal((await call('GET', '/admin/users', { token: patient })).status, 403);
  const bad = await call('PUT', `/admin/doctors/${doctorId}`, { token: admin, body: { fees: -1 } });
  assert.match(bad.message, /negative/);
  assert.equal((await call('PUT', `/admin/doctors/${doctorId}`, { token: admin, body: { fees: 120, available: 'false' } })).doctor.available, false);
  assert.equal((await call('GET', '/doctor/list')).total, 0);
  assert.equal((await call('PUT', '/doctor/me/update-profile', { token: doctor, body: { available: 'true', about: 'Hello' } })).doctor.about, 'Hello');
  assert.equal((await call('PUT', `/admin/doctors/${doctorId}/verify`, { token: admin })).isVerified, false);
  assert.equal((await call('GET', '/admin/doctors?verified=false', { token: admin })).total, 1);

  // a doctor whose details are wrong must not leave an account behind
  const half = await call('POST', '/admin/doctors', { token: admin, body: { name: 'Half', email: 'half@test.dev', password: 'secret1' } });
  assert.equal(half.status, 400);
  assert.equal(await User.findByEmail('half@test.dev'), undefined);

  const { users } = await call('GET', '/admin/users?search=two', { token: admin });
  assert.equal((await call('PUT', `/admin/users/${users[0]._id}/toggle-status`, { token: admin })).isActive, false);
  assert.equal((await call('GET', '/auth/me', { token: other })).status, 401);
});
