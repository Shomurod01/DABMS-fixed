const mongoose = require('mongoose');
const dotenv = require('dotenv');
const User = require('./models/User');
const Doctor = require('./models/Doctor');
const { upcomingSlots } = require('./utils/seedHelpers');

dotenv.config();

const isProd = process.env.NODE_ENV === 'production';

// Usage:  ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='something-long' node seed.js
// In production ONLY the admin account is created (demo doctors use a well-known
// password, so they're skipped unless you set SEED_DEMO_DOCTORS=true).
const adminEmail    = (process.env.ADMIN_EMAIL || 'admin@dabms.com').toLowerCase();
const adminPassword = process.env.ADMIN_PASSWORD || (isProd ? '' : 'Admin@123456');
const withDemoDocs  = !isProd || process.env.SEED_DEMO_DOCTORS === 'true';

const demoDoctors = [
  { name: 'Dr. John Smith', email: 'dr.smith@dabms.com', phone: '0987654321', gender: 'Male', image: '/doctor_smith.png',
    speciality: 'Cardiologist', degree: 'MD, PhD', experience: 10, fees: 150,
    about: 'Expert cardiologist with 10 years of experience.',
    address: { line1: '123 Heart Center', line2: 'New York, NY' },
    times: [['09:00', '09:30'], ['10:00', '10:30']] },
  { name: 'Dr. Jane Doe', email: 'dr.jane@dabms.com', phone: '1112223333', gender: 'Female', image: '/doctor_jane.png',
    speciality: 'Dermatologist', degree: 'MBBS, MD', experience: 5, fees: 100,
    about: 'Skin specialist providing advanced treatments.',
    address: { line1: '456 Skin Clinic', line2: 'Los Angeles, CA' },
    times: [['14:00', '14:30'], ['15:00', '15:30']] },
];

const seedData = async () => {
  try {
    if (!adminPassword) {
      console.error('Set ADMIN_PASSWORD to create the admin account in production.');
      process.exit(1);
    }

    await mongoose.connect(process.env.MONGODB_URI);
    console.log('MongoDB connected');

    if (!(await User.findOne({ email: adminEmail }))) {
      await User.create({ name: 'Super Admin', email: adminEmail, password: adminPassword, role: 'admin' });
      console.log(`Admin user added: ${adminEmail}`);
    } else {
      console.log('Admin already exists.');
    }

    if (withDemoDocs) {
      for (const d of demoDoctors) {
        if (await User.findOne({ email: d.email })) continue;
        const user = await User.create({
          name: d.name, email: d.email, password: 'Doctor@123', phone: d.phone,
          gender: d.gender, role: 'doctor', profileImage: d.image,
        });
        await Doctor.create({
          user: user._id, speciality: d.speciality, degree: d.degree, experience: d.experience,
          about: d.about, fees: d.fees, address: d.address, available: true, isVerified: true,
          slots: upcomingSlots(d.times),
        });
        console.log(`${d.name} added: ${d.email}`);
      }
    }

    console.log('Seeding successfully completed!');
    process.exit(0);
  } catch (error) {
    console.error('Seeding failed:', error);
    process.exit(1);
  }
};

seedData();
