const User        = require('../models/User');
const Doctor      = require('../models/Doctor');
const Appointment = require('../models/Appointment');
const { asyncHandler, AppError } = require('../middleware/errorMiddleware');
const { asString, parsePagination } = require('../utils/query');
const { transaction } = require('../config/db');

const ROLES = ['patient', 'doctor', 'admin'];

exports.getAdminDashboard = asyncHandler(async (req, res) => {
  const [doctors, patients, { total: totalAppointments }, { appointments }, totalRevenue, monthlyRevenue] =
    await Promise.all([
      Doctor.counts(),
      User.list({ role: 'patient', limit: 0, skip: 0 }),
      Appointment.stats({}),
      Appointment.list({ limit: 8 }),
      Appointment.totalRevenue(),
      Appointment.monthlyRevenue(),
    ]);

  res.status(200).json({
    success: true,
    stats: {
      totalDoctors: doctors.total,
      pendingVerification: doctors.unverified,
      totalPatients: patients.total,
      totalAppointments,
      totalRevenue,
    },
    recentAppointments: appointments,
    monthlyRevenue,
  });
});


exports.getAllUsers = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 20 });
  const role   = asString(req.query.role);
  const search = asString(req.query.search);

  const { users, total } = await User.list({
    role: ROLES.includes(role) ? role : undefined,
    search, limit, skip,
  });

  res.status(200).json({ success: true, count: users.length, total, users });
});

exports.toggleUserStatus = asyncHandler(async (req, res) => {
  if (req.params.id === req.user._id) {
    throw new AppError("You can't disable your own account", 400);
  }

  const user = await User.toggleActive(req.params.id);
  if (!user) throw new AppError('User not found', 404);

  res.status(200).json({
    success: true,
    message: `User ${user.isActive ? 'activated' : 'deactivated'}`,
    isActive: user.isActive,
  });
});

exports.addDoctor = asyncHandler(async (req, res) => {
  const { name, password, phone, gender, speciality, degree, experience, about, fees, address } = req.body;
  const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';

  if (!email || typeof name !== 'string' || typeof password !== 'string') {
    throw new AppError('Name, email and password are required', 400);
  }

  let parsedAddress = {};
  if (address) {
    try {
      parsedAddress = typeof address === 'string' ? JSON.parse(address) : address;
    } catch (err) {
      throw new AppError('Address is not valid', 400);
    }
  }

  const existing = await User.findByEmail(email);
  if (existing) throw new AppError('That email is already registered', 400);

  // saved together, so a problem with the doctor details can't leave a half-created account behind
  const { user, doctor } = await transaction(async (client) => {
    const newUser = await User.create({
      name, email, password, phone, gender,
      role: 'doctor',
      profileImage: req.file?.path || '',
    }, client);
    const newDoctor = await Doctor.create({
      user: newUser._id,
      speciality, degree, experience, about, fees,
      address: parsedAddress,
      isVerified: true,
    }, client);
    return { user: newUser, doctor: newDoctor };
  });

  res.status(201).json({ success: true, message: 'Doctor added successfully', doctor, user });
});


exports.getAllDoctors = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 20 });
  const verified = asString(req.query.verified);

  const { doctors, total } = await Doctor.listAll({
    verified: verified === undefined ? undefined : verified === 'true',
    limit, skip,
  });

  res.status(200).json({ success: true, count: doctors.length, total, doctors });
});

exports.verifyDoctor = asyncHandler(async (req, res) => {
  const doctor = await Doctor.toggleVerified(req.params.id);
  if (!doctor) throw new AppError('Doctor not found', 404);

  res.status(200).json({
    success: true,
    message: `Doctor ${doctor.isVerified ? 'verified' : 'unverified'}`,
    isVerified: doctor.isVerified,
  });
});


exports.updateDoctor = asyncHandler(async (req, res) => {
  if (!(await Doctor.findById(req.params.id))) throw new AppError('Doctor not found', 404);

  const { speciality, degree, experience, about, fees, available } = req.body;
  let { address } = req.body;
  if (typeof address === 'string') {
    try { address = JSON.parse(address); } catch (e) { throw new AppError('Address is not valid', 400); }
  }

  const doctor = await Doctor.update(req.params.id, {
    speciality, degree, experience, about, fees, available, address,
  });
  res.status(200).json({ success: true, message: 'Doctor updated', doctor });
});


exports.getAllAppointments = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 20 });
  const status = asString(req.query.status);

  const { appointments, total } = await Appointment.list({
    status: Appointment.STATUSES.includes(status) ? status : undefined,
    limit, skip,
  });

  res.status(200).json({ success: true, count: appointments.length, total, appointments });
});


exports.cancelAppointment = asyncHandler(async (req, res) => {
  const scope = { id: req.params.id };

  // also frees the doctor's slot
  const cancelled = await Appointment.cancel(scope, asString(req.body.reason) || 'Cancelled by admin', 'admin');

  if (!cancelled) {
    const exists = await Appointment.exists(scope);
    throw new AppError(exists ? "This appointment can't be cancelled" : 'Appointment not found', exists ? 400 : 404);
  }

  res.status(200).json({ success: true, message: 'Appointment cancelled' });
});
