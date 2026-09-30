const Appointment = require('../models/Appointment');
const { asyncHandler, AppError } = require('../middleware/errorMiddleware');
const { frontendUrl } = require('../utils/urls');
// Native fetch used (Node 18+)

// ─── PayPal Helper Functions ──────────────────────────────────────────────────

const paypalBase = () =>
  process.env.PAYPAL_MODE === 'live'
    ? 'https://api-m.paypal.com'
    : 'https://api-m.sandbox.paypal.com';

const currency = () => (process.env.PAYPAL_CURRENCY || 'PLN').toUpperCase();

const paypalConfigured = () => Boolean(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET);

const getPayPalAccessToken = async () => {
  if (!paypalConfigured()) {
    throw new AppError('Online payments are not set up yet. Please pay at the clinic.', 503);
  }

  const credentials = Buffer.from(
    `${process.env.PAYPAL_CLIENT_ID}:${process.env.PAYPAL_CLIENT_SECRET}`
  ).toString('base64');

  const response = await fetch(`${paypalBase()}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${credentials}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) {
    console.error('PayPal auth failed:', data.error_description || response.status);
    throw new AppError('Could not reach PayPal right now. Please try again later.', 502);
  }
  return data.access_token;
};

// only the appointment's own patient can pay for it
const loadOwnAppointment = async (id, userId) => {
  const appointment = await Appointment.findById(id);
  if (!appointment) throw new AppError('Appointment not found', 404);
  if (appointment.patient.toString() !== userId.toString()) throw new AppError('Not authorized', 403);
  return appointment;
};

// @desc    Create PayPal order for an appointment
// @route   POST /api/payment/create-order/:appointmentId
// @access  Private (patient)
exports.createPayPalOrder = asyncHandler(async (req, res) => {
  const appointment = await loadOwnAppointment(req.params.appointmentId, req.user._id);

  if (appointment.payment.status === 'paid') throw new AppError('Appointment already paid', 400);
  if (!['pending', 'confirmed'].includes(appointment.status)) {
    throw new AppError("This appointment can't be paid for", 400);
  }

  const accessToken = await getPayPalAccessToken();

  const orderPayload = {
    intent: 'CAPTURE',
    purchase_units: [
      {
        reference_id: appointment._id.toString(),
        description:  `Doctor Appointment - ${appointment.doctorData.name}`,
        amount: {
          currency_code: currency(),
          value: appointment.amount.toFixed(2),
        },
      },
    ],
    application_context: {
      brand_name:  'DABMS Healthcare',
      landing_page: 'NO_PREFERENCE',
      user_action: 'PAY_NOW',
      return_url:  `${frontendUrl()}/patient/appointments`,
      cancel_url:  `${frontendUrl()}/patient/appointments`,
    },
  };

  const response = await fetch(`${paypalBase()}/v2/checkout/orders`, {
    method: 'POST',
    headers: {
      Authorization:  `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(orderPayload),
  });

  const order = await response.json();

  if (!response.ok) {
    console.error('PayPal order creation failed:', order);
    throw new AppError('PayPal order creation failed', 502);
  }

  // remember which PayPal order belongs to this appointment
  appointment.payment.paypalOrderId = order.id;
  await appointment.save();

  res.status(200).json({ success: true, orderId: order.id });
});

// @desc    Capture PayPal payment after approval
// @route   POST /api/payment/capture-order/:appointmentId
// @access  Private (patient)
exports.capturePayPalOrder = asyncHandler(async (req, res) => {
  const { paypalOrderId } = req.body;
  if (typeof paypalOrderId !== 'string' || !paypalOrderId) throw new AppError('Missing PayPal order', 400);

  const appointment = await loadOwnAppointment(req.params.appointmentId, req.user._id);

  if (appointment.payment.status === 'paid') throw new AppError('Appointment already paid', 400);
  if (!['pending', 'confirmed'].includes(appointment.status)) {
    throw new AppError("This appointment can't be paid for", 400);
  }

  // The order id comes from the browser, so it must be the order WE created for THIS
  // appointment. Without this check someone could pay a cheap order and use it to
  // mark an expensive appointment as paid.
  if (paypalOrderId !== appointment.payment.paypalOrderId) {
    throw new AppError('This payment does not belong to this appointment', 400);
  }

  const accessToken = await getPayPalAccessToken();

  const response = await fetch(`${paypalBase()}/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}/capture`, {
    method: 'POST',
    headers: {
      Authorization:  `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
  });

  const captureData = await response.json();

  if (!response.ok || captureData.status !== 'COMPLETED') {
    throw new AppError('Payment capture failed', 400);
  }

  // double-check what PayPal actually charged
  const unit    = captureData.purchase_units?.[0];
  const capture = unit?.payments?.captures?.[0];
  const paidOk =
    unit?.reference_id === appointment._id.toString() &&
    capture?.status === 'COMPLETED' &&
    capture?.amount?.currency_code === currency() &&
    Number(capture?.amount?.value) === Number(appointment.amount.toFixed(2));

  if (!paidOk) {
    console.error('PayPal capture did not match appointment', appointment._id.toString(), capture);
    throw new AppError('Payment could not be verified. Please contact support.', 400);
  }

  appointment.payment.status        = 'paid';
  appointment.payment.method        = 'paypal';
  appointment.payment.transactionId = capture.id;
  appointment.payment.paidAt        = new Date();
  appointment.status                = 'confirmed';
  await appointment.save();

  res.status(200).json({ success: true, message: 'Payment successful', appointment });
});

// @desc    Get PayPal client ID (public - needed by frontend SDK)
// @route   GET /api/payment/paypal-client-id
// @access  Public
exports.getPayPalClientId = asyncHandler(async (req, res) => {
  res.status(200).json({
    success:  true,
    clientId: paypalConfigured() ? process.env.PAYPAL_CLIENT_ID : null,
    currency: currency(),
  });
});

// @desc    Verify payment status of an appointment
// @route   GET /api/payment/verify/:appointmentId
// @access  Private (patient of the appointment, its doctor, or admin)
exports.verifyPayment = asyncHandler(async (req, res) => {
  const appointment = await Appointment.findById(req.params.appointmentId).populate('doctor', 'user');
  if (!appointment) throw new AppError('Appointment not found', 404);

  const userId = req.user._id.toString();
  const allowed =
    req.user.role === 'admin' ||
    appointment.patient.toString() === userId ||
    appointment.doctor?.user?.toString() === userId;
  if (!allowed) throw new AppError('Not authorized', 403);

  res.status(200).json({
    success:       true,
    paymentStatus: appointment.payment.status,
    payment:       appointment.payment,
  });
});
