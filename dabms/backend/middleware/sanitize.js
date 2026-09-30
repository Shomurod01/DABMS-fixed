// removes keys like "$ne" or "a.b" from user input so it can't be used as a mongo operator
const clean = (obj) => {
  if (!obj || typeof obj !== 'object') return;
  for (const key of Object.keys(obj)) {
    if (key.startsWith('$') || key.includes('.')) delete obj[key];
    else clean(obj[key]);
  }
};

const sanitizeRequest = (req, res, next) => {
  clean(req.body);
  clean(req.query);
  clean(req.params);
  next();
};

module.exports = { sanitizeRequest };
