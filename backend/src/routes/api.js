const express = require('express');
const router = express.Router();
const db = require('../db/index');
const { requireAuth } = require('../middleware/auth');

// GET /api/user - Get current user profile
router.get('/user', requireAuth, async (req, res) => {
  const user = await db.getUserById(req.user.id);
  res.json({
    id: user.id,
    discord_id: user.discord_id,
    username: user.username,
    discriminator: user.discriminator,
    avatar: user.avatar,
    role: user.role,
    created_at: user.created_at,
    last_login: user.last_login,
  });
});

// GET /api/session - Get current cheat session status
router.get('/session', requireAuth, async (req, res) => {
  const session = await db.getActiveSessionForUser(req.user.id);
  res.json({
    connected: !!session,
    session: session || null,
  });
});

// POST /api/session/auth-token - Generate auth token for cheat
// The cheat authenticates via HWID instead of web session
router.post('/session/auth-token', async (req, res) => {
  const { hwid_hash } = req.body;
  if (!hwid_hash) return res.status(400).json({ error: 'hwid_hash required' });

  const user = await db.getUserByHWID(hwid_hash);
  if (!user) return res.status(403).json({ error: 'HWID not linked. Link it on the website first.' });

  const ip = req.ip || (req.connection && req.connection.remoteAddress);
  const token = require('uuid').v4();
  const session = await db.createCheatSession(user.id, token, ip);

  res.json({
    session_id: session.id,
    auth_token: token,
  });
});

// GET /api/options - Get current cheat options state
router.get('/options', requireAuth, async (req, res) => {
  // This returns the default/initial options state
  // The actual live state comes through WebSocket
  const defaultOptions = {
    LegitBot: {
      AimBot: { Enabled: false, StrictLock: false, VisibleCheck: true, TargetNPC: false, ShowFov: false, HitBox: 0, FOV: 100, MaxDistance: 250, SmoothHorizontal: 50, SmoothVertical: 50, ClosestFov: 0, Prediction: false, PredictionMultiplier: 100, AimAssist: false, AimAssistStrength: 50, StickyAim: false, StickyAimStrength: 30 },
      SilentAim: { Enabled: false, Humanize: false, VisibleCheck: true, ShotNPC: false, ShowFOV: false, HitBox: 0, Fov: 100, MaxDistance: 250, MissChance: 0, ClosestFov: 0 },
      MagicBullets: { Enabled: false, WallBang: false, TargetNPC: false },
      Trigger: { Enabled: false, ShotNPC: false, VisibleCheck: true, MaxDistance: 250, ReactionTime: 0 },
    },
    Crosshair: { Enabled: true, ShowDot: true, ShowLines: true, ShowOutline: false, DynamicGap: false, Style: 0, Size: 8, Gap: 4, Thickness: 1, DotSize: 2, OutlineThickness: 1, Rounding: 0 },
    Visuals: {
      Players: { Enabled: true, Toogle: false, ShowNPC: false, ExcludeDeads: false, ShowLocalPlayer: false, VisibleCheck: true, RenderDistance: 250, EnableBox: true, BoxType: 0, EnableDistance: true, EnableHeadBol: true, RadarEnabled: false, Skeleton: true, Name: true, HealthBar: true, HealthBarType: 1, AmorBar: false, AmorBarType: 1, WeaponName: true, Chams: false, ChamsStyle: 0, DamageNumbers: false, LineToHead: false, CrosshairOnTarget: false, PulseCircle: false, RainbowSkeleton: false, SpinningRing: false, BoxBreath: false, HealthBar3D: false, EnemyArrow: false, DistanceRings: false, ScanLine: false },
      Vehicles: { Enabled: false, Toogle: false, ShowLockState: false, Name: true, Distance: true, Marker: false, VisibleCheck: true },
    },
    Exploits: {
      Self: { GodMode: false, NoClip: false, NoClipMode: 0, SpinBot: false, SpinBotSpeed: 20, NoRagDoll: false, SeatBelt: false, VehicleRepair: false, RemoveSpread: false, RemoveRecoil: false, WeaponSize: 1.0 },
      Session: { ShowSessionInfo: false },
    },
    General: { CaptureBypass: true, ShowWatermark: true, Vsync: true, ShowKeybindList: true, CleanTraces: false },
  };

  res.json(defaultOptions);
});

// GET /api/configs - List user's configs
router.get('/configs', requireAuth, async (req, res) => {
  const configs = await db.listConfigs(req.user.id);
  const typeNames = ['Camp', 'Rage', 'Legit', 'Roleplay'];
  res.json(configs.map(c => ({
    name: c.name,
    type: c.config_type,
    typeName: typeNames[c.config_type] || 'Unknown',
    date: c.updated_at,
  })));
});

// POST /api/configs - Save a config
router.post('/configs', requireAuth, async (req, res) => {
  const { name, configType, data } = req.body;
  if (!name) return res.status(400).json({ error: 'Name required' });

  try {
    await db.saveConfig(req.user.id, name, configType || 0, data || {});
    res.json({ success: true, message: 'Config saved' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/configs/:name - Delete a config
router.delete('/configs/:name', requireAuth, async (req, res) => {
  try {
    await db.deleteConfig(req.user.id, req.params.name);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/configs/:name - Load a config
router.get('/configs/:name', requireAuth, async (req, res) => {
  const config = await db.loadConfig(req.user.id, req.params.name);
  if (!config) return res.status(404).json({ error: 'Config not found' });
  res.json(config);
});

// --- HWID Routes ---

// POST /api/hwid/link - Link HWID hash to current user
router.post('/hwid/link', requireAuth, async (req, res) => {
  const { hwid_hash, hwid } = req.body;
  if (!hwid_hash) return res.status(400).json({ error: 'hwid_hash required' });

  const result = await db.linkHWID(req.user.id, hwid_hash, hwid || '');
  if (result.error) return res.status(409).json({ error: result.error });

  res.json({ success: true, hwid: result });
});

// POST /api/hwid/unlink - Unlink HWID
router.post('/hwid/unlink', requireAuth, async (req, res) => {
  const { hwid_hash } = req.body;
  if (!hwid_hash) return res.status(400).json({ error: 'hwid_hash required' });

  await db.unlinkHWID(req.user.id, hwid_hash);
  res.json({ success: true });
});

// GET /api/hwid/list - List HWIDs for current user
router.get('/hwid/list', requireAuth, async (req, res) => {
  const hwids = await db.getHWIDsForUser(req.user.id);
  res.json(hwids);
});

// --- Admin Routes ---

function isAdmin(req, res, next) {
  if (req.user.role !== 'admin' && req.user.role !== 'owner') {
    return res.status(403).json({ error: 'Forbidden' });
  }
  next();
}

// GET /api/admin/users - List all users
router.get('/admin/users', requireAuth, isAdmin, async (req, res) => {
  const users = await db.getAllUsers();
  res.json(users);
});

// GET /api/admin/sessions - List all active sessions
router.get('/admin/sessions', requireAuth, isAdmin, async (req, res) => {
  const sessions = await db.getAllSessions();
  res.json(sessions);
});

// POST /api/admin/users/:id/ban - Ban user
router.post('/admin/users/:id/ban', requireAuth, isAdmin, async (req, res) => {
  await db.banUser(req.params.id);
  res.json({ success: true });
});

// POST /api/admin/users/:id/unban - Unban user
router.post('/admin/users/:id/unban', requireAuth, isAdmin, async (req, res) => {
  await db.unbanUser(req.params.id);
  res.json({ success: true });
});

// POST /api/admin/users/:id/role - Set user role
router.post('/admin/users/:id/role', requireAuth, isAdmin, async (req, res) => {
  const { role } = req.body;
  if (!role) return res.status(400).json({ error: 'Role required' });
  try {
    await db.setUserRole(req.params.id, role);
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// GET /api/admin/hwids - List all HWIDs
router.get('/admin/hwids', requireAuth, isAdmin, async (req, res) => {
  const hwids = await db.getAllHWIDs();
  res.json(hwids);
});

// GET /api/admin/whitelist - List whitelist
router.get('/admin/whitelist', requireAuth, isAdmin, async (req, res) => {
  const list = await db.getAllWhitelist();
  res.json(list);
});

// POST /api/admin/whitelist - Add to whitelist
router.post('/admin/whitelist', requireAuth, isAdmin, async (req, res) => {
  const { discord_id } = req.body;
  if (!discord_id) return res.status(400).json({ error: 'discord_id required' });
  const entry = await db.addWhitelist(discord_id, req.user.id);
  res.json({ success: !!entry, entry });
});

// DELETE /api/admin/whitelist/:discordId - Remove from whitelist
router.delete('/admin/whitelist/:discordId', requireAuth, isAdmin, async (req, res) => {
  await db.removeWhitelist(req.params.discordId);
  res.json({ success: true });
});

module.exports = router;
