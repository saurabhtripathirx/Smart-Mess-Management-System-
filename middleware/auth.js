// Small middleware helpers for login checks and CSRF protection.

// Only let logged-in students through, otherwise send them to the login page
function requireStudent(req, res, next) {
  if (!req.session.studentId) return res.redirect('/student/login');
  next();
}

// Same thing but for the admin side
function requireAdmin(req, res, next) {
  if (!req.session.adminId) return res.redirect('/admin/login');
  next();
}

// Makes sure every session has a CSRF token and exposes it to the views
// (forms put it in a hidden "_csrf" field)
function csrf(req, res, next) {
  if (!req.session.csrfToken) {
    req.session.csrfToken = require('crypto').randomBytes(32).toString('hex');
  }
  res.locals.csrfToken = req.session.csrfToken;
  next();
}

// Used on every POST route - the token sent by the form must match the session one
function verifyCsrf(req, res, next) {
  const token = req.body && req.body._csrf;
  if (!token || token !== req.session.csrfToken) {
    return res.status(403).send('Security token expired. Refresh and try again.');
  }
  next();
}

module.exports = { requireStudent, requireAdmin, csrf, verifyCsrf };
