const express = require('express');
const router = express.Router();
const auth = require('../auth');

// GET /auth/discord - Redirect to Discord OAuth
router.get('/discord', (req, res) => {
  const url = auth.getAuthUrl();
  res.redirect(url);
});

// GET /auth/discord/callback - Discord OAuth callback
router.get('/discord/callback', async (req, res) => {
  const { code, error } = req.query;

  console.log('');
  console.log('╔═══════════════════════════════════════════╗');
  console.log('║   DISCORD CALLBACK - VERSION 2.0          ║');
  console.log('╚═══════════════════════════════════════════╝');
  console.log('[Auth] Callback received. Code:', !!code, 'Error:', error);
  console.log('[Auth] SessionID:', req.sessionID);

  if (error) {
    console.error('[Auth] Discord OAuth error:', error);
    return res.redirect('/login?error=discord_auth_failed');
  }

  if (!code) {
    console.log('[Auth] No code provided, redirecting to login');
    return res.redirect('/login?error=no_code');
  }

  try {
    console.log('[Auth] 🔵 Step 1: Calling authenticate...');
    const user = await auth.authenticate(code);
    console.log('[Auth] ✅ Step 2: User authenticated:', user.username, 'ID:', user.id);

    console.log('[Auth] 🔵 Step 3: Regenerating session for security...');
    
    // Regenerate session to get fresh cookie after OAuth redirect
    req.session.regenerate((err) => {
      if (err) {
        console.error('[Auth] ❌ Session regenerate error:', err);
        return res.redirect('/login?error=session_error');
      }
      
      console.log('[Auth] ✅ Step 4: Session regenerated. New SessionID:', req.sessionID);
      
      // Set session data
      console.log('[Auth] 🔵 Step 5: Setting session data...');
      req.session.userId = user.id;
      req.session.discordId = user.discord_id;
      req.session.username = user.username;
      req.session.role = user.role;

      console.log('[Auth] ✅ Step 6: Session data set:', {
        userId: req.session.userId,
        username: req.session.username,
        sessionID: req.sessionID
      });

      console.log('[Auth] 🔵 Step 7: Saving session...');
      req.session.save((err) => {
        if (err) {
          console.error('[Auth] ❌ Session save error:', err);
          return res.redirect('/login?error=session_error');
        }
        console.log('[Auth] ✅ Step 8: Session saved successfully!');
        console.log('[Auth] 🔵 Step 9: Redirecting to dashboard...');
        console.log('╚═══════════════════════════════════════════╝');
        console.log('');
        
        res.redirect('/dashboard');
      });
    });
  } catch (err) {
    console.error('[Auth] ❌ Authentication error:', err.message);
    console.error('[Auth] Stack:', err.stack);
    res.redirect('/login?error=auth_failed');
  }
});

// POST /auth/logout
router.post('/logout', (req, res) => {
  req.session.destroy((err) => {
    if (err) console.error('[Auth] Logout error:', err);
    res.redirect('/login');
  });
});

// GET /auth/me - Get current user info
router.get('/me', (req, res) => {
  if (!req.session || !req.session.userId) {
    return res.json({ authenticated: false });
  }
  res.json({
    authenticated: true,
    user: {
      id: req.session.userId,
      discordId: req.session.discordId,
      username: req.session.username,
      role: req.session.role,
    },
  });
});

module.exports = router;
