const User        = require('../models/User');
const Doctor      = require('../models/Doctor');
const Appointment = require('../models/Appointment');
const { asyncHandler, AppError } = require('../middleware/errorMiddleware');
const { asString, parsePagination } = require('../utils/query');
const { DATE_RE, TIME_RE, isPastSlot } = require('../utils/slots');

const getMyDoctorProfile = async (userId) => {
  const doctor = await Doctor.findByUserId(userId);
  if (!doctor) throw new AppError('Doctor profile not found', 404);
  return doctor;
};

// get all verified available doctors — public, used on the doctors listing page
exports.getDoctors = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 12, maxLimit: 50 });
  const speciality = asString(req.query.speciality);
  const search     = asString(req.query.search);

  const { doctors, total } = await Doctor.listPublic({ speciality, search, limit, skip });

  res.status(200).json({
    success: true,
    count: doctors.length,
    total,
    currentPage: page,
    totalPages: Math.ceil(total / limit),
    doctors,
  });
});

// get a single doctors full profile — public
exports.getDoctorById = asyncHandler(async (req, res) => {
  const doctor = await Doctor.findWithUser(req.params.id);
  if (!doctor?.isVerified || !doctor.user.isActive) throw new AppError('Doctor not found', 404);

  // the public must not see earnings or contact details
  const { totalEarnings, completedAppointments, ...data } = doctor;
  data.user = Doctor.pick(doctor.user, ['name', 'profileImage', 'gender']);
  // patients only need the times they can still book
  data.slots = doctor.slots.filter((s) => !s.isBooked && !isPastSlot(s.date, s.startTime));

  res.status(200).json({ success: true, doctor: data });
});

// get the logged in doctors own dashboard stats
exports.getDoctorDashboard = asyncHandler(async (req, res) => {
  const doctor = await getMyDoctorProfile(req.user._id);

  const [{ total, ...stats }, { appointments }] = await Promise.all([
    Appointment.stats({ doctorId: doctor._id }),
    Appointment.list({ doctorId: doctor._id, limit: 5 }),
  ]);

  res.status(200).json({ success: true, stats, recentAppointments: appointments, doctor });
});

// get all the appointments for this doctor with optional status filter
exports.getDoctorAppointments = asyncHandler(async (req, res) => {
  const doctor = await getMyDoctorProfile(req.user._id);

  const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 10 });
  const status = asString(req.query.status);

  const { appointments, total } = await Appointment.list({
    doctorId: doctor._id,
    status: Appointment.STATUSES.includes(status) ? status : undefined,
    order: 'visit',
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

// doctor updates their own professional profile
exports.updateDoctorProfile = asyncHandler(async (req, res) => {
  const { speciality, degree, experience, about, fees, available, address } = req.body;

  const { _id } = await getMyDoctorProfile(req.user._id);

  let parsedAddress = address;
  if (typeof address === 'string') {
    try {
      parsedAddress = JSON.parse(address);
    } catch (err) {
      throw new AppError('Address is not valid', 400);
    }
  }

  const doctor = await Doctor.update(_id, {
    speciality, degree, experience, about, fees, available, address: parsedAddress,
  });

  // update profile photo if one was uploaded
  if (req.file?.path) {
    await User.update(req.user._id, { profileImage: req.file.path });
  }

  res.status(200).json({ success: true, message: 'Profile updated', doctor });
});

// Doctor sets their available time slots.
// Send the slots you want for one or more dates; for those dates the old FREE slots are
// replaced. Other dates, and slots patients already booked, are never touched.
// Add `dates: ['YYYY-MM-DD']` to clear a date completely.
exports.updateSlots = asyncHandler(async (req, res) => {
  const { slots, dates } = req.body;

  if (!Array.isArray(slots) || slots.length > 300) {
    throw new AppError('Please send a list of slots (max 300 at a time)', 400);
  }

  const seen  = new Set();
  const clean = [];
  for (const s of slots) {
    const { date, startTime, endTime } = s || {};
    if (!DATE_RE.test(date) || !TIME_RE.test(startTime) || !TIME_RE.test(endTime) || endTime <= startTime) {
      throw new AppError('Each slot needs a date (YYYY-MM-DD) and a start and end time (HH:mm)', 400);
    }
    const key = `${date}|${startTime}`;
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push({ date, startTime, endTime });
  }

  const affectedDates = [...new Set([
    ...clean.map((s) => s.date),
    ...(Array.isArray(dates) ? dates.filter((d) => typeof d === 'string' && DATE_RE.test(d)) : []),
  ])];

  const doctor = await getMyDoctorProfile(req.user._id);

  // times that have already passed are left out
  const upcoming = clean.filter((s) => !isPastSlot(s.date, s.startTime));
  const updated  = await Doctor.replaceFreeSlots(doctor._id, affectedDates, upcoming);

  res.status(200).json({ success: true, message: 'Slots updated', slots: updated });
});

// mark an appointment as done
exports.completeAppointment = asyncHandler(async (req, res) => {
  const doctor = await getMyDoctorProfile(req.user._id);

  // also records a cash payment if needed, and adds to the doctor's earnings
  const appointment = await Appointment.complete(req.params.id, doctor._id);

  if (!appointment) {
    const exists = await Appointment.exists({ id: req.params.id, doctorId: doctor._id });
    throw new AppError(
      exists ? 'Only confirmed appointments can be marked as completed' : 'Appointment not found',
      exists ? 400 : 404
    );
  }

  res.status(200).json({ success: true, message: 'Appointment marked as completed' });
});

// doctor cancels one of their appointments
exports.cancelAppointment = asyncHandler(async (req, res) => {
  const doctor = await getMyDoctorProfile(req.user._id);
  const scope  = { id: req.params.id, doctorId: doctor._id };

  const cancelled = await Appointment.cancel(scope, asString(req.body.reason), 'doctor');

  if (!cancelled) {
    const exists = await Appointment.exists(scope);
    throw new AppError(exists ? "This appointment can't be cancelled anymore" : 'Appointment not found', exists ? 400 : 404);
  }

  res.status(200).json({ success: true, message: 'Appointment cancelled' });
});

// get a list of all available specialities — used for the filter sidebar
exports.getSpecialities = asyncHandler(async (req, res) => {
  const specialities = await Doctor.specialities();
  res.status(200).json({ success: true, specialities });
});

// get all unique patients for this doctor
exports.getDoctorPatients = asyncHandler(async (req, res) => {
  const doctor = await getMyDoctorProfile(req.user._id);

  const patients = await Appointment.patientsOf(doctor._id);

  res.status(200).json({ success: true, count: patients.length, patients });
});

// get the appointment history of a specific patient with this doctor
exports.getPatientHistory = asyncHandler(async (req, res) => {
  const doctor = await getMyDoctorProfile(req.user._id);

  const { appointments: history } = await Appointment.list({
    doctorId: doctor._id, patientId: req.params.patientId, order: 'visit',
  });

  res.status(200).json({ success: true, count: history.length, history });
});
