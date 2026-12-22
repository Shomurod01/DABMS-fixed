const fs   = require('fs');
const path = require('path');
const { Pool, types } = require('pg');

// numeric columns (fees, earnings) come back as numbers, and dates as plain "YYYY-MM-DD"
types.setTypeParser(types.builtins.NUMERIC, Number);
types.setTypeParser(types.builtins.DATE, (v) => v);

let pool;

const poolConfig = () => {
  const url = new URL(process.env.DATABASE_URL);
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  // TLS is set up below, and an sslmode in the address would override it
  url.searchParams.delete('sslmode');

  return {
    connectionString: url.toString(),
    max: 10,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 30000,
    // Supabase signs its database certificates with its own CA, so it has to be named here
    ssl: isLocal ? false : { ca: fs.readFileSync(path.join(__dirname, '..', 'certs', 'supabase-root-2021-ca.crt'), 'utf8') },
  };
};

const getPool = () => {
  if (!pool) {
    pool = new Pool(poolConfig());
    // an idle connection dropping (e.g. the database restarted) must not crash the app
    pool.on('error', (err) => console.error('Database connection lost:', err.message));
  }
  return pool;
};

const query = (text, params) => getPool().query(text, params);

// run several queries as one unit: either all of them are saved, or none
const transaction = async (fn) => {
  const client = await getPool().connect();
  let broken;
  try {
    await client.query('begin');
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (err) {
    await client.query('rollback').catch((e) => { broken = e; });
    throw err;
  } finally {
    client.release(broken);
  }
};

// fails when the database can't be reached or the tables haven't been created yet
const connectDB = async () => {
  await query('select 1 from dabms.users limit 1');
};

const closeDB = async () => {
  if (pool) await pool.end();
  pool = undefined;
};

module.exports = { query, transaction, connectDB, closeDB };
