const { AppError } = require('../middleware/errorMiddleware');

const GENDERS  = ['Male', 'Female', 'Other', ''];
const EMAIL_RE = /^\S+@\S+\.\S+$/;

const isBlank = (v) => v === undefined || v === null || v === '';

const text = (value, label) => {
  if (typeof value === 'number') return String(value);
  if (typeof value !== 'string') throw new AppError(`${label} is not valid`, 400);
  return value.trim();
};

const requiredText = (value, label) => {
  const v = isBlank(value) ? '' : text(value, label);
  if (!v) throw new AppError(`${label} is required`, 400);
  return v;
};

const positiveNumber = (value, label, negativeMessage, max) => {
  if (isBlank(value)) throw new AppError(`${label} is required`, 400);
  const n = ['string', 'number'].includes(typeof value) ? Number(value) : NaN;
  if (!Number.isFinite(n) || n > max) throw new AppError(`${label} is not valid`, 400);
  if (n < 0) throw new AppError(negativeMessage, 400);
  return n;
};

const checkPassword = (value) => {
  if (typeof value !== 'string' || !value) throw new AppError('Password is required', 400);
  if (value.length < 6) throw new AppError('Password must be at least 6 characters', 400);
  return value;
};

const checkAddress = (value) => {
  const { line1 = '', line2 = '' } = value && typeof value === 'object' ? value : {};
  return { line1: text(line1 ?? '', 'Address'), line2: text(line2 ?? '', 'Address') };
};

// one checker per field; each returns the cleaned value or throws a message for the user
const userRules = {
  name: (v) => {
    const name = requiredText(v, 'Name');
    if (name.length < 2)  throw new AppError('Name must be at least 2 characters', 400);
    if (name.length > 50) throw new AppError('Name cannot exceed 50 characters', 400);
    return name;
  },
  email: (v) => {
    const email = requiredText(v, 'Email').toLowerCase();
    if (!EMAIL_RE.test(email)) throw new AppError('Please enter a valid email', 400);
    return email;
  },
  phone: (v) => text(v ?? '', 'Phone'),
  gender: (v) => {
    if (!GENDERS.includes(v ?? '')) throw new AppError('Gender is not valid', 400);
    return v ?? '';
  },
  dob: (v) => {
    const date = new Date(v);
    if (typeof v !== 'string' || Number.isNaN(date.getTime())) throw new AppError('Date of birth is not valid', 400);
    return date.toISOString().slice(0, 10);
  },
  address: checkAddress,
  profileImage: (v) => text(v ?? '', 'Photo'),
};

const doctorRules = {
  speciality: (v) => requiredText(v, 'Speciality'),
  degree:     (v) => requiredText(v, 'Degree'),
  experience: (v) => positiveNumber(v, 'Experience', 'Experience cannot be negative', 100),
  fees:       (v) => positiveNumber(v, 'Consultation fee', 'Fee cannot be negative', 1000000),
  about: (v) => {
    const about = text(v ?? '', 'About');
    if (about.length > 1000) throw new AppError('About cannot exceed 1000 characters', 400);
    return about;
  },
  available: (v) => v === true || v === 'true',
  address: checkAddress,
};

// check only the fields that were sent
const checkFields = (rules, input) =>
  Object.fromEntries(
    Object.entries(input)
      .filter(([key, value]) => rules[key] && value !== undefined)
      .map(([key, value]) => [key, rules[key](value)])
  );

module.exports = { userRules, doctorRules, checkFields, checkPassword };
