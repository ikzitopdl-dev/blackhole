const db = require('../db/index');

async function requireAuth(req, res, next) {
  if (!req.session || !req.session.userId) {
    if (req.xhr || (req.headers.accept && req.headers.accept.includes('json'))) {
      return res.status(401).json({ error: 'Not authenticated' });
    }
    return res.redirect('/login');
  }

  try {
    const user = await db.getUserById(req.session.userId);
    if (!user) {
      req.session.destroy();
      return res.redirect('/login');
    }
    if (user.is_banned) {
      req.session.destroy();
      return res.status(403).send('You have been banned.');
    }
    req.user = user;
    next();
  } catch (err) {
    console.error('[Auth] Error:', err.message);
    res.status(500).send('Internal server error');
  }
}

async function optionalAuth(req, res, next) {
  if (req.session && req.session.userId) {
    try {
      req.user = await db.getUserById(req.session.userId);
    } catch {
      // ignore
    }
  }
  next();
}

module.exports = { requireAuth, optionalAuth };
