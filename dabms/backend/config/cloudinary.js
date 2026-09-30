const cloudinary   = require('cloudinary').v2;
const multer       = require('multer');
const crypto       = require('crypto');
const fs           = require('fs');
const path         = require('path');
const { Readable } = require('stream');
const { AppError } = require('../middleware/errorMiddleware');

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key:    process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

const isCloudinaryConfigured = () =>
  Boolean(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET);

const storage = multer.memoryStorage();

const uploadProfile = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
    allowed.includes(file.mimetype)
      ? cb(null, true)
      : cb(new AppError('Only JPEG, PNG, and WebP images are allowed', 400), false);
  },
});

const uploadDocument = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/jpg', 'image/png', 'application/pdf'];
    allowed.includes(file.mimetype)
      ? cb(null, true)
      : cb(new AppError('Only images and PDFs are allowed', 400), false);
  },
});

const uploadToCloudinary = (buffer, folder = 'dabms/profiles', options = {}) =>
  new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder,
        resource_type: 'auto',
        transformation: folder.includes('profile')
          ? [{ width: 500, height: 500, crop: 'fill', gravity: 'face' }]
          : [],
        ...options,
      },
      (err, result) => (err ? reject(err) : resolve(result))
    );

    const readable = new Readable();
    readable.push(buffer);
    readable.push(null);
    readable.pipe(stream);
  });

const EXT_BY_MIME = {
  'image/jpeg': '.jpg', 'image/jpg': '.jpg', 'image/png': '.png',
  'image/webp': '.webp', 'application/pdf': '.pdf',
};

// Uploads go to Cloudinary when it's configured (files survive redeploys).
// Otherwise they're written to ./uploads — fine for local dev, but on hosts with an
// ephemeral disk (like Render's free plan) those files disappear on every deploy.
const cloudinaryUploadMiddleware =
  (folder = 'dabms/profiles') =>
  async (req, res, next) => {
    try {
      if (!req.file?.buffer) return next();

      if (isCloudinaryConfigured()) {
        const result = await uploadToCloudinary(req.file.buffer, folder);
        req.file.path     = result.secure_url;
        req.file.filename = result.public_id;
        return next();
      }

      const uploadDir = path.join(__dirname, '..', 'uploads');
      fs.mkdirSync(uploadDir, { recursive: true });

      // never trust the client's file name — build our own (no path tricks possible)
      const fileName = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${EXT_BY_MIME[req.file.mimetype] || ''}`;
      await fs.promises.writeFile(path.join(uploadDir, fileName), req.file.buffer);

      // stored as a relative path so it keeps working whatever domain the app runs on
      req.file.path     = `/uploads/${fileName}`;
      req.file.filename = fileName;
      next();
    } catch (err) {
      next(err);
    }
  };

module.exports = {
  cloudinary,
  isCloudinaryConfigured,
  uploadProfile,
  uploadDocument,
  uploadToCloudinary,
  cloudinaryUploadMiddleware,
};
