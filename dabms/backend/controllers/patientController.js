const Appointment = require('../models/Appointment');
const { asyncHandler, AppError } = require('../middleware/errorMiddleware');
const { asString, parsePagination } = require('../utils/query');

// get all appointments belonging to the logged in patient
exports.getMyAppointments = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 10 });
  const status = asString(req.query.status);

  const { appointments, total } = await Appointment.list({
    patientId: req.user._id,
    status: Appointment.STATUSES.includes(status) ? status : undefined,
    limit, skip,
  });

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
  const scope  = { id: req.params.id, patientId: req.user._id };

  // cancels + frees the doctor's slot in one go (and only once, even on double-click)
  const cancelled = await Appointment.cancel(scope, reason, 'patient');

  if (!cancelled) {
    const exists = await Appointment.exists(scope);
    throw new AppError(exists ? "This appointment can't be cancelled" : 'Appointment not found', exists ? 400 : 404);
  }

  res.status(200).json({ success: true, message: 'Appointment cancelled' });
});

// get quick stats for the patients dashboard
exports.getPatientDashboard = asyncHandler(async (req, res) => {
  const patientId = req.user._id;
  const [{ earnings, ...stats }, { appointments }] = await Promise.all([
    Appointment.stats({ patientId }),
    Appointment.list({ patientId, limit: 5 }),
  ]);

  res.status(200).json({ success: true, stats, recentAppointments: appointments });
});
