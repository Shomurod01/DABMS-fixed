// small helpers for reading query strings and request bodies safely

// turn user input into a literal regex (no injection / ReDoS tricks)
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// only accept plain strings — blocks things like ?status[$ne]=x
const asString = (v) => (typeof v === 'string' ? v.trim() : undefined);

// safe page / limit / skip numbers with an upper cap
const parsePagination = (query, { defaultLimit = 10, maxLimit = 100 } = {}) => {
  const page  = Math.max(parseInt(query.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || defaultLimit, 1), maxLimit);
  return { page, limit, skip: (page - 1) * limit };
};

module.exports = { escapeRegex, asString, parsePagination };
