const bcrypt = require('bcryptjs');
const db     = require('../config/db');
const { userRules, checkFields, checkPassword } = require('../utils/validate');
const { containsPattern, conditions, assignments, flattenAddress } = require('../utils/query');

const COLUMNS = {
  name: 'name', email: 'email', role: 'role', phone: 'phone', gender: 'gender', dob: 'dob',
  addressLine1: 'address_line1', addressLine2: 'address_line2',
  profileImage: 'profile_image', isActive: 'is_active',
};

// database row → what the API sends. The password hash and reset token are never included.
const toUser = (row) => row && {
  _id:          row.id,
  name:         row.name,
  email:        row.email,
  role:         row.role,
  phone:        row.phone ?? undefined,
  gender:       row.gender,
  dob:          row.dob ?? undefined,
  address:      { line1: row.address_line1, line2: row.address_line2 },
  profileImage: row.profile_image,
  isActive:     row.is_active,
  createdAt:    row.created_at,
  updatedAt:    row.updated_at,
};

const hashPassword = (password) => bcrypt.hash(checkPassword(password), 12);

const findById = async (id) => {
  const { rows } = await db.query('select * from dabms.users where id = $1', [id]);
  return toUser(rows[0]);
};

const findByEmail = async (email) => {
  const { rows } = await db.query('select * from dabms.users where email = $1', [email]);
  return toUser(rows[0]);
};

const create = async ({ password, role = 'patient', ...input }, client = db) => {
  const fields = checkFields(userRules, { ...input, name: input.name ?? '', email: input.email ?? '' });
  const passwordHash = await hashPassword(password);
  const { address = {} } = fields;
  const { rows } = await client.query(
    `insert into dabms.users
       (name, email, password_hash, role, phone, gender, dob, address_line1, address_line2, profile_image)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     returning *`,
    [fields.name, fields.email, passwordHash, role, fields.phone ?? null, fields.gender ?? '', fields.dob ?? null,
      address.line1 ?? '', address.line2 ?? '', fields.profileImage ?? '']
  );
  return toUser(rows[0]);
};

const update = async (id, input) => {
  const { sql, values } = assignments(COLUMNS, flattenAddress(checkFields(userRules, input)), 2);
  if (!sql) return findById(id);
  const { rows } = await db.query(`update dabms.users set ${sql} where id = $1 returning *`, [id, ...values]);
  return toUser(rows[0]);
};

const toggleActive = async (id) => {
  const { rows } = await db.query(
    'update dabms.users set is_active = not is_active where id = $1 returning *', [id]
  );
  return toUser(rows[0]);
};

const passwordMatches = async (id, password) => {
  const { rows } = await db.query('select password_hash from dabms.users where id = $1', [id]);
  return Boolean(rows[0]) && bcrypt.compare(password, rows[0].password_hash);
};

const setPassword = async (id, password) => {
  await db.query('update dabms.users set password_hash = $2 where id = $1', [id, await hashPassword(password)]);
};

const saveResetToken = (id, hashedToken, expiresAt) =>
  db.query(
    'update dabms.users set reset_password_token = $2, reset_password_expire = $3 where id = $1',
    [id, hashedToken, expiresAt]
  );

// sets the new password and uses up the token in one step, so a link works only once
const resetPassword = async (hashedToken, password) => {
  const { rows } = await db.query(
    `update dabms.users
        set password_hash = $2, reset_password_token = null, reset_password_expire = null
      where reset_password_token = $1 and reset_password_expire > now()
      returning *`,
    [hashedToken, await hashPassword(password)]
  );
  return toUser(rows[0]);
};

const list = async ({ role, search, limit, skip }) => {
  const c = conditions();
  if (role)   c.add((p) => `role = ${p}`, role);
  if (search) c.add((p) => `name ilike ${p}`, containsPattern(search));
  const [{ rows }, count] = await Promise.all([
    db.query(
      `select * from dabms.users ${c.where()} order by created_at desc, id limit ${limit} offset ${skip}`, c.values
    ),
    db.query(`select count(*)::int as total from dabms.users ${c.where()}`, c.values),
  ]);
  return { users: rows.map(toUser), total: count.rows[0].total };
};

module.exports = {
  findById, findByEmail, create, update, toggleActive,
  passwordMatches, setPassword, saveResetToken, resetPassword, list,
};
