const session = require('express-session');

const sessionMiddleware = session({
  name: 'buzzmingle.sid',
  secret: process.env.SESSION_SECRET || 'dev-secret-change-me',
  resave: false,
  saveUninitialized: false,
  cookie: {
    maxAge: 1000 * 60 * 60 * 12, // 12 hours, plenty for one trivia night
    httpOnly: true,
    sameSite: 'lax',
  },
});

function requireAdmin(req, res, next) {
  if (req.session && req.session.isAdmin) return next();
  return res.status(401).json({ error: 'not_authenticated' });
}

module.exports = { sessionMiddleware, requireAdmin };
