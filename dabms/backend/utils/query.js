// small helpers for reading query strings and building SQL safely

// match user input literally inside an ILIKE pattern (% and _ are wildcards there)
const containsPattern = (s) => `%${String(s).replace(/[\\%_]/g, '\\$&')}%`;

// only accept plain strings — blocks things like ?status[]=x
const asString = (v) => (typeof v === 'string' ? v.trim() : undefined);

// safe page / limit / skip numbers with an upper cap
const parsePagination = (query, { defaultLimit = 10, maxLimit = 100 } = {}) => {
  const page  = Math.max(parseInt(query.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || defaultLimit, 1), maxLimit);
  return { page, limit, skip: (page - 1) * limit };
};

// builds "a = $1 and b = $2" with its list of values. Values never go into the SQL text.
const conditions = () => {
  const parts  = [];
  const values = [];
  const param  = (value) => `$${values.push(value)}`;
  return {
    values,
    param,
    add: (toSql, value) => parts.push(toSql(param(value))),
    where: () => (parts.length ? `where ${parts.join(' and ')}` : ''),
  };
};

// turns { name: 'x' } into "name = $1" using a fixed field → column list
const assignments = (columns, fields, firstIndex = 1) => {
  const entries = Object.entries(fields).filter(([key]) => columns[key]);
  return {
    sql: entries.map(([key], i) => `${columns[key]} = $${i + firstIndex}`).join(', '),
    values: entries.map(([, value]) => value),
  };
};

// address is one object in the API and two columns in the database
const flattenAddress = ({ address, ...rest }) =>
  address ? { ...rest, addressLine1: address.line1, addressLine2: address.line2 } : rest;

module.exports = { containsPattern, asString, parsePagination, conditions, assignments, flattenAddress };
