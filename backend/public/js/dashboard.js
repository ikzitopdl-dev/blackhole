let webWs = null;
let state = {};
let userId = null;
let userRole = 'user';
let cheatConnected = false;
let reconnectTimer = null;
let activeTab = 0;
let lastUserAction = 0;
let applyingState = false; // true while applyState() is running -- suppresses change events

function getTabs() {
  return userRole === 'admin' || userRole === 'owner'
    ? ['aimbot', 'visuals', 'exploits', 'configs', 'admin']
    : ['aimbot', 'visuals', 'exploits', 'configs'];
}

document.addEventListener('DOMContentLoaded', async () => {
  try {
    const resp = await fetch('/api/user');
    const user = await resp.json();
    userId = user.id;
    userRole = user.role;
    document.getElementById('statusUser').textContent = user.username || 'guest';
  } catch (err) {
    console.error('user load fail:', err);
  }

  try {
    const resp = await fetch('/api/options');
    state = await resp.json();
  } catch (err) {}

  buildTabs();
  switchTab(0);
  connectWebSocket();
  document.addEventListener('keydown', (e) => {
    const n = parseInt(e.key);
    const tabs = getTabs();
    if (n >= 1 && n <= tabs.length) switchTab(n - 1);
  });
});

function connectWebSocket() {
  clearTimeout(reconnectTimer);
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const url = `${proto}//${window.location.host}/ws`;
  const bar = document.getElementById('conn-status');

  if (webWs) { webWs.onclose = null; webWs.close(); }

  webWs = new WebSocket(url);

  webWs.onopen = () => {
    bar.textContent = 'websocket: connected';
    bar.className = 'conn-on';
    document.getElementById('statusConn').textContent = 'ws: 200';
    webWs.send(JSON.stringify({
      type: 'auth',
      userId: userId,
      sessionId: document.cookie.split(';').find(c => c.trim().startsWith('blackhole.sid='))?.split('=')[1] || '',
    }));
  };

  webWs.onmessage = (e) => {
    try { handleMessage(JSON.parse(e.data)); }
    catch (_) {}
  };

  webWs.onclose = () => {
    bar.textContent = 'websocket: disconnected';
    bar.className = 'conn-off';
    document.getElementById('statusConn').textContent = 'ws: 503';
    reconnectTimer = setTimeout(connectWebSocket, 3000);
  };

  webWs.onerror = () => webWs.close();
}

function sendWS(msg) {
  if (webWs && webWs.readyState === WebSocket.OPEN) {
    webWs.send(JSON.stringify(msg));
  }
}

function expandDotPaths(obj) {
  const result = {};
  for (const [key, val] of Object.entries(obj)) {
    const parts = key.split('.');
    let cur = result;
    for (let i = 0; i < parts.length - 1; i++) {
      if (!cur[parts[i]] || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {};
      cur = cur[parts[i]];
    }
    cur[parts[parts.length - 1]] = val;
  }
  return result;
}

function deepMerge(target, source) {
  for (const key of Object.keys(source)) {
    if (source[key] && typeof source[key] === 'object' && !Array.isArray(source[key])) {
      if (!target[key] || typeof target[key] !== 'object') target[key] = {};
      deepMerge(target[key], source[key]);
    } else {
      target[key] = source[key];
    }
  }
}

function handleMessage(msg) {
  switch (msg.type) {
    case 'cheat_status':
      cheatConnected = msg.connected;
      updateCheat(msg.connected);
      break;
    case 'cheat_disconnected':
      cheatConnected = false;
      updateCheat(false);
      break;
    case 'state_update':
      if (msg.state) {
        deepMerge(state, expandDotPaths(msg.state));
        // Don't redraw controls if user changed something in the last 15 seconds
        if (Date.now() - lastUserAction > 15000) applyState();
      }
      break;
    case 'config_list':
      renderConfigs(msg.configs || []);
      break;
    case 'config_status':
      showCfgStatus(msg.success, msg.message);
      break;
    case 'config_loaded':
      if (msg.data) { deepMerge(state, expandDotPaths(msg.data)); applyState(); }
      break;
    case 'error':
      console.error('err:', msg.message);
      break;
  }
}

function updateCheat(on) {
  const txt = document.getElementById('statusCheat');
  txt.textContent = on ? 'cheat: online' : 'cheat: offline';
}

function buildTabs() {
  const el = document.getElementById('tabs');
  const tabs = getTabs();
  el.innerHTML = tabs.map((t, i) =>
    `<div class="tab-btn${i === 0 ? ' active' : ''}" onclick="switchTab(${i})">${t}</div>`
  ).join('');
}

function switchTab(idx) {
  activeTab = idx;
  document.querySelectorAll('.tab-btn').forEach((b, i) => b.classList.toggle('active', i === idx));
  renderContent();
  applyState();
}

function renderContent() {
  const el = document.getElementById('tab-content');
  el.innerHTML = getContent(activeTab);
  bindAll();
  const tabs = getTabs();
  if (tabs[activeTab] === 'admin') {
    loadAdminUsers();
    loadAdminHWIDs();
    loadAdminWhitelist();
    loadAdminSessions();
  }
  if (tabs[activeTab] === 'configs') {
    loadHWIDList();
  }
}

function getContent(tab) {
  const card = (title, rows) =>
    `<div class="card"><div class="card-title"># ${title}</div>${rows.join('')}</div>`;
  const grid = (cards) => `<div class="card-grid">${cards.join('')}</div>`;

  const aimbotCards = [
    card('aimbot', [
      chk('LegitBot.AimBot.Enabled', 'enabled'),
      chk('LegitBot.AimBot.StrictLock', 'aim lock'),
      chk('LegitBot.AimBot.VisibleCheck', 'visible check'),
      chk('LegitBot.AimBot.TargetNPC', 'target npc'),
      chk('LegitBot.AimBot.ShowFov', 'show fov'),
      sel('LegitBot.AimBot.HitBox', 'hitbox', {0:'head',1:'neck',2:'chest'}),
    ]),
    card('settings', [
      sli('LegitBot.AimBot.FOV', 'fov', 0, 300, 100),
      sli('LegitBot.AimBot.MaxDistance', 'max dist', 0, 600, 250),
      sli('LegitBot.AimBot.SmoothHorizontal', 'smooth x', 0, 100, 0),
      sli('LegitBot.AimBot.SmoothVertical', 'smooth y', 0, 100, 0),
      sel('LegitBot.AimBot.ClosestFov', 'priority', {0:'fov',1:'distance',2:'health'}),
      chk('LegitBot.AimBot.Prediction', 'prediction'),
      sli('LegitBot.AimBot.PredictionMultiplier', 'pred mult', 0, 200, 100),
      chk('LegitBot.AimBot.AimAssist', 'aim assist'),
      sli('LegitBot.AimBot.AimAssistStrength', 'assist str', 0, 100, 50),
      chk('LegitBot.AimBot.StickyAim', 'sticky aim'),
      sli('LegitBot.AimBot.StickyAimStrength', 'sticky str', 0, 100, 30),
    ]),
    card('silent aim', [
      chk('LegitBot.SilentAim.Enabled', 'enabled'),
      chk('LegitBot.SilentAim.Humanize', 'humanize'),
      chk('LegitBot.SilentAim.VisibleCheck', 'visible check'),
      chk('LegitBot.SilentAim.ShotNPC', 'target npc'),
      chk('LegitBot.SilentAim.ShowFOV', 'show fov'),
      sel('LegitBot.SilentAim.HitBox', 'hitbox', {0:'head',1:'neck',2:'chest'}),
      sli('LegitBot.SilentAim.Fov', 'fov', 0, 300, 100),
      sli('LegitBot.SilentAim.MaxDistance', 'max dist', 0, 600, 250),
      sli('LegitBot.SilentAim.MissChance', 'miss chance', 0, 50, 0),
      sel('LegitBot.SilentAim.ClosestFov', 'priority', {0:'fov',1:'distance',2:'health'}),
    ]),
    card('magic bullets', [
      chk('LegitBot.MagicBullets.Enabled', 'enabled'),
      chk('LegitBot.MagicBullets.WallBang', 'wallbang'),
      chk('LegitBot.MagicBullets.TargetNPC', 'target npc'),
    ]),
    card('trigger bot', [
      chk('LegitBot.Trigger.Enabled', 'enabled'),
      chk('LegitBot.Trigger.ShotNPC', 'allow npc'),
      chk('LegitBot.Trigger.VisibleCheck', 'visible check'),
      sli('LegitBot.Trigger.MaxDistance', 'max dist', 0, 600, 250),
      sli('LegitBot.Trigger.ReactionTime', 'reaction', 0, 50, 0),
    ]),
    card('crosshair', [
      chk('Crosshair.Enabled', 'enabled'),
      chk('Crosshair.ShowDot', 'show dot'),
      chk('Crosshair.ShowLines', 'show lines'),
      chk('Crosshair.ShowOutline', 'show outline'),
      chk('Crosshair.DynamicGap', 'dynamic gap'),
      sel('Crosshair.Style', 'style', {0:'cross',1:'circle',2:'cross+circle',3:'dot only'}),
      sli('Crosshair.Size', 'size', 1, 30, 8),
      sli('Crosshair.Gap', 'gap', 0, 20, 4),
      sli('Crosshair.Thickness', 'thickness', 1, 8, 1),
      sli('Crosshair.DotSize', 'dot size', 1, 8, 2),
      sli('Crosshair.OutlineThickness', 'outline', 1, 4, 1),
      sli('Crosshair.Rounding', 'rounding', 0, 12, 0),
    ]),
  ];

  const visualsCards = [
    card('player esp', [
      chk('Visuals.Players.Enabled', 'enabled'),
      chk('Visuals.Players.Toogle', 'bind esp'),
      chk('Visuals.Players.ShowNPC', 'show npc'),
      chk('Visuals.Players.ExcludeDeads', 'exclude deads'),
      chk('Visuals.Players.ShowLocalPlayer', 'local player'),
      chk('Visuals.Players.VisibleCheck', 'visible check'),
      sli('Visuals.Players.RenderDistance', 'render dist', 0, 500, 250),
    ]),
    card('player settings', [
      chk('Visuals.Players.EnableBox', 'box'),
      sel('Visuals.Players.BoxType', 'box style', {0:'normal',1:'corner'}),
      chk('Visuals.Players.EnableDistance', 'distance'),
      chk('Visuals.Players.EnableHeadBol', 'head circle'),
      chk('Visuals.Players.RadarEnabled', 'radar'),
      chk('Visuals.Players.Skeleton', 'skeleton'),
      chk('Visuals.Players.Name', 'name'),
      chk('Visuals.Players.HealthBar', 'healthbar'),
      sel('Visuals.Players.HealthBarType', 'healthbar pos', {0:'top',1:'right',2:'bottom',3:'left'}),
      chk('Visuals.Players.AmorBar', 'armor bar'),
      sel('Visuals.Players.AmorBarType', 'armor pos', {0:'top',1:'right',2:'bottom',3:'left'}),
      chk('Visuals.Players.WeaponName', 'weapon name'),
      chk('Visuals.Players.Chams', 'chams'),
      sel('Visuals.Players.ChamsStyle', 'chams style', {0:'solid',1:'wireframe',2:'glow'}),
      chk('Visuals.Players.DamageNumbers', 'dmg numbers'),
    ]),
    card('vehicle esp', [
      chk('Visuals.Vehicles.Enabled', 'enabled'),
      chk('Visuals.Vehicles.Toogle', 'bind esp'),
      chk('Visuals.Vehicles.ShowLockState', 'lock state'),
      chk('Visuals.Vehicles.Name', 'name'),
      chk('Visuals.Vehicles.Distance', 'distance'),
      chk('Visuals.Vehicles.Marker', 'marker'),
      chk('Visuals.Vehicles.VisibleCheck', 'visible check'),
    ]),
    card('colors', [
      col('Visuals.Players.BoxColor', 'visible box'),
      col('Visuals.Players.InvisibleVisibleBoxColor', 'invis box'),
      col('Visuals.Players.SkeletonColor', 'skel color'),
      col('Visuals.Players.InvisibleSkeletonColor', 'invis skel'),
      col('Visuals.Players.HealthBarColor', 'healthbar'),
      col('Visuals.Players.HeadCircleColor', 'head circle'),
      col('Visuals.Vehicles.MarkerColor', 'marker'),
      col('Visuals.Vehicles.DistanceColor', 'distance'),
      col('Visuals.Vehicles.NameColor', 'text'),
    ]),
    card('extras', [
      chk('Visuals.Players.LineToHead', 'line to head'),
      chk('Visuals.Players.CrosshairOnTarget', 'crosshair target'),
      chk('Visuals.Players.PulseCircle', 'pulse circle'),
      chk('Visuals.Players.RainbowSkeleton', 'rainbow skel'),
      chk('Visuals.Players.SpinningRing', 'spinning ring'),
      chk('Visuals.Players.BoxBreath', 'box breath'),
      chk('Visuals.Players.HealthBar3D', 'healthbar 3d'),
      chk('Visuals.Players.EnemyArrow', 'enemy arrow'),
      chk('Visuals.Players.DistanceRings', 'dist rings'),
      chk('Visuals.Players.ScanLine', 'scan line'),
      col('Visuals.Players.SnapLineColor', 'snap line'),
      col('Visuals.Players.FilledBoxColor', 'filled box'),
      col('Visuals.Players.OffscreenColor', 'offscreen'),
    ]),
  ];

  const exploitsCards = [
    card('self', [
      chk('Exploits.Self.GodMode', 'god mode'),
      chk('Exploits.Self.NoClip', 'no clip'),
      sel('Exploits.Self.NoClipMode', 'noclip mode', {0:'normal',1:'invisible'}),
      chk('Exploits.Self.SpinBot', 'fake lag'),
      sli('Exploits.Self.SpinBotSpeed', 'lag range', 1, 50, 20),
      chk('Exploits.Self.NoRagDoll', 'no ragdoll'),
      chk('Exploits.Self.SeatBelt', 'seatbelt'),
      chk('Exploits.Self.VehicleRepair', 'repair'),
    ]),
    card('weapon', [
      chk('Exploits.Self.RemoveSpread', 'remove spread'),
      chk('Exploits.Self.RemoveRecoil', 'remove recoil'),
      sli('Exploits.Self.WeaponSize', 'weapon size', 0.1, 100, 1),
    ]),
    card('others', [
      chk('General.CaptureBypass', 'capture bypass'),
      chk('General.CleanTraces', 'clean traces'),
      chk('General.ShowWatermark', 'show watermark'),
      chk('General.Vsync', 'vsync'),
      chk('General.ShowKeybindList', 'show keybinds'),
      chk('Exploits.Session.ShowSessionInfo', 'session info'),
    ]),
    card('actions', [
      `<button class="btn" style="width:100%" onclick="sendWS({type:'command',command:'unload'})">unload cheat</button>`,
    ]),
  ];

  const configsCards = [
    card('create config', [
      `<div class="input-wrap"><label>name</label><input type="text" id="configName" placeholder="my_config"></div>`,
      `<div class="select-wrap"><label>type</label>
        <select id="configType">
          <option value="0">camp</option>
          <option value="1">rage</option>
          <option value="2">legit</option>
          <option value="3">roleplay</option>
        </select>
      </div>`,
      `<button class="btn" style="width:100%;margin-top:6px" onclick="saveConfig()">save</button>`,
      `<div id="configStatus" class="config-status"></div>`,
    ]),
    card('load config', [
      `<div id="configList"><div class="config-empty">no configs</div></div>`,
    ]),
    card('hwid link', [
      `<div class="input-wrap"><label>hwid hash</label><input type="text" id="hwidInput" placeholder="paste from cheat console"></div>`,
      `<button class="btn" style="width:100%;margin-top:6px" onclick="linkHWID()">link hwid</button>`,
      `<div id="hwidStatus" class="config-status"></div>`,
      `<div id="hwidList" style="margin-top:8px"></div>`,
    ]),
  ];

  const adminCards = [
    card('users', [
      `<button class="btn btn-sm" onclick="loadAdminUsers()" style="float:right;margin-top:-4px">refresh</button>`,
      `<div id="adminUsersList"><div class="config-empty">loading...</div></div>`,
    ]),
    card('hwids', [
      `<button class="btn btn-sm" onclick="loadAdminHWIDs()" style="float:right;margin-top:-4px">refresh</button>`,
      `<div id="adminHWIDsList"><div class="config-empty">loading...</div></div>`,
    ]),
    card('whitelist', [
      `<div style="display:flex;gap:6px;margin-bottom:8px">
        <input type="text" id="whitelistInput" style="flex:1;background:var(--bg4);border:1px solid var(--border);color:var(--text);font-family:var(--font-body);font-size:16px;padding:4px 8px;outline:none" placeholder="discord id">
        <button class="btn btn-sm" onclick="addWhitelist()">add</button>
      </div>`,
      `<div id="adminWhitelistList"><div class="config-empty">loading...</div></div>`,
    ]),
    card('sessions', [
      `<button class="btn btn-sm" onclick="loadAdminSessions()" style="float:right;margin-top:-4px">refresh</button>`,
      `<div id="adminSessionsList"><div class="config-empty">loading...</div></div>`,
    ]),
  ];

  const all = [aimbotCards, visualsCards, exploitsCards, configsCards, adminCards];
  return grid(all[tab] || ['<div class="config-empty">empty</div>']);
}

function chk(path, label) {
  return `<label class="check-wrap"><input type="checkbox" data-path="${path}"> <span>${label}</span></label>`;
}

function sli(path, label, min, max, def) {
  const pct = max > 0 ? ((def - min) / (max - min)) * 100 : 0;
  return `<div class="slider-wrap"><label>${label}</label><input type="range" min="${min}" max="${max}" step="${max > 50 ? '1' : '0.1'}" data-path="${path}" value="${def}" style="--fill:${pct}%"><span class="slider-val">${def}</span></div>`;
}

function sel(path, label, opts) {
  const o = Object.entries(opts).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
  return `<div class="select-wrap"><label>${label}</label><select data-path="${path}">${o}</select></div>`;
}

function col(path, label) {
  return `<div class="color-wrap"><label>${label}</label><input type="color" data-path="${path}" value="#ffffff"></div>`;
}

document.addEventListener('DOMContentLoaded', () => {
  const obs = new MutationObserver(() => bindAll());
  obs.observe(document.getElementById('tab-content'), { childList: true, subtree: true });
  setTimeout(bindAll, 100);
});

function bindAll() {
  bindChecks();
  bindSliders();
  bindSelects();
  bindColors();
}

function bindChecks() {
  document.querySelectorAll('.check-wrap input[type="checkbox"]').forEach((cb) => {
    if (cb.dataset.bound) return;
    cb.dataset.bound = '1';
    cb.addEventListener('change', (e) => {
      if (applyingState) return;
      const path = e.target.dataset.path;
      const val = e.target.checked;
      lastUserAction = Date.now();
      setNested(state, path, val);
      sendWS({ type: 'set_option', path, value: val });
    });
  });
}

function bindSliders() {
  document.querySelectorAll('.slider-wrap input[type="range"]').forEach((sl) => {
    if (sl.dataset.bound) return;
    sl.dataset.bound = '1';
    const valEl = sl.parentElement.querySelector('.slider-val');
    const upd = (el) => {
      const mn = parseFloat(el.min) || 0;
      const mx = parseFloat(el.max) || 100;
      const v = parseFloat(el.value);
      const p = mx > mn ? ((v - mn) / (mx - mn)) * 100 : 0;
      el.style.setProperty('--fill', p + '%');
    };
    sl.addEventListener('input', (e) => {
      if (valEl) valEl.textContent = e.target.value;
      upd(e.target);
    });
    sl.addEventListener('change', (e) => {
      if (applyingState) return;
      const path = e.target.dataset.path;
      const val = parseFloat(e.target.value);
      lastUserAction = Date.now();
      setNested(state, path, val);
      sendWS({ type: 'set_option', path, value: val });
    });
    upd(sl);
  });
}

function bindSelects() {
  document.querySelectorAll('.select-wrap select').forEach((sel) => {
    if (sel.dataset.bound) return;
    sel.dataset.bound = '1';
    sel.addEventListener('change', (e) => {
      if (applyingState) return;
      const path = e.target.dataset.path;
      const val = parseInt(e.target.value);
      lastUserAction = Date.now();
      setNested(state, path, val);
      sendWS({ type: 'set_option', path, value: val });
    });
  });
}

function bindColors() {
  document.querySelectorAll('.color-wrap input[type="color"]').forEach((c) => {
    if (c.dataset.bound) return;
    c.dataset.bound = '1';
    c.addEventListener('change', (e) => {
      const path = e.target.dataset.path;
      const hex = e.target.value;
      const f4 = hexToF4(hex);
      setNested(state, path, f4);
      sendWS({ type: 'set_option', path, value: f4, format: 'float4' });
    });
  });
}

function getNested(obj, path) {
  return path.split('.').reduce((o, p) => o?.[p], obj);
}

function setNested(obj, path, val) {
  const parts = path.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!cur[parts[i]]) cur[parts[i]] = {};
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = val;
}

function applyState() {
  applyingState = true;
  document.querySelectorAll('.check-wrap input[type="checkbox"]').forEach((cb) => {
    const v = getNested(state, cb.dataset.path);
    if (v !== undefined) cb.checked = !!v;
  });
  document.querySelectorAll('.slider-wrap input[type="range"]').forEach((sl) => {
    const v = getNested(state, sl.dataset.path);
    const ve = sl.parentElement.querySelector('.slider-val');
    if (v !== undefined) {
      sl.value = v;
      if (ve) ve.textContent = v;
      const mn = parseFloat(sl.min) || 0;
      const mx = parseFloat(sl.max) || 100;
      const p = mx > mn ? ((v - mn) / (mx - mn)) * 100 : 0;
      sl.style.setProperty('--fill', p + '%');
    }
  });
  document.querySelectorAll('.select-wrap select').forEach((sel) => {
    const v = getNested(state, sel.dataset.path);
    if (v !== undefined) sel.value = v;
  });
  document.querySelectorAll('.color-wrap input[type="color"]').forEach((c) => {
    const v = getNested(state, c.dataset.path);
    if (v && Array.isArray(v) && v.length >= 3) c.value = f4ToHex(v);
  });
  applyingState = false;
}

function hexToF4(hex) {
  hex = hex.replace('#', '');
  return [parseInt(hex.substr(0,2),16)/255, parseInt(hex.substr(2,2),16)/255, parseInt(hex.substr(4,2),16)/255, 1];
}

function f4ToHex(f4) {
  return '#' + [Math.round(f4[0]*255), Math.round(f4[1]*255), Math.round(f4[2]*255)].map(c => c.toString(16).padStart(2,'0')).join('');
}

function saveConfig() {
  const n = document.getElementById('configName')?.value;
  const t = parseInt(document.getElementById('configType')?.value || '0');
  if (!n) { showCfgStatus(false, 'enter a name'); return; }
  sendWS({ type: 'save_config', name: n, configType: t, data: state });
}

function loadConfig(name) { sendWS({ type: 'load_config', filename: name }); }
function deleteConfig(name) { if (confirm('delete "' + name + '"?')) sendWS({ type: 'delete_config', filename: name }); }

function renderConfigs(configs) {
  const el = document.getElementById('configList');
  if (!el) return;
  if (!configs || !configs.length) { el.innerHTML = '<div class="config-empty">no configs</div>'; return; }
  const tn = ['camp','rage','legit','roleplay'];
  el.innerHTML = configs.map(c => {
    const n = c.name || c.filename || '?';
    return `<div class="config-item" onclick="loadConfig('${n}')" oncontextmenu="event.preventDefault();deleteConfig('${n}')">
      <div style="display:flex;justify-content:space-between"><span class="cfg-name">${n}</span><span class="cfg-type">${tn[c.type]||'?'}</span></div>
      <div style="display:flex;justify-content:space-between;margin-top:2px"><span class="cfg-date">${c.date||''}</span><span class="cfg-hint">lmb: load | rmb: del</span></div>
    </div>`;
  }).join('');
}

function showCfgStatus(ok, msg) {
  const el = document.getElementById('configStatus');
  if (el) { el.textContent = msg || ''; el.style.color = ok ? '#b388ff' : '#f66'; setTimeout(() => { if (el) el.textContent = ''; }, 3000); }
}

// ─── HWID ───────────────────────────────────────────────────────────────────────

async function linkHWID() {
  const inp = document.getElementById('hwidInput');
  const st = document.getElementById('hwidStatus');
  if (!inp || !inp.value.trim()) { if (st) st.textContent = 'enter a hwid hash'; return; }
  try {
    const r = await fetch('/api/hwid/link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hwid_hash: inp.value.trim(), hwid: inp.value.trim() }),
    });
    const data = await r.json();
    if (r.ok) {
      if (st) { st.textContent = 'hwid linked!'; st.style.color = '#b388ff'; }
      inp.value = '';
      loadHWIDList();
    } else {
      if (st) { st.textContent = data.error || 'failed'; st.style.color = '#f66'; }
    }
  } catch (e) {
    if (st) { st.textContent = 'error'; st.style.color = '#f66'; }
  }
}

async function loadHWIDList() {
  const el = document.getElementById('hwidList');
  if (!el) return;
  try {
    const r = await fetch('/api/hwid/list');
    if (!r.ok) { el.innerHTML = ''; return; }
    const hwids = await r.json();
    if (!hwids || !hwids.length) { el.innerHTML = '<div class="config-empty">no hwids linked</div>'; return; }
    el.innerHTML = hwids.map(h =>
      `<div class="config-item" style="font-size:16px">${h.hwid_hash ? h.hwid_hash.substring(0, 24) + '...' : 'n/a'}</div>`
    ).join('');
  } catch (_) { el.innerHTML = ''; }
}

// ─── Admin ──────────────────────────────────────────────────────────────────────

async function loadAdminUsers() {
  const el = document.getElementById('adminUsersList');
  if (!el) return;
  el.innerHTML = '<div class="config-empty">loading...</div>';
  try {
    const r = await fetch('/api/admin/users');
    if (r.status === 403) { el.innerHTML = '<div class="config-empty">access denied</div>'; return; }
    const u = await r.json();
    if (!u.length) { el.innerHTML = '<div class="config-empty">no users</div>'; return; }
    el.innerHTML = `<table class="admin-table">
      <tr><th>id</th><th>discord</th><th>user</th><th>role</th><th>banned</th><th>actions</th></tr>
      ${u.map(x => `<tr>
        <td>${x.id}</td><td>${x.discord_id}</td><td>${x.username}</td><td>${x.role}</td><td>${x.is_banned?'yes':'no'}</td>
        <td>${!x.is_banned?`<button class="btn btn-sm" onclick="banUser(${x.id})">ban</button>`:`<button class="btn btn-sm" onclick="unbanUser(${x.id})">unban</button>`}
        <select class="role-select" onchange="setRole(${x.id},this.value)">
          <option value="user" ${x.role==='user'?'selected':''}>user</option>
          <option value="admin" ${x.role==='admin'?'selected':''}>admin</option>
          <option value="owner" ${x.role==='owner'?'selected':''}>owner</option>
        </select></td>
      </tr>`).join('')}
    </table>`;
  } catch (_) { el.innerHTML = '<div class="config-empty">error</div>'; }
}

async function banUser(id) { if (!confirm('ban user '+id+'?')) return; await fetch('/api/admin/users/'+id+'/ban',{method:'POST'}); loadAdminUsers(); }
async function unbanUser(id) { await fetch('/api/admin/users/'+id+'/unban',{method:'POST'}); loadAdminUsers(); }
async function setRole(id, role) { await fetch('/api/admin/users/'+id+'/role',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({role})}); loadAdminUsers(); }

async function loadAdminHWIDs() {
  const el = document.getElementById('adminHWIDsList');
  if (!el) return;
  el.innerHTML = '<div class="config-empty">loading...</div>';
  try {
    const r = await fetch('/api/admin/hwids');
    if (r.status === 403) { el.innerHTML = '<div class="config-empty">access denied</div>'; return; }
    const h = await r.json();
    if (!h.length) { el.innerHTML = '<div class="config-empty">no hwids</div>'; return; }
    el.innerHTML = `<table class="admin-table">
      <tr><th>id</th><th>user</th><th>hwid</th><th>active</th><th>last seen</th></tr>
      ${h.map(x => `<tr>
        <td>${x.id}</td><td>${x.username} (${x.discord_id})</td>
        <td style="font-size:13px">${x.hwid_hash?x.hwid_hash.substr(0,16)+'...':'n/a'}</td>
        <td>${x.is_active?'yes':'no'}</td>
        <td>${x.last_seen?new Date(x.last_seen).toLocaleString():'never'}</td>
      </tr>`).join('')}
    </table>`;
  } catch (_) { el.innerHTML = '<div class="config-empty">error</div>'; }
}

async function loadAdminWhitelist() {
  const el = document.getElementById('adminWhitelistList');
  if (!el) return;
  el.innerHTML = '<div class="config-empty">loading...</div>';
  try {
    const r = await fetch('/api/admin/whitelist');
    if (r.status === 403) { el.innerHTML = '<div class="config-empty">access denied</div>'; return; }
    const w = await r.json();
    if (!w.length) { el.innerHTML = '<div class="config-empty">empty</div>'; return; }
    el.innerHTML = `<table class="admin-table">
      <tr><th>discord id</th><th>added by</th><th>date</th><th>actions</th></tr>
      ${w.map(x => `<tr>
        <td>${x.discord_id}</td><td>${x.added_by_name||'n/a'}</td>
        <td>${new Date(x.created_at).toLocaleDateString()}</td>
        <td><button class="btn btn-sm" onclick="remWhitelist('${x.discord_id}')">remove</button></td>
      </tr>`).join('')}
    </table>`;
  } catch (_) { el.innerHTML = '<div class="config-empty">error</div>'; }
}

async function addWhitelist() {
  const inp = document.getElementById('whitelistInput');
  if (!inp || !inp.value.trim()) return;
  await fetch('/api/admin/whitelist', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({discord_id:inp.value.trim()})});
  inp.value = '';
  loadAdminWhitelist();
}

async function remWhitelist(id) { if (!confirm('remove '+id+'?')) return; await fetch('/api/admin/whitelist/'+encodeURIComponent(id),{method:'DELETE'}); loadAdminWhitelist(); }

async function loadAdminSessions() {
  const el = document.getElementById('adminSessionsList');
  if (!el) return;
  el.innerHTML = '<div class="config-empty">loading...</div>';
  try {
    const r = await fetch('/api/admin/sessions');
    if (r.status === 403) { el.innerHTML = '<div class="config-empty">access denied</div>'; return; }
    const s = await r.json();
    if (!s.length) { el.innerHTML = '<div class="config-empty">no sessions</div>'; return; }
    el.innerHTML = `<table class="admin-table">
      <tr><th>id</th><th>user</th><th>token</th><th>ip</th><th>connected</th><th>last ping</th></tr>
      ${s.map(x => `<tr>
        <td>${x.id}</td><td>${x.username} (${x.discord_id})</td>
        <td style="font-size:13px">${x.auth_token?x.auth_token.substr(0,10)+'...':'n/a'}</td>
        <td>${x.ip_address||'n/a'}</td><td>${x.is_connected?'yes':'no'}</td>
        <td>${x.last_ping?new Date(x.last_ping).toLocaleString():'never'}</td>
      </tr>`).join('')}
    </table>`;
  } catch (_) { el.innerHTML = '<div class="config-empty">error</div>'; }
}
