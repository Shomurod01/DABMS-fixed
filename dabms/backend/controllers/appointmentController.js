const Appointment = require('../models/Appointment');
const Doctor      = require('../models/Doctor');
const { asyncHandler, AppError } = require('../middleware/errorMiddleware');
const { sendEmail, appointmentConfirmedEmail } = require('../utils/sendEmail');
const { DATE_RE, TIME_RE, isPastSlot } = require('../utils/slots');

// book a new appointment — only patients can do this
exports.bookAppointment = asyncHandler(async (req, res) => {
  const { doctorId, slotDate, slotTime, notes } = req.body;

  if (typeof doctorId !== 'string' || !DATE_RE.test(slotDate) || !TIME_RE.test(slotTime)) {
    throw new AppError('Please choose a doctor, a date and a time', 400);
  }

  const doctor = await Doctor.findWithUser(doctorId);
  if (!doctor || !doctor.user?.isActive) throw new AppError('Doctor not found', 404);

  if (!doctor.isVerified) throw new AppError("This doctor hasn't been verified yet", 400);
  if (!doctor.available)  throw new AppError("This doctor isn't accepting appointments right now", 400);

  if (isPastSlot(slotDate, slotTime)) throw new AppError('That time has already passed', 400);

  const patient      = req.user;
  const bookingNotes = typeof notes === 'string' ? notes : '';
  if (bookingNotes.length > 500) throw new AppError('Notes cannot exceed 500 characters', 400);

  // dont let a patient double-book the same doctor at the same time
  if (await Appointment.hasLiveBooking(patient._id, doctorId, slotDate, slotTime)) {
    throw new AppError('You already have an appointment at this time', 400);
  }

  // if two people click at the same moment, only one of them gets the slot
  const appointment = await Appointment.book({
    patientId: patient._id,
    doctorId,
    slotDate,
    slotTime,
    amount:    doctor.fees,
    notes:     bookingNotes,
    // save a snapshot of the patient and doctor info at booking time
    patientData: {
      name:    patient.name,
      email:   patient.email,
      phone:   patient.phone,
      gender:  patient.gender,
      dob:     patient.dob,
      address: patient.address,
      image:   patient.profileImage,
    },
    doctorData: {
      name:       doctor.user.name,
      speciality: doctor.speciality,
      fees:       doctor.fees,
      image:      doctor.user.profileImage,
    },
  });

  const addressString = [doctor.address?.line1, doctor.address?.line2].filter(Boolean).join(', ');

  // send a confirmation email in the background
  sendEmail({
    to:      patient.email,
    subject: 'Appointment booked!',
    html:    appointmentConfirmedEmail(patient.name, doctor.user.name, slotDate, slotTime, addressString),
  }).catch(console.error);

  res.status(201).json({ success: true, message: 'Appointment booked successfully', appointment });
});

// get a single appointment by ID
exports.getAppointmentById = asyncHandler(async (req, res) => {
  const appointment = await Appointment.findWithDetails(req.params.id);

  if (!appointment) throw new AppError('Appointment not found', 404);

  // only the patient, the doctor, or an admin can view this
  const userId    = req.user._id;
  const isPatient = appointment.patient._id === userId;
  const isAdmin   = req.user.role === 'admin';
  const isDoctor  = req.user.role === 'doctor' && appointment.doctor.user._id === userId;

  if (!isPatient && !isAdmin && !isDoctor) {
    throw new AppError("You don't have permission to view this appointment", 403);
  }

  res.status(200).json({ success: true, appointment });
});

// doctor confirms a pending appointment
exports.confirmAppointment = asyncHandler(async (req, res) => {
  const doctorProfile = await Doctor.findByUserId(req.user._id);
  if (!doctorProfile) throw new AppError('Doctor profile not found', 404);

  const appointment = await Appointment.confirm(req.params.id, doctorProfile._id);

  if (!appointment) {
    const exists = await Appointment.exists({ id: req.params.id, doctorId: doctorProfile._id });
    throw new AppError(exists ? 'This appointment is no longer pending' : 'Appointment not found', exists ? 400 : 404);
  }

  res.status(200).json({ success: true, message: 'Appointment confirmed', appointment });
});
