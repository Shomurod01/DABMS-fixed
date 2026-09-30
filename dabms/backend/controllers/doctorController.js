const User        = require('../models/User');
const Doctor      = require('../models/Doctor');
const Appointment = require('../models/Appointment');
const { asyncHandler, AppError } = require('../middleware/errorMiddleware');
const { escapeRegex, asString, parsePagination } = require('../utils/query');
const {
  DATE_RE, TIME_RE, isPastSlot, cancelAppointmentAtomically,
} = require('../utils/slots');

const STATUSES = ['pending', 'confirmed', 'completed', 'cancelled'];

// what the public is allowed to see about a doctor (no earnings, no contact details)
const PUBLIC_FIELDS = '-totalEarnings -completedAppointments';

const getMyDoctorProfile = async (userId) => {
  const doctor = await Doctor.findOne({ user: userId });
  if (!doctor) throw new AppError('Doctor profile not found', 404);
  return doctor;
};

// get all verified available doctors — public, used on the doctors listing page
exports.getDoctors = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 12, maxLimit: 50 });
  const speciality = asString(req.query.speciality);
  const search     = asString(req.query.search);

  // doctors whose account is switched off, or who don't match the name search, are left out
  // BEFORE paging — so the page counts and the search results are correct
  const userFilter = { role: 'doctor', isActive: true };
  if (search) userFilter.name = { $regex: escapeRegex(search), $options: 'i' };
  const userIds = await User.distinct('_id', userFilter);

  const filter = { isVerified: true, available: true, user: { $in: userIds } };
  if (speciality) filter.speciality = { $regex: escapeRegex(speciality), $options: 'i' };

  const [doctors, total] = await Promise.all([
    Doctor.find(filter)
      .select(`${PUBLIC_FIELDS} -slots`)
      .populate('user', 'name profileImage gender')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit),
    Doctor.countDocuments(filter),
  ]);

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
  const doctor = await Doctor.findOne({ _id: req.params.id, isVerified: true })
    .select(PUBLIC_FIELDS)
    .populate('user', 'name profileImage gender isActive');

  if (!doctor || !doctor.user?.isActive) throw new AppError('Doctor not found', 404);

  const data = doctor.toObject();
  delete data.user.isActive;
  // patients only need the times they can still book
  data.slots = (data.slots || []).filter((s) => !s.isBooked && !isPastSlot(s.date, s.startTime));

  res.status(200).json({ success: true, doctor: data });
});

// get the logged in doctors own dashboard stats
exports.getDoctorDashboard = asyncHandler(async (req, res) => {
  const doctor = await getMyDoctorProfile(req.user._id);

  const appointments = await Appointment.find({ doctor: doctor._id })
    .populate('patient', 'name email profileImage phone')
    .sort({ createdAt: -1 });

  const count = (status) => appointments.filter((a) => a.status === status).length;

  // only count earnings from completed paid appointments
  const earnings = appointments
    .filter((a) => a.status === 'completed' && a.payment.status === 'paid')
    .reduce((sum, a) => sum + a.amount, 0);

  res.status(200).json({
    success: true,
    stats: {
      pending: count('pending'),
      confirmed: count('confirmed'),
      completed: count('completed'),
      cancelled: count('cancelled'),
      earnings,
    },
    recentAppointments: appointments.slice(0, 5),
    doctor,
  });
});

// get all the appointments for this doctor with optional status filter
exports.getDoctorAppointments = asyncHandler(async (req, res) => {
  const doctor = await getMyDoctorProfile(req.user._id);

  const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 10 });
  const status = asString(req.query.status);

  const filter = { doctor: doctor._id };
  if (STATUSES.includes(status)) filter.status = status;

  const [appointments, total] = await Promise.all([
    Appointment.find(filter)
      .populate('patient', 'name email profileImage phone gender dob')
      .sort({ slotDate: -1 })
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

// doctor updates their own professional profile
exports.updateDoctorProfile = asyncHandler(async (req, res) => {
  const { speciality, degree, experience, about, fees, available, address } = req.body;

  const doctor = await getMyDoctorProfile(req.user._id);

  if (speciality !== undefined) doctor.speciality = speciality;
  if (degree      !== undefined) doctor.degree     = degree;
  if (experience  !== undefined) doctor.experience = experience;
  if (about       !== undefined) doctor.about      = about;
  if (fees        !== undefined) doctor.fees       = fees;
  if (available   !== undefined) doctor.available  = available === 'true' || available === true;

  if (address !== undefined) {
    try {
      doctor.address = typeof address === 'string' ? JSON.parse(address) : address;
    } catch (err) {
      throw new AppError('Address is not valid', 400);
    }
  }

  await doctor.save();

  // update profile photo if one was uploaded
  if (req.file?.path) {
    await User.findByIdAndUpdate(req.user._id, { profileImage: req.file.path });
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

  // 1) drop the old free slots on the dates being edited (booked ones stay)
  if (affectedDates.length) {
    await Doctor.updateOne(
      { _id: doctor._id },
      { $pull: { slots: { date: { $in: affectedDates }, isBooked: false } } }
    );
  }

  // 2) add the new ones — skipping times that are already booked or already in the past
  const fresh = await Doctor.findById(doctor._id).select('slots');
  const bookedKeys = new Set(fresh.slots.filter((s) => s.isBooked).map((s) => `${s.date}|${s.startTime}`));
  const additions = clean
    .filter((s) => !bookedKeys.has(`${s.date}|${s.startTime}`) && !isPastSlot(s.date, s.startTime))
    .map((s) => ({ ...s, isBooked: false }));

  const updated = additions.length
    ? await Doctor.findByIdAndUpdate(doctor._id, { $push: { slots: { $each: additions } } }, { new: true })
    : fresh;

  res.status(200).json({ success: true, message: 'Slots updated', slots: updated.slots });
});

// mark an appointment as done
exports.completeAppointment = asyncHandler(async (req, res) => {
  const doctor = await getMyDoctorProfile(req.user._id);

  // status flips confirmed → completed exactly once, so earnings can't be counted twice
  const appointment = await Appointment.findOneAndUpdate(
    { _id: req.params.id, doctor: doctor._id, status: 'confirmed' },
    { $set: { status: 'completed' } },
    { new: true }
  );

  if (!appointment) {
    const exists = await Appointment.exists({ _id: req.params.id, doctor: doctor._id });
    throw new AppError(
      exists ? 'Only confirmed appointments can be marked as completed' : 'Appointment not found',
      exists ? 400 : 404
    );
  }

  // if not paid online, assume cash payment upon completion
  if (appointment.payment.status !== 'paid') {
    appointment.payment.status = 'paid';
    appointment.payment.method = 'cash';
    appointment.payment.paidAt = new Date();
    await appointment.save();
  }

  // update the doctors earnings and completed count
  await Doctor.updateOne(
    { _id: doctor._id },
    { $inc: { completedAppointments: 1, totalEarnings: appointment.amount } }
  );

  res.status(200).json({ success: true, message: 'Appointment marked as completed' });
});

// doctor cancels one of their appointments
exports.cancelAppointment = asyncHandler(async (req, res) => {
  const doctor = await getMyDoctorProfile(req.user._id);
  const filter = { _id: req.params.id, doctor: doctor._id };

  const cancelled = await cancelAppointmentAtomically(filter, asString(req.body.reason), 'doctor');

  if (!cancelled) {
    const exists = await Appointment.exists(filter);
    throw new AppError(exists ? "This appointment can't be cancelled anymore" : 'Appointment not found', exists ? 400 : 404);
  }

  res.status(200).json({ success: true, message: 'Appointment cancelled' });
});

// get a list of all available specialities — used for the filter sidebar
exports.getSpecialities = asyncHandler(async (req, res) => {
  const specialities = await Doctor.distinct('speciality', { isVerified: true });
  res.status(200).json({ success: true, specialities });
});

// get all unique patients for this doctor
exports.getDoctorPatients = asyncHandler(async (req, res) => {
  const doctor = await getMyDoctorProfile(req.user._id);

  const patientIds = await Appointment.distinct('patient', { doctor: doctor._id });
  const patients = await User.find({ _id: { $in: patientIds } })
    .select('name email profileImage phone gender dob');

  res.status(200).json({ success: true, count: patients.length, patients });
});

// get the appointment history of a specific patient with this doctor
exports.getPatientHistory = asyncHandler(async (req, res) => {
  const doctor = await getMyDoctorProfile(req.user._id);

  const history = await Appointment.find({ doctor: doctor._id, patient: req.params.patientId })
    .populate('patient', 'name email profileImage phone gender dob')
    .sort({ slotDate: -1, slotTime: -1 });

  res.status(200).json({ success: true, count: history.length, history });
});
