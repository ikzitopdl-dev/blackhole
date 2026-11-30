const { WebSocketServer } = require('ws');
const db = require('./db/index');

class CheatWebSocketServer {
  constructor(port = 3001) {
    this.port = port;
    this.wss = null;
    this.clients = new Map(); // socket -> { userId, sessionId, authToken }
    this.userSockets = new Map(); // userId -> socket
  }

  start() {
    this.wss = new WebSocketServer({ port: this.port, maxPayload: 1024 * 1024 });
    console.log(`[WS] WebSocket server running on port ${this.port}`);
    this._setupWss();
  }

  startEmbedded(httpServer) {
    // Run cheat WS on the same HTTP server, path /cheat-ws
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
    httpServer.on('upgrade', (request, socket, head) => {
      const url = new URL(request.url, `http://${request.headers.host}`);
      if (url.pathname === '/cheat-ws') {
        this.wss.handleUpgrade(request, socket, head, (ws) => {
          this.wss.emit('connection', ws, request);
        });
      }
    });
    console.log(`[WS] Cheat WebSocket embedded on /cheat-ws`);
    this._setupWss();
  }

  _setupWss() {

    // Heartbeat ping every 25 seconds
    const pingInterval = setInterval(() => {
      this.wss.clients.forEach((ws) => {
        if (ws.isAlive === false) {
          console.log('[WS] Terminating dead connection');
          return ws.terminate();
        }
        ws.isAlive = false;
        ws.ping();
      });
    }, 25000);

    this.wss.on('connection', (socket, req) => {
      const ip = req.socket.remoteAddress;
      console.log(`[WS] New connection from ${ip}`);

      socket.isAlive = true;
      socket.on('pong', () => { socket.isAlive = true; });

      let authenticated = false;
      let userId = null;
      let sessionId = null;
      let authToken = null;

      // Set timeout for authentication
      const authTimeout = setTimeout(() => {
        if (!authenticated) {
          console.log(`[WS] Connection timeout for ${ip}`);
          socket.close(4001, 'Authentication timeout');
        }
      }, 10000);

      socket.on('message', async (data) => {
        try {
          const msg = JSON.parse(data.toString());

          if (!authenticated) {
            if (msg.type === 'auth') {
              // Authenticate cheat session
              const token = msg.token;
              const session = await db.getCheatSessionByToken(token);

              if (session) {
                // HWID verification
                const hwidHash = msg.hwid_hash || '';
                if (hwidHash) {
                  const existingUser = await db.getUserByHWID(hwidHash);
                  if (existingUser && existingUser.id !== session.user_id) {
                    socket.send(JSON.stringify({
                      type: 'auth_error',
                      message: 'HWID already linked to another user',
                    }));
                    return;
                  }
                  // Link HWID to this user
                  await db.linkHWID(session.user_id, hwidHash, msg.hwid || '');
                }

                authenticated = true;
                userId = session.user_id;
                sessionId = session.id;
                authToken = token;

                clearTimeout(authTimeout);

                await db.updateCheatSessionConnection(sessionId, true);
                this.clients.set(socket, { userId, sessionId, authToken });
                this.userSockets.set(userId, socket);

                socket.send(JSON.stringify({
                  type: 'auth_success',
                  userId: session.user_id,
                  username: session.username,
                  role: session.role,
                }));

                console.log(`[WS] Cheat authenticated: user=${session.username} (${userId})${hwidHash ? ' hwid=' + hwidHash.substring(0, 12) : ''}`);

                // Notify web clients that cheat is connected
                this.broadcastToWeb(userId, {
                  type: 'cheat_status',
                  connected: true,
                  session: { id: sessionId, user_id: userId },
                });

                // Send current options from database
                const configs = await db.listConfigs(userId);
                socket.send(JSON.stringify({
                  type: 'config_list',
                  configs: configs.map(c => ({
                    name: c.name,
                    type: c.config_type,
                    date: c.updated_at,
                  })),
                }));
              } else {
                socket.send(JSON.stringify({ type: 'auth_error', message: 'Invalid token' }));
              }
            }
            return;
          }

          // Handle authenticated messages
          switch (msg.type) {
            case 'ping':
              await db.updateCheatSessionPing(sessionId);
              socket.send(JSON.stringify({ type: 'pong' }));
              break;

            case 'option_update':
              // Broadcast to web clients watching this user
              this.broadcastToWeb(userId, msg);
              break;

            case 'state_sync':
              // Full state sync from cheat to web
              this.broadcastToWeb(userId, {
                type: 'state_update',
                state: msg.state,
              });
              break;

            case 'config_saved':
            case 'config_loaded':
            case 'config_deleted':
              // Refresh config list for web clients
              const configs = await db.listConfigs(userId);
              this.broadcastToWeb(userId, {
                type: 'config_list',
                configs: configs.map(c => ({
                  name: c.name,
                  type: c.config_type,
                  date: c.updated_at,
                })),
              });
              break;

            default:
              console.log(`[WS] Unknown message type: ${msg.type}`);
          }
        } catch (err) {
          console.error('[WS] Message error:', err.message);
        }
      });

      socket.on('close', async () => {
        console.log(`[WS] Connection closed: ${ip}`);
        if (authenticated && sessionId) {
          await db.updateCheatSessionConnection(sessionId, false);
          this.clients.delete(socket);
          if (this.userSockets.get(userId) === socket) {
            this.userSockets.delete(userId);
          }
          // Notify web clients
          this.broadcastToWeb(userId, {
            type: 'cheat_disconnected',
          });
        }
        clearTimeout(authTimeout);
      });

      socket.on('error', (err) => {
        console.error(`[WS] Socket error:`, err.message);
        clearTimeout(authTimeout);
      });
    });
  }

  // Send message to a specific cheat client
  sendToCheat(userId, message) {
    const socket = this.userSockets.get(userId);
    if (socket && socket.readyState === 1) { // WebSocket.OPEN
      socket.send(JSON.stringify(message));
      return true;
    }
    return false;
  }

  // Send message to all web clients watching a user
  // Web clients connect via the main HTTP server's WebSocket
  broadcastToWeb(userId, message) {
    // This is called when the cheat sends an update
    // The web clients receive it through the main HTTP WebSocket
    // We emit it so the main server can forward it
    if (this.onWebBroadcast) {
      this.onWebBroadcast(userId, message);
    }
  }

  stop() {
    if (this.wss) {
      this.wss.close();
      this.wss = null;
    }
  }
}

module.exports = CheatWebSocketServer;
