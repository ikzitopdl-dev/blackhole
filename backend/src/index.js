require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

const express = require('express');
const session = require('express-session');
const cookieParser = require('cookie-parser');
const path = require('path');
const http = require('http');
const { WebSocketServer } = require('ws');

const db = require('./db/index');
const authRoutes = require('./routes/auth');
const apiRoutes = require('./routes/api');
const CheatWebSocketServer = require('./ws');

const app = express();
const PORT = process.env.PORT || 3000;
const WS_PORT = process.env.WS_PORT || 3001;
const SESSION_SECRET = process.env.SESSION_SECRET || 'blackhole-dev-secret';

// --- Middleware ---
app.use(cookieParser());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Trust proxy for nginx reverse proxy
app.set('trust proxy', 1);

// Session configuration
app.use(session({
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: true,
  cookie: {
    secure: true,
    maxAge: 24 * 60 * 60 * 1000,
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
  },
  name: 'blackhole.sid',
}));

// Request logging (after session middleware)
app.use((req, res, next) => {
  const timestamp = new Date().toISOString();
  console.log(`[${timestamp}] ${req.method} ${req.url} - SessionID: ${req.sessionID || 'none'}`);
  next();
});

// --- Static Files (non-HTML only — HTML is served via route handlers with auth) ---
app.use('/css', express.static(path.join(__dirname, '../public/css')));
app.use('/js', express.static(path.join(__dirname, '../public/js')));
app.use('/assets', express.static(path.join(__dirname, '../public/assets')));

// --- Routes ---
app.use('/auth', authRoutes);
app.use('/api', apiRoutes);

// --- Page Routes ---
app.get('/login', (req, res) => {
  if (req.session && req.session.userId) {
    return res.redirect('/dashboard');
  }
  res.sendFile(path.join(__dirname, '../public/login.html'));
});

app.get('/dashboard', (req, res) => {
  console.log('[Dashboard] Access attempt.');
  console.log('[Dashboard] Cookies received:', req.headers.cookie);
  console.log('[Dashboard] Session:', {
    exists: !!req.session,
    userId: req.session ? req.session.userId : undefined,
    sessionID: req.sessionID
  });
  
  if (!req.session || !req.session.userId) {
    console.log('[Dashboard] No userId in session, redirecting to login');
    return res.redirect('/login');
  }
  
  console.log('[Dashboard] Access granted for user:', req.session.userId);
  res.sendFile(path.join(__dirname, '../public/dashboard.html'));
});

app.get('/logout', (req, res) => {
  req.session.destroy();
  res.redirect('/login');
});

// --- HTTP Server ---
const server = http.createServer(app);

// --- WebSocket for Web Clients ---
const webWs = new WebSocketServer({ noServer: true });
const webClients = new Map(); // ws -> userId

// Handle WebSocket upgrade on the main HTTP server
server.on('upgrade', (request, socket, head) => {
  const url = new URL(request.url, `http://${request.headers.host}`);

  if (url.pathname === '/ws') {
    webWs.handleUpgrade(request, socket, head, (ws) => {
      webWs.emit('connection', ws, request);

      // Expect auth within 10 seconds
      let authenticated = false;
      let userId = null;

      const authTimeout = setTimeout(() => {
        if (!authenticated) {
          ws.close(4001, 'Authentication timeout');
        }
      }, 10000);

      ws.on('message', async (data) => {
        try {
          const msg = JSON.parse(data.toString());

          if (!authenticated) {
            if (msg.type === 'auth') {
              // Auth with session cookie
              const sessionId = msg.sessionId;
              // Verify session by checking the cookie
              // For simplicity, we accept userId directly (in production, validate the session properly)
              if (msg.userId) {
                const user = await db.getUserById(msg.userId);
                if (user) {
                  authenticated = true;
                  userId = user.id;
                  webClients.set(ws, userId);
                  clearTimeout(authTimeout);

                  ws.send(JSON.stringify({
                    type: 'auth_success',
                    user: {
                      id: user.id,
                      username: user.username,
                      discriminator: user.discriminator,
                      avatar: user.avatar,
                      role: user.role,
                    },
                  }));

                  // Check if cheat is connected
                  const session = await db.getActiveSessionForUser(userId);
                  ws.send(JSON.stringify({
                    type: 'cheat_status',
                    connected: !!session,
                    session: session || null,
                  }));

                  console.log(`[Web] Web client authenticated: ${user.username}`);
                  return;
                }
              }
              ws.send(JSON.stringify({ type: 'auth_error', message: 'Invalid session' }));
            }
            return;
          }

          // Forward message to cheat if needed
          if (msg.type === 'set_option') {
            // Forward to cheat's WebSocket
            const cheatWs = cheatServer.userSockets.get(userId);
            if (cheatWs && cheatWs.readyState === 1) {
              cheatWs.send(JSON.stringify(msg));
            } else {
              ws.send(JSON.stringify({
                type: 'error',
                message: 'Cheat is not connected',
              }));
            }
          }

          if (msg.type === 'get_state') {
            // Request current state from cheat
            const cheatWs = cheatServer.userSockets.get(userId);
            if (cheatWs && cheatWs.readyState === 1) {
              cheatWs.send(JSON.stringify({ type: 'request_state' }));
            }
          }

          if (msg.type === 'save_config' || msg.type === 'load_config' || msg.type === 'delete_config') {
            // Handle config operations
            handleConfigOperation(ws, userId, msg);
          }
        } catch (err) {
          console.error('[Web WS] Error:', err.message);
        }
      });

      ws.on('close', () => {
        webClients.delete(ws);
        clearTimeout(authTimeout);
      });

      ws.on('error', (err) => {
        console.error('[Web WS] Socket error:', err.message);
        clearTimeout(authTimeout);
      });
    });
  }
});

// --- Config Operations ---
async function handleConfigOperation(ws, userId, msg) {
  try {
    switch (msg.type) {
      case 'save_config': {
        await db.saveConfig(userId, msg.name, msg.configType || 0, msg.data || {});
        ws.send(JSON.stringify({ type: 'config_status', success: true, message: 'Config saved!' }));

        const configs = await db.listConfigs(userId);
        ws.send(JSON.stringify({
          type: 'config_list',
          configs: configs.map(c => ({
            name: c.name,
            type: c.config_type,
            date: c.updated_at,
          })),
        }));

        // Also notify cheat
        const cheatWs = cheatServer.userSockets.get(userId);
        if (cheatWs && cheatWs.readyState === 1) {
          cheatWs.send(JSON.stringify({ type: 'config_list', configs }));
        }
        break;
      }
      case 'load_config': {
        const config = await db.loadConfig(userId, msg.name);
        if (config) {
          ws.send(JSON.stringify({
            type: 'config_loaded',
            name: config.name,
            data: config.data,
            configType: config.config_type,
          }));
          ws.send(JSON.stringify({ type: 'config_status', success: true, message: 'Config loaded!' }));

          // Forward to cheat
          const cheatWs = cheatServer.userSockets.get(userId);
          if (cheatWs && cheatWs.readyState === 1) {
            cheatWs.send(JSON.stringify({ type: 'load_config', data: config.data }));
          }
        } else {
          ws.send(JSON.stringify({ type: 'config_status', success: false, message: 'Config not found' }));
        }
        break;
      }
      case 'delete_config': {
        await db.deleteConfig(userId, msg.name);
        ws.send(JSON.stringify({ type: 'config_status', success: true, message: 'Config deleted!' }));

        const configs = await db.listConfigs(userId);
        ws.send(JSON.stringify({
          type: 'config_list',
          configs: configs.map(c => ({
            name: c.name,
            type: c.config_type,
            date: c.updated_at,
          })),
        }));
        break;
      }
    }
  } catch (err) {
    ws.send(JSON.stringify({ type: 'config_status', success: false, message: err.message }));
  }
}

// Forward cheat -> web broadcasts
const cheatServer = new CheatWebSocketServer(WS_PORT);
cheatServer.onWebBroadcast = (userId, message) => {
  for (const [ws, wsUserId] of webClients) {
    if (wsUserId === userId && ws.readyState === 1) {
      ws.send(JSON.stringify(message));
    }
  }
};

// Attach cheat WebSocket to the same HTTP server when WS_PORT matches PORT
// (Railway only exposes one port, so we share the HTTP server)
cheatServer.attachToServer = (httpServer) => {
  httpServer.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url, `http://${request.headers.host}`);
    if (url.pathname === '/cheat-ws') {
      cheatServer.wss.handleUpgrade(request, socket, head, (ws) => {
        cheatServer.wss.emit('connection', ws, request);
      });
    }
  });
};

// --- Start ---
async function start() {
  // Run database migration
  try {
    await db.migrate();
  } catch (err) {
    console.error('[Server] Database migration failed:', err.message);
    console.error('[Server] Make sure PostgreSQL is running and accessible.');
    process.exit(1);
  }

  // Start cheat WebSocket server
  // If WS_PORT == PORT or SINGLE_PORT=true, attach to same HTTP server instead of a separate port
  const singlePort = process.env.SINGLE_PORT === 'true' || String(WS_PORT) === String(PORT);
  if (singlePort) {
    // Attach cheat WS to the main HTTP server on /cheat-ws path
    cheatServer.startEmbedded(server);
    console.log(`[Server] Cheat WS attached to HTTP server at /cheat-ws`);
  } else {
    cheatServer.start();
  }

  // Start HTTP server
  server.on('error', (err) => {
    console.error('[Server] HTTP server error:', err.message);
    if (err.code === 'EADDRINUSE') {
      console.error('[Server] Port', PORT, 'already in use');
    }
    process.exit(1);
  });

  server.listen(PORT, () => {
    console.log('=============================================');
    console.log('  BLACKHOLE - Web Control Server');
    console.log('=============================================');
    console.log(`  HTTP Server:  http://localhost:${PORT}`);
    console.log(`  Web WS:       ws://localhost:${PORT}/ws`);
    console.log(`  Cheat WS:     ws://localhost:${WS_PORT}`);
    console.log(`  Database:     PostgreSQL`);
    console.log(`  Auth:         Discord OAuth`);
    console.log('=============================================');
    console.log(`  Login:        http://localhost${PORT === 80 ? '' : ':' + PORT}/login`);
    console.log(`  Dashboard:    http://localhost${PORT === 80 ? '' : ':' + PORT}/dashboard`);
    console.log('=============================================');
  });
}

start().catch((err) => {
  console.error('[Server] Fatal error:', err);
  process.exit(1);
});
