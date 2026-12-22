const dotenv = require('dotenv');
const { connectDB } = require('./config/db');
const Doctor = require('./models/Doctor');

dotenv.config();

const checkDoctors = async () => {
  try {
    await connectDB();
    const doctors = (await Doctor.listAll({ limit: 1000, skip: 0 })).doctors;
    doctors.forEach(d => {
      console.log(`Doctor: ${d.user.name}`);
      console.log(`Email: ${d.user.email}`);
      console.log(`isVerified: ${d.isVerified}`);
      console.log(`available: ${d.available}`);
      console.log(`profileImage: ${d.user.profileImage}`);
      console.log('---');
    });
    process.exit(0);
  } catch (err) {
    console.error(err);
    process.exit(1);
  }
};

checkDoctors();
