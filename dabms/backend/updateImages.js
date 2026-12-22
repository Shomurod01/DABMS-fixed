const dotenv = require('dotenv');
const { connectDB } = require('./config/db');
const User = require('./models/User');

dotenv.config();

const updateImages = async () => {
  try {
    await connectDB();
    
    const images = {
      'dr.smith@dabms.com':  '/doctor_smith.png',
      'dr.jane@dabms.com':   '/doctor_jane.png',
      'dr.king@dabms.com':   '/doctor_king.png',
      'dr.connor@dabms.com': '/doctor_sarah.png',
      'dr.chang@dabms.com':  '/doctor_chang.png',
    };
    for (const [email, profileImage] of Object.entries(images)) {
      const user = await User.findByEmail(email);
      if (user) await User.update(user._id, { profileImage });
    }

    console.log('Updated profile images successfully.');
    process.exit(0);
  } catch (err) {
    console.error(err);
    process.exit(1);
  }
};

updateImages();
