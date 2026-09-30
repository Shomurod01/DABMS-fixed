const Appointment = require('../models/Appointment');
const { asyncHandler, AppError } = require('../middleware/errorMiddleware');
const { asString, parsePagination } = require('../utils/query');
const { cancelAppointmentAtomically } = require('../utils/slots');

const STATUSES = ['pending', 'confirmed', 'completed', 'cancelled'];

// get all appointments belonging to the logged in patient
exports.getMyAppointments = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 10 });
  const status = asString(req.query.status);

  const filter = { patient: req.user._id };
  if (STATUSES.includes(status)) filter.status = status;

  const [appointments, total] = await Promise.all([
    Appointment.find(filter)
      .populate({ path: 'doctor', populate: { path: 'user', select: 'name email profileImage phone' } })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit),
    Appointment.countDocuments(filter),
  ]);

  res.status(200).json({
    success: true,
    count: appointments.length,
    total,
    currentPage: page,
    totalPages: Math.ceil(total / limit),
    appointments,
  });
});

// patient cancels one of their own appointments
exports.cancelAppointment = asyncHandler(async (req, res) => {
  const reason = asString(req.body.reason);
  const filter = { _id: req.params.id, patient: req.user._id };

  // cancels + frees the doctor's slot in one go (and only once, even on double-click)
  const cancelled = await cancelAppointmentAtomically(filter, reason, 'patient');

  if (!cancelled) {
    const exists = await Appointment.exists(filter);
    throw new AppError(exists ? "This appointment can't be cancelled" : 'Appointment not found', exists ? 400 : 404);
  }

  res.status(200).json({ success: true, message: 'Appointment cancelled' });
});

// get quick stats for the patients dashboard
exports.getPatientDashboard = asyncHandler(async (req, res) => {
  const appointments = await Appointment.find({ patient: req.user._id })
    .populate({
      path: 'doctor',
      populate: { path: 'user', select: 'name profileImage' },
    })
    .sort({ createdAt: -1 });

  const count = (status) => appointments.filter((a) => a.status === status).length;

  res.status(200).json({
    success: true,
    stats: {
      total: appointments.length,
      pending: count('pending'),
      confirmed: count('confirmed'),
      completed: count('completed'),
      cancelled: count('cancelled'),
    },
    recentAppointments: appointments.slice(0, 5),
  });
});
