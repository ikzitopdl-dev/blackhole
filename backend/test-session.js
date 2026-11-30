/**
 * Teste simples de sessão
 * Execute: node test-session.js
 * Depois acesse: http://localhost:3333/set e depois http://localhost:3333/get
 */

require('dotenv').config({ path: require('path').join(__dirname, '.env') });

const express = require('express');
const session = require('express-session');
const cookieParser = require('cookie-parser');

const app = express();
const PORT = 3333;
const SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret-key';

app.use(cookieParser());

app.use(session({
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: false, // HTTP
    maxAge: 24 * 60 * 60 * 1000,
    httpOnly: true,
    sameSite: 'lax',
  },
}));

app.get('/set', (req, res) => {
  console.log('[Test] Setting userId in session...');
  console.log('[Test] SessionID:', req.sessionID);
  
  req.session.userId = 123;
  req.session.username = 'TestUser';
  
  req.session.save((err) => {
    if (err) {
      console.error('[Test] Session save error:', err);
      return res.send('ERROR: ' + err.message);
    }
    console.log('[Test] Session saved! Data:', {
      userId: req.session.userId,
      username: req.session.username,
    });
    res.send(`
      <h1>Session SET</h1>
      <p>userId: ${req.session.userId}</p>
      <p>username: ${req.session.username}</p>
      <p>sessionID: ${req.sessionID}</p>
      <p><a href="/get">Click here to test GET</a></p>
    `);
  });
});

app.get('/get', (req, res) => {
  console.log('[Test] Getting userId from session...');
  console.log('[Test] SessionID:', req.sessionID);
  console.log('[Test] Session data:', {
    userId: req.session.userId,
    username: req.session.username,
  });
  
  if (!req.session.userId) {
    return res.send(`
      <h1>Session GET - FAILED</h1>
      <p style="color: red;">userId: ${req.session.userId} (undefined = PROBLEM!)</p>
      <p>sessionID: ${req.sessionID}</p>
      <p><a href="/set">Go back to SET</a></p>
    `);
  }
  
  res.send(`
    <h1>Session GET - SUCCESS</h1>
    <p style="color: green;">userId: ${req.session.userId}</p>
    <p>username: ${req.session.username}</p>
    <p>sessionID: ${req.sessionID}</p>
    <p><a href="/set">Go back to SET</a></p>
  `);
});

app.listen(PORT, () => {
  console.log('=====================================');
  console.log('  Session Test Server');
  console.log('=====================================');
  console.log(`  http://localhost:${PORT}/set`);
  console.log(`  http://localhost:${PORT}/get`);
  console.log('=====================================');
  console.log('\n1. Open /set to store data');
  console.log('2. Then open /get to retrieve it');
  console.log('\nIf /get shows undefined, session is broken!\n');
});
