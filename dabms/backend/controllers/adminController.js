const User        = require('../models/User');
const Doctor      = require('../models/Doctor');
const Appointment = require('../models/Appointment');
const { asyncHandler, AppError } = require('../middleware/errorMiddleware');
const { escapeRegex, asString, parsePagination } = require('../utils/query');
const { cancelAppointmentAtomically } = require('../utils/slots');

const ROLES    = ['patient', 'doctor', 'admin'];
const STATUSES = ['pending', 'confirmed', 'completed', 'cancelled'];

exports.getAdminDashboard = asyncHandler(async (req, res) => {
  const [totalDoctors, pendingVerification, totalPatients, totalAppointments, recentAppointments, revenue, monthlyRevenue] =
    await Promise.all([
      Doctor.countDocuments(),
      Doctor.countDocuments({ isVerified: false }),
      User.countDocuments({ role: 'patient' }),
      Appointment.countDocuments(),
      Appointment.find()
        .populate('patient', 'name email profileImage')
        .populate({ path: 'doctor', populate: { path: 'user', select: 'name profileImage' } })
        .sort({ createdAt: -1 })
        .limit(8),
      Appointment.aggregate([
        { $match: { 'payment.status': 'paid' } },
        { $group: { _id: null, total: { $sum: '$amount' } } },
      ]),
      // newest 12 months (sorted newest-first so $limit keeps the RECENT ones)
      Appointment.aggregate([
        { $match: { 'payment.status': 'paid' } },
        {
          $group: {
            _id:   { month: { $month: '$createdAt' }, year: { $year: '$createdAt' } },
            total: { $sum: '$amount' },
            count: { $sum: 1 },
          },
        },
        { $sort: { '_id.year': -1, '_id.month': -1 } },
        { $limit: 12 },
      ]),
    ]);

  res.status(200).json({
    success: true,
    stats: {
      totalDoctors,
      pendingVerification,
      totalPatients,
      totalAppointments,
      totalRevenue: revenue[0]?.total || 0,
    },
    recentAppointments,
    monthlyRevenue: monthlyRevenue.reverse(), // oldest → newest for the chart
  });
});


exports.getAllUsers = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 20 });
  const role   = asString(req.query.role);
  const search = asString(req.query.search);

  const filter = {};
  if (ROLES.includes(role)) filter.role = role;
  if (search)               filter.name = { $regex: escapeRegex(search), $options: 'i' };

  const [users, total] = await Promise.all([
    User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    User.countDocuments(filter),
  ]);

  res.status(200).json({ success: true, count: users.length, total, users });
});

exports.toggleUserStatus = asyncHandler(async (req, res) => {
  if (req.params.id === req.user._id.toString()) {
    throw new AppError("You can't disable your own account", 400);
  }

  const user = await User.findById(req.params.id);
  if (!user) throw new AppError('User not found', 404);

  user.isActive = !user.isActive;
  await user.save({ validateBeforeSave: false });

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

  const existing = await User.findOne({ email });
  if (existing) throw new AppError('That email is already registered', 400);

  const user = await User.create({
    name, email, password, phone, gender,
    role: 'doctor',
    profileImage: req.file?.path || '',
  });

  let doctor;
  try {
    doctor = await Doctor.create({
      user: user._id,
      speciality, degree,
      experience: parseInt(experience),
      about,
      fees: parseFloat(fees),
      address: parsedAddress,
      isVerified: true,
    });
  } catch (err) {
    // don't leave a half-created doctor account behind (it would block the email)
    await User.findByIdAndDelete(user._id);
    throw err;
  }

  // never send the password hash back
  const safeUser = user.toObject();
  delete safeUser.password;

  res.status(201).json({ success: true, message: 'Doctor added successfully', doctor, user: safeUser });
});


exports.getAllDoctors = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 20 });
  const verified = asString(req.query.verified);

  const filter = {};
  if (verified !== undefined) filter.isVerified = verified === 'true';

  const [doctors, total] = await Promise.all([
    Doctor.find(filter)
      .populate('user', 'name email profileImage phone gender isActive')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit),
    Doctor.countDocuments(filter),
  ]);

  res.status(200).json({ success: true, count: doctors.length, total, doctors });
});

exports.verifyDoctor = asyncHandler(async (req, res) => {
  const doctor = await Doctor.findById(req.params.id);
  if (!doctor) throw new AppError('Doctor not found', 404);

  doctor.isVerified = !doctor.isVerified;
  await doctor.save();

  res.status(200).json({
    success: true,
    message: `Doctor ${doctor.isVerified ? 'verified' : 'unverified'}`,
    isVerified: doctor.isVerified,
  });
});


exports.updateDoctor = asyncHandler(async (req, res) => {
  const doctor = await Doctor.findById(req.params.id);
  if (!doctor) throw new AppError('Doctor not found', 404);

  const fields = ['speciality', 'degree', 'experience', 'about', 'fees', 'available', 'address'];
  fields.forEach((f) => {
    if (req.body[f] !== undefined) {
      if (f === 'address' && typeof req.body[f] === 'string') {
        try { doctor[f] = JSON.parse(req.body[f]); } catch (e) { throw new AppError('Address is not valid', 400); }
      } else if (f === 'available' && typeof req.body[f] === 'string') {
        doctor[f] = req.body[f] === 'true';
      } else {
        doctor[f] = req.body[f];
      }
    }
  });

  await doctor.save();
  res.status(200).json({ success: true, message: 'Doctor updated', doctor });
});


exports.getAllAppointments = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 20 });
  const status = asString(req.query.status);

  const filter = {};
  if (STATUSES.includes(status)) filter.status = status;

  const [appointments, total] = await Promise.all([
    Appointment.find(filter)
      .populate('patient', 'name email profileImage')
      .populate({ path: 'doctor', populate: { path: 'user', select: 'name profileImage' } })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit),
    Appointment.countDocuments(filter),
  ]);

  res.status(200).json({ success: true, count: appointments.length, total, appointments });
});


exports.cancelAppointment = asyncHandler(async (req, res) => {
  const filter = { _id: req.params.id };

  // this used to leave the doctor's slot marked as booked forever — now it's freed
  const cancelled = await cancelAppointmentAtomically(filter, asString(req.body.reason) || 'Cancelled by admin', 'admin');

  if (!cancelled) {
    const exists = await Appointment.exists(filter);
    throw new AppError(exists ? "This appointment can't be cancelled" : 'Appointment not found', exists ? 400 : 404);
  }

  res.status(200).json({ success: true, message: 'Appointment cancelled' });
});
