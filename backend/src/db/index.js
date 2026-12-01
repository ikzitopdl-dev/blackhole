const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');

let pool = null;

function getPool() {
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/blackhole',
      max: 20,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
    });

    pool.on('error', (err) => {
      console.error('[DB] Unexpected pool error:', err.message);
    });
  }
  return pool;
}

async function query(text, params) {
  const client = await getPool().connect();
  try {
    const result = await client.query(text, params);
    return result;
  } finally {
    client.release();
  }
}

async function migrate() {
  const schemaPath = path.join(__dirname, 'schema.sql');
  const sql = fs.readFileSync(schemaPath, 'utf8');
  try {
    await query(sql);
    console.log('[DB] Migration completed successfully');
  } catch (err) {
    console.error('[DB] Migration failed:', err.message);
    throw err;
  }

  // Seed admin Discord ID into whitelist
  const adminId = process.env.ADMIN_DISCORD_ID;
  if (adminId) {
    const exists = await query('SELECT id FROM whitelist WHERE discord_id = $1', [adminId]);
    if (exists.rows.length === 0) {
      await query(
        'INSERT INTO whitelist (discord_id, added_by) VALUES ($1, NULL) ON CONFLICT (discord_id) DO NOTHING',
        [adminId]
      );
      console.log(`[DB] Admin ${adminId} auto-added to whitelist`);
    }
  }

  // Seed extra whitelisted IDs from EXTRA_WHITELIST (comma-separated)
  const extraIds = (process.env.EXTRA_WHITELIST || '').split(',').map(s => s.trim()).filter(Boolean);
  for (const id of extraIds) {
    await query(
      'INSERT INTO whitelist (discord_id, added_by) VALUES ($1, NULL) ON CONFLICT (discord_id) DO NOTHING',
      [id]
    );
    console.log(`[DB] Extra whitelist ID ${id} seeded`);
  }
}

// --- User Queries ---

async function findOrCreateUser(discordUser) {
  const { id, username, discriminator, avatar } = discordUser;

  let result = await query(
    `SELECT * FROM users WHERE discord_id = $1`,
    [id]
  );

  if (result.rows.length === 0) {
    result = await query(
      `INSERT INTO users (discord_id, username, discriminator, avatar)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [id, username, discriminator || '0000', avatar || null]
    );
    console.log(`[DB] New user created: ${username}#${discriminator} (${id})`);
  } else {
    result = await query(
      `UPDATE users SET username = $1, discriminator = $2, avatar = $3, last_login = NOW()
       WHERE discord_id = $4
       RETURNING *`,
      [username, discriminator || '0000', avatar || null, id]
    );
    console.log(`[DB] Existing user updated: ${username}#${discriminator} (${id})`);
  }

  const user = result.rows[0];
  console.log(`[DB] User object returned:`, { id: user.id, discord_id: user.discord_id, username: user.username });
  return user;
}

async function getUserByDiscordId(discordId) {
  const result = await query('SELECT * FROM users WHERE discord_id = $1', [discordId]);
  return result.rows[0] || null;
}

async function getUserById(id) {
  const result = await query('SELECT * FROM users WHERE id = $1', [id]);
  return result.rows[0] || null;
}

async function getAllUsers() {
  const result = await query('SELECT id, discord_id, username, discriminator, avatar, role, is_banned, created_at, last_login FROM users ORDER BY id');
  return result.rows;
}

// --- Cheat Session Queries ---

async function createCheatSession(userId, authToken, ipAddress) {
  const sessionToken = require('uuid').v4();
  const result = await query(
    `INSERT INTO cheat_sessions (user_id, session_token, auth_token, ip_address)
     VALUES ($1, $2, $3, $4)
     RETURNING *`,
    [userId, sessionToken, authToken, ipAddress]
  );
  return result.rows[0];
}

async function getCheatSessionByToken(token) {
    const result = await query(
      `SELECT cs.*, u.discord_id, u.username, u.role
       FROM cheat_sessions cs
       JOIN users u ON cs.user_id = u.id
       WHERE cs.auth_token = $1`,
      [token]
    );
  return result.rows[0] || null;
}

async function updateCheatSessionConnection(sessionId, connected) {
  if (connected) {
    await query(
      `UPDATE cheat_sessions SET is_connected = true, last_ping = NOW() WHERE id = $1`,
      [sessionId]
    );
  } else {
    await query(
      `UPDATE cheat_sessions SET is_connected = false, disconnected_at = NOW() WHERE id = $1`,
      [sessionId]
    );
  }
}

async function updateCheatSessionPing(sessionId) {
  await query(
    `UPDATE cheat_sessions SET last_ping = NOW() WHERE id = $1`,
    [sessionId]
  );
}

async function getActiveSessionForUser(userId) {
  const result = await query(
    `SELECT * FROM cheat_sessions
     WHERE user_id = $1 AND is_connected = true
     ORDER BY last_ping DESC LIMIT 1`,
    [userId]
  );
  return result.rows[0] || null;
}

// --- Config Queries ---

async function saveConfig(userId, name, configType, data) {
  await query(
    `INSERT INTO cheat_configs (user_id, name, config_type, data)
     VALUES ($1, $2, $3, $4::jsonb)
     ON CONFLICT (user_id, name)
     DO UPDATE SET config_type = $3, data = $4::jsonb, updated_at = NOW()
     RETURNING *`,
    [userId, name, configType, JSON.stringify(data)]
  );
}

async function loadConfig(userId, name) {
  const result = await query(
    `SELECT * FROM cheat_configs WHERE user_id = $1 AND name = $2`,
    [userId, name]
  );
  return result.rows[0] || null;
}

async function deleteConfig(userId, name) {
  await query(
    `DELETE FROM cheat_configs WHERE user_id = $1 AND name = $2`,
    [userId, name]
  );
}

async function listConfigs(userId) {
  const result = await query(
    `SELECT name, config_type, updated_at FROM cheat_configs WHERE user_id = $1 ORDER BY updated_at DESC`,
    [userId]
  );
  return result.rows;
}

// --- HWID ---

async function linkHWID(userId, hwidHash, hwid) {
  // Check if HWID already linked to another user
  const existing = await query(
    'SELECT * FROM user_hwids WHERE hwid_hash = $1 AND user_id != $2 AND is_active = true',
    [hwidHash, userId]
  );
  if (existing.rows.length > 0) {
    return { error: 'HWID already linked to another user' };
  }

  const result = await query(
    `INSERT INTO user_hwids (user_id, hwid_hash, hwid)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id, hwid_hash)
     DO UPDATE SET is_active = true, last_seen = NOW(), hwid = $3
     RETURNING *`,
    [userId, hwidHash, hwid]
  );
  return result.rows[0];
}

async function getUserByHWID(hwidHash) {
  const result = await query(
    `SELECT u.* FROM users u
     JOIN user_hwids h ON h.user_id = u.id
     WHERE h.hwid_hash = $1 AND h.is_active = true`,
    [hwidHash]
  );
  return result.rows[0] || null;
}

async function unlinkHWID(userId, hwidHash) {
  await query(
    `UPDATE user_hwids SET is_active = false WHERE user_id = $1 AND hwid_hash = $2`,
    [userId, hwidHash]
  );
}

async function getHWIDsForUser(userId) {
  const result = await query(
    'SELECT * FROM user_hwids WHERE user_id = $1 ORDER BY created_at DESC',
    [userId]
  );
  return result.rows;
}

async function getAllHWIDs() {
  const result = await query(
    `SELECT h.*, u.discord_id, u.username, u.role
     FROM user_hwids h
     JOIN users u ON h.user_id = u.id
     ORDER BY h.last_seen DESC`
  );
  return result.rows;
}

// --- Whitelist ---

async function isWhitelisted(discordId) {
  const result = await query('SELECT * FROM whitelist WHERE discord_id = $1', [discordId]);
  return result.rows.length > 0;
}

async function getAllWhitelist() {
  const result = await query(
    `SELECT w.*, u.username AS added_by_name
     FROM whitelist w
     LEFT JOIN users u ON w.added_by = u.id
     ORDER BY w.created_at DESC`
  );
  return result.rows;
}

async function addWhitelist(discordId, addedBy) {
  const result = await query(
    `INSERT INTO whitelist (discord_id, added_by) VALUES ($1, $2)
     ON CONFLICT (discord_id) DO NOTHING
     RETURNING *`,
    [discordId, addedBy]
  );
  return result.rows[0] || null;
}

async function removeWhitelist(discordId) {
  await query('DELETE FROM whitelist WHERE discord_id = $1', [discordId]);
}

// --- Admin ---

async function banUser(userId) {
  await query('UPDATE users SET is_banned = true WHERE id = $1', [userId]);
}

async function unbanUser(userId) {
  await query('UPDATE users SET is_banned = false WHERE id = $1', [userId]);
}

async function setUserRole(userId, role) {
  const validRoles = ['user', 'admin', 'owner'];
  if (!validRoles.includes(role)) throw new Error('Invalid role');
  await query('UPDATE users SET role = $1 WHERE id = $2', [role, userId]);
}

async function getAllSessions() {
  const result = await query(
    `SELECT cs.*, u.discord_id, u.username
     FROM cheat_sessions cs
     JOIN users u ON cs.user_id = u.id
     ORDER BY cs.last_ping DESC
     LIMIT 100`
  );
  return result.rows;
}

module.exports = {
  getPool,
  query,
  migrate,
  findOrCreateUser,
  getUserByDiscordId,
  getUserById,
  getAllUsers,
  createCheatSession,
  getCheatSessionByToken,
  updateCheatSessionConnection,
  updateCheatSessionPing,
  getActiveSessionForUser,
  saveConfig,
  loadConfig,
  deleteConfig,
  listConfigs,
  linkHWID,
  getUserByHWID,
  unlinkHWID,
  getHWIDsForUser,
  getAllHWIDs,
  isWhitelisted,
  getAllWhitelist,
  addWhitelist,
  removeWhitelist,
  banUser,
  unbanUser,
  setUserRole,
  getAllSessions,
};
