const http = require('http');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const url = require('url');
const { PDFDocument } = require('pdf-lib');
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const sharp = require('sharp');

// Paths for data storage
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'db.json');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const USE_R2 = String(process.env.MAP_STORAGE || 'local').toLowerCase() === 'r2';
const R2_BUCKET = process.env.R2_BUCKET || '';
const R2_PUBLIC_URL = String(process.env.R2_PUBLIC_URL || '').replace(/\/$/, '');
const r2 = USE_R2 ? new S3Client({ region: 'auto', endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`, credentials: { accessKeyId: process.env.R2_ACCESS_KEY_ID || '', secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '' } }) : null;

// Ensure directories exist
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });
if (USE_R2 && (!process.env.R2_ACCOUNT_ID || !R2_BUCKET || !process.env.R2_ACCESS_KEY_ID || !process.env.R2_SECRET_ACCESS_KEY || !R2_PUBLIC_URL)) throw new Error('MAP_STORAGE=r2 requires R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_PUBLIC_URL');

async function storeAsset(prefix, filename, buffer, contentType) {
  if (!USE_R2) { await fsp.writeFile(path.join(UPLOAD_DIR, filename), buffer); return { filename, storage_provider: 'local', storage_key: null, image_url: null }; }
  const key = `${prefix}/${filename}`; await r2.send(new PutObjectCommand({ Bucket: R2_BUCKET, Key: key, Body: buffer, ContentType: contentType, CacheControl: 'public, max-age=31536000, immutable' }));
  return { filename, storage_provider: 'r2', storage_key: key, image_url: `${R2_PUBLIC_URL}/${key.split('/').map(encodeURIComponent).join('/')}` };
}

async function createMapDisplayAsset(campaignId, filename, buffer) {
  const base = filename.replace(/\.[^.]+$/, '');
  const displayFilename = `${base}_display.webp`;
  const displayBuffer = await sharp(buffer)
    .resize({ width: 4096, height: 4096, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 84, effort: 4 })
    .toBuffer();
  return storeAsset(`campaign-${campaignId}/maps/display`, displayFilename, displayBuffer, 'image/webp');
}

async function streamToBuffer(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

async function ensureLargeMapDisplayAssets() {
  if (!USE_R2) return;
  const db = await loadDB();
  let changed = false;
  for (const map of db.maps || []) {
    if (!['world', 'town'].includes(map.type) || Math.max(Number(map.width) || 0, Number(map.height) || 0) <= 4096 || map.display_storage_key || map.storage_provider !== 'r2' || !map.storage_key) continue;
    try {
      console.log(`Creating optimized display copy for map ${map.id}: ${map.name}`);
      const object = await r2.send(new GetObjectCommand({ Bucket: R2_BUCKET, Key: map.storage_key }));
      const original = await streamToBuffer(object.Body);
      const display = await createMapDisplayAsset(map.campaign_id, map.filename, original);
      map.display_url = display.image_url;
      map.display_storage_key = display.storage_key;
      changed = true;
      console.log(`Display copy ready for map ${map.id}`);
    } catch (err) {
      console.error(`Could not create display copy for map ${map.id}`, err);
    }
  }
  if (changed) await saveDB(db);
}

// Simple JWT-like token using HMAC SHA256
const JWT_SECRET = process.env.JWT_SECRET || 'secret-key-change';

function base64url(input) {
  return Buffer.from(input).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function signToken(payload) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const headerEnc = base64url(JSON.stringify(header));
  const payloadEnc = base64url(JSON.stringify(payload));
  const data = `${headerEnc}.${payloadEnc}`;
  const signature = crypto.createHmac('sha256', JWT_SECRET).update(data).digest('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  return `${data}.${signature}`;
}

function verifyToken(token) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [headerEnc, payloadEnc, signature] = parts;
    const data = `${headerEnc}.${payloadEnc}`;
    const expected = crypto.createHmac('sha256', JWT_SECRET).update(data).digest('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
    if (signature !== expected) return null;
    const payload = JSON.parse(Buffer.from(payloadEnc, 'base64').toString());
    return payload;
  } catch (err) {
    return null;
  }
}

// Password hashing using pbkdf2
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, 10000, 64, 'sha512').toString('hex');
  return `${salt}:${hash}`;
}

function comparePassword(password, stored) {
  const [salt, hash] = stored.split(':');
  const derived = crypto.pbkdf2Sync(password, salt, 10000, 64, 'sha512').toString('hex');
  return derived === hash;
}

// Data store operations
async function loadDB() {
  const emptyDB = () => ({
      users: [],
      campaigns: [],
      maps: [],
      tokens: [],
      fog: [],
      characters: [],
      walls: [],
      token_profiles: [],
      roll_logs: [],
    });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const text = await fsp.readFile(DATA_FILE, 'utf8');
      return JSON.parse(text);
    } catch (err) {
      if (err.code === 'ENOENT') return emptyDB();
      if (attempt === 2) throw err;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  }
}

let saveQueue = Promise.resolve();
function saveDB(db) {
  const snapshot = JSON.stringify(db, null, 2);
  saveQueue = saveQueue.then(async () => {
    const temporaryFile = `${DATA_FILE}.tmp`;
    const backupFile = `${DATA_FILE}.backup`;
    await fsp.writeFile(temporaryFile, snapshot, 'utf8');
    try { await fsp.copyFile(DATA_FILE, backupFile); } catch (err) { if (err.code !== 'ENOENT') throw err; }
    await fsp.rename(temporaryFile, DATA_FILE);
  });
  return saveQueue;
}

// Helper to parse JSON body
async function parseJSON(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => {
      data += chunk;
      // Increase the maximum allowable request size. Previously this was
      // limited to ~10 MB (1e7 characters), which prevented uploading
      // high-resolution maps. 50 MB (5e7 characters) should be
      // sufficient for full-HD images encoded as base64. Adjust as
      // needed if you plan to upload even larger assets.
      if (data.length > 5e7) {
        // too big
        req.connection.destroy();
        reject(new Error('Request body too large'));
      }
    });
    req.on('end', () => {
      try {
        const obj = data ? JSON.parse(data) : {};
        resolve(obj);
      } catch (e) {
        reject(e);
      }
    });
  });
}

// Send JSON response with CORS
function sendJSON(res, statusCode, obj) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS'
  });
  res.end(JSON.stringify(obj));
}

// Serve static file from uploads
async function serveUpload(req, res, pathname) {
  const filename = pathname.replace('/uploads/', '');
  const filepath = path.join(UPLOAD_DIR, filename);
  if (!fs.existsSync(filepath)) {
    res.writeHead(404, { 'Access-Control-Allow-Origin': '*' });
    return res.end('Not found');
  }
  const stream = fs.createReadStream(filepath);
  const ext = path.extname(filepath).toLowerCase();
  const mime = ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': mime, 'Access-Control-Allow-Origin': '*' });
  stream.pipe(res);
}

// Generate next ID for a given collection
function nextId(items) {
  return items.length === 0 ? 1 : Math.max(...items.map(i => i.id)) + 1;
}

function ensureProfileTokensForMap(db, map, profile) {
  const definitions = [{ slot: 'primary', name: profile.name, image: profile.image, image_url: profile.image_url, vision_range: profile.vision_range, category: 'Humanoid' }, ...(profile.companions || []).map(companion => ({ slot: `companion:${companion.id}`, name: companion.name, image: null, image_url: null, vision_range: companion.vision_range ?? 30, category: companion.category || 'Beast' }))];
  const created = [];
  definitions.forEach((definition, index) => {
    let token = db.tokens.find(item => item.map_id === map.id && item.owner_id === profile.user_id && (definition.slot === 'primary' ? (!item.profile_slot || item.profile_slot === 'primary') : item.profile_slot === definition.slot));
    if (!token) {
      token = { id: nextId(db.tokens), map_id: map.id, owner_id: profile.user_id, profile_slot: definition.slot, name: definition.name, image: definition.image, image_url: definition.image_url, category: definition.category, x: map.grid_size * (index + 1) - map.grid_size / 2, y: map.grid_size / 2, size: map.grid_size, rotation: 0, hp: null, ac: null, initiative: null, notes: definition.slot === 'primary' ? '' : 'Persistent companion or summon', conditions: [], visible: 1, vision_range: definition.vision_range, statblock: null };
      db.tokens.push(token); created.push(token);
    } else {
      Object.assign(token, { profile_slot: definition.slot, name: definition.name, image: definition.image, image_url: definition.image_url, category: definition.category, vision_range: definition.vision_range });
    }
  });
  const validSlots = new Set(definitions.map(item => item.slot));
  db.tokens = db.tokens.filter(token => token.map_id !== map.id || token.owner_id !== profile.user_id || !token.profile_slot?.startsWith('companion:') || validSlots.has(token.profile_slot));
  return created;
}

const server = http.createServer(async (req, res) => {
  const parsed = url.parse(req.url, true);
  const pathname = parsed.pathname || '';
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(200, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS'
    });
    return res.end();
  }
  // Serve uploads
  if (pathname.startsWith('/uploads/')) {
    return serveUpload(req, res, pathname);
  }
  // Load database
  const db = await loadDB();
  if (!Array.isArray(db.characters)) db.characters = [];
  if (!Array.isArray(db.roll_logs)) db.roll_logs = [];
  if (!Array.isArray(db.walls)) db.walls = [];
  if (!Array.isArray(db.token_profiles)) db.token_profiles = [];
  // Always derive public R2 URLs from the active domain. This keeps existing
  // records working when moving from r2.dev to a custom assets domain.
  if (USE_R2) {
    [...db.maps, ...db.tokens, ...db.token_profiles].forEach(asset => {
      if (asset.storage_provider === 'r2' && asset.storage_key) {
        asset.image_url = `${R2_PUBLIC_URL}/${asset.storage_key.split('/').map(encodeURIComponent).join('/')}`;
      }
    });
    db.maps.forEach(map => {
      if (map.display_storage_key) map.display_url = `${R2_PUBLIC_URL}/${map.display_storage_key.split('/').map(encodeURIComponent).join('/')}`;
    });
  }
  // Extract token
  const authHeader = req.headers['authorization'];
  let currentUser = null;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7);
    const payload = verifyToken(token);
    if (payload) currentUser = payload;
  }
  // Routing
  try {
    // Authentication routes
    if (req.method === 'POST' && pathname === '/api/register') {
      const body = await parseJSON(req);
      const { username, password, role } = body;
      if (!username || !password) {
        return sendJSON(res, 400, { message: 'Username and password required' });
      }
      if (db.users.find(u => u.username === username)) {
        return sendJSON(res, 409, { message: 'Username already exists' });
      }
      const id = nextId(db.users);
      const hashed = hashPassword(password);
      const newUser = { id, username, password: hashed, role: role || 'player', created_at: Date.now() };
      db.users.push(newUser);
      await saveDB(db);
      return sendJSON(res, 201, { id: newUser.id, username: newUser.username, role: newUser.role });
    }
    if (req.method === 'POST' && pathname === '/api/login') {
      const body = await parseJSON(req);
      const { username, password } = body;
      const user = db.users.find(u => u.username === username);
      if (!user || !comparePassword(password, user.password)) {
        return sendJSON(res, 401, { message: 'Invalid credentials' });
      }
      const payload = { id: user.id, username: user.username, role: user.role };
      const token = signToken(payload);
      // Return id so the client knows which user is logged in
      return sendJSON(res, 200, { id: user.id, token, username: user.username, role: user.role });
    }
    if (req.method === 'GET' && pathname === '/api/me') {
      if (!currentUser) return sendJSON(res, 401, { message: 'Unauthenticated' });
      return sendJSON(res, 200, currentUser);
    }
    // Keep the published encounter and world map separate. The client uses the
    // world map as an optional in-table view, never as the active battle map.
    if (req.method === 'GET' && pathname === '/api/player-view') {
      if (!currentUser) return sendJSON(res, 401, { message: 'Unauthenticated' });
      const campaign = db.campaigns[0];
      if (!campaign) return sendJSON(res, 404, { message: 'No campaign is available' });
      const worldMap = db.maps.find(m => m.campaign_id === campaign.id && m.type === 'world');
      const activeMap = db.maps.find(m => m.id === campaign.active_map_id && m.campaign_id === campaign.id);
      return sendJSON(res, 200, { campaignId: campaign.id, activeMap: activeMap || null, worldMap: worldMap || null });
    }
    if (pathname === '/api/roll-logs' && req.method === 'GET') {
      if (!currentUser) return sendJSON(res, 401, { message: 'Unauthenticated' });
      return sendJSON(res, 200, db.roll_logs.slice(-300).reverse());
    }
    if (pathname === '/api/roll-logs' && req.method === 'POST') {
      if (!currentUser) return sendJSON(res, 401, { message: 'Unauthenticated' });
      const body = await parseJSON(req); const record = { id: nextId(db.roll_logs), user_id: currentUser.id, username: currentUser.username, label: String(body.label || 'Roll').slice(0, 100), rolls: Array.isArray(body.rolls) ? body.rolls.map(Number).slice(0, 20) : [], modifier: Number(body.modifier) || 0, total: Number(body.total) || 0, sides: Number(body.sides) || 20, created_at: Date.now() };
      db.roll_logs.push(record); if (db.roll_logs.length > 2000) db.roll_logs = db.roll_logs.slice(-2000); await saveDB(db);
      return sendJSON(res, 201, record);
    }
    if (pathname === '/api/users/players' && req.method === 'GET') {
      if (!currentUser || (currentUser.role !== 'dm' && currentUser.role !== 'co_dm')) return sendJSON(res, 403, { message: 'Forbidden' });
      return sendJSON(res, 200, db.users.filter(u => u.role === 'player').map(({ id, username }) => ({ id, username })));
    }
    const profileMatch = pathname.match(/^\/api\/token-profiles\/(\d+)$/);
    if (profileMatch && (req.method === 'GET' || req.method === 'PUT')) {
      if (!currentUser) return sendJSON(res, 401, { message: 'Unauthenticated' });
      const userId = Number(profileMatch[1]); const isDM = currentUser.role === 'dm' || currentUser.role === 'co_dm';
      if (currentUser.id !== userId && !isDM) return sendJSON(res, 403, { message: 'Forbidden' });
      let profile = db.token_profiles.find(p => p.user_id === userId);
      if (req.method === 'GET') return sendJSON(res, 200, profile || { user_id: userId, name: db.users.find(u => u.id === userId)?.username || 'Player', image: null, vision_range: 30, companions: [] });
      const body = await parseJSON(req); let asset = { filename: profile?.image || null, image_url: profile?.image_url || null, storage_provider: profile?.storage_provider || 'local', storage_key: profile?.storage_key || null };
      if (body.imageData) { const match = String(body.imageData).match(/^data:(image\/\w+);base64,(.+)$/); if (match) { const filename = `token_profile_${userId}_${Date.now()}.${match[1].split('/')[1]}`; asset = await storeAsset('tokens', filename, Buffer.from(match[2], 'base64'), match[1]); } }
      const companions = Array.isArray(body.companions) ? body.companions.slice(0, 8).map((item, index) => ({ id: String(item.id || `companion-${Date.now()}-${index}`).slice(0, 80), name: String(item.name || 'Companion').slice(0, 80), category: String(item.category || 'Beast').slice(0, 40), vision_range: Math.max(0, Number(item.vision_range ?? 30)) })) : (profile?.companions || []);
      const next = { user_id: userId, name: String(body.name || profile?.name || 'Player').slice(0, 80), image: asset.filename, image_url: asset.image_url, storage_provider: asset.storage_provider, storage_key: asset.storage_key, vision_range: Math.max(0, Number(body.vision_range ?? profile?.vision_range ?? 30)), companions, updated_at: Date.now() };
      if (profile) Object.assign(profile, next); else { profile = next; db.token_profiles.push(profile); }
      db.maps.filter(map => map.type !== 'world').forEach(map => ensureProfileTokensForMap(db, map, profile));
      await saveDB(db); return sendJSON(res, 200, profile);
    }
    if (pathname === '/api/monster-presets' && req.method === 'GET') {
      if (!currentUser) return sendJSON(res, 401, { message: 'Unauthenticated' });
      return sendJSON(res, 200, [
        {name:'Skeleton',category:'Undead',hp:13,ac:13,attack_name:'Shortsword',attack_bonus:4,damage:'1d6+2',speed:30},{name:'Zombie',category:'Undead',hp:22,ac:8,attack_name:'Slam',attack_bonus:3,damage:'1d6+1',speed:20},{name:'Ghoul',category:'Undead',hp:22,ac:12,attack_name:'Claw',attack_bonus:4,damage:'2d4+2',speed:30},{name:'Wight',category:'Undead',hp:45,ac:14,attack_name:'Longsword',attack_bonus:4,damage:'1d8+2',speed:30},{name:'Specter',category:'Undead',hp:22,ac:12,attack_name:'Life Drain',attack_bonus:4,damage:'3d6',speed:50},
        {name:'Wolf',category:'Beast',hp:11,ac:13,attack_name:'Bite',attack_bonus:4,damage:'2d4+2',speed:40},{name:'Brown Bear',category:'Beast',hp:34,ac:11,attack_name:'Claws',attack_bonus:5,damage:'2d6+3',speed:40},{name:'Giant Spider',category:'Beast',hp:26,ac:14,attack_name:'Bite',attack_bonus:5,damage:'1d8+3',speed:30},{name:'Dire Wolf',category:'Beast',hp:37,ac:14,attack_name:'Bite',attack_bonus:5,damage:'2d6+3',speed:50},{name:'Giant Eagle',category:'Beast',hp:26,ac:13,attack_name:'Talons',attack_bonus:5,damage:'2d6+3',speed:80},
        {name:'Goblin',category:'Humanoid',hp:7,ac:15,attack_name:'Scimitar',attack_bonus:4,damage:'1d6+2',speed:30},{name:'Orc',category:'Humanoid',hp:15,ac:13,attack_name:'Greataxe',attack_bonus:5,damage:'1d12+3',speed:30},{name:'Bandit',category:'Humanoid',hp:11,ac:12,attack_name:'Scimitar',attack_bonus:3,damage:'1d6+1',speed:30},{name:'Guard',category:'Humanoid',hp:11,ac:16,attack_name:'Spear',attack_bonus:3,damage:'1d6+1',speed:30},{name:'Berserker',category:'Humanoid',hp:67,ac:13,attack_name:'Greataxe',attack_bonus:5,damage:'1d12+3',speed:30},
        {name:'Ogre',category:'Giant',hp:59,ac:11,attack_name:'Greatclub',attack_bonus:6,damage:'2d8+4',speed:40},{name:'Troll',category:'Giant',hp:84,ac:15,attack_name:'Claw',attack_bonus:7,damage:'2d6+4',speed:30},{name:'Gelatinous Cube',category:'Ooze',hp:84,ac:6,attack_name:'Pseudopod',attack_bonus:4,damage:'3d6',speed:15},{name:'Fire Elemental',category:'Elemental',hp:102,ac:13,attack_name:'Touch',attack_bonus:6,damage:'2d6+3',speed:50},{name:'Young Red Dragon',category:'Dragon',hp:178,ac:18,attack_name:'Bite',attack_bonus:10,damage:'2d10+6',speed:80},
        {name:'Imp',category:'Fiend',hp:10,ac:13,attack_name:'Sting',attack_bonus:5,damage:'1d4+3',speed:40},{name:'Spined Devil',category:'Fiend',hp:22,ac:13,attack_name:'Fork',attack_bonus:2,damage:'1d6',speed:40},{name:'Animated Armor',category:'Construct',hp:33,ac:18,attack_name:'Slam',attack_bonus:4,damage:'1d6+2',speed:25},{name:'Stone Golem',category:'Construct',hp:178,ac:17,attack_name:'Slam',attack_bonus:10,damage:'3d8+6',speed:30},
        {name:'Dryad',category:'Fey',hp:22,ac:11,attack_name:'Club',attack_bonus:2,damage:'1d4',speed:30},{name:'Satyr',category:'Fey',hp:31,ac:14,attack_name:'Ram',attack_bonus:3,damage:'2d4+1',speed:40},{name:'Pegasus',category:'Celestial',hp:59,ac:12,attack_name:'Hooves',attack_bonus:6,damage:'2d6+4',speed:90},{name:'Deva',category:'Celestial',hp:136,ac:17,attack_name:'Mace',attack_bonus:8,damage:'1d6+4',speed:90},
        {name:'Gibbering Mouther',category:'Aberration',hp:67,ac:9,attack_name:'Bites',attack_bonus:2,damage:'5d6',speed:10},{name:'Chuul',category:'Aberration',hp:93,ac:16,attack_name:'Pincer',attack_bonus:6,damage:'2d6+4',speed:30},{name:'Owlbear',category:'Monstrosity',hp:59,ac:13,attack_name:'Claws',attack_bonus:7,damage:'2d8+5',speed:40},{name:'Basilisk',category:'Monstrosity',hp:52,ac:15,attack_name:'Bite',attack_bonus:5,damage:'2d6+3',speed:20},
        {name:'Shambling Mound',category:'Plant',hp:136,ac:15,attack_name:'Slam',attack_bonus:7,damage:'2d8+4',speed:20},{name:'Treant',category:'Plant',hp:138,ac:16,attack_name:'Slam',attack_bonus:10,damage:'3d6+6',speed:30},{name:'Black Pudding',category:'Ooze',hp:85,ac:7,attack_name:'Pseudopod',attack_bonus:5,damage:'1d6+3',speed:20},{name:'Hill Giant',category:'Giant',hp:105,ac:13,attack_name:'Greatclub',attack_bonus:8,damage:'3d8+5',speed:40}
      ]);
    }
    // Persistent character sheet data. Players can manage their own sheet;
    // DMs and co-DMs may inspect or update any sheet.
    const characterMatch = pathname.match(/^\/api\/characters\/(\d+)$/);
    if (characterMatch && (req.method === 'GET' || req.method === 'PUT')) {
      if (!currentUser) return sendJSON(res, 401, { message: 'Unauthenticated' });
      const userId = parseInt(characterMatch[1]);
      const canEdit = currentUser.id === userId || currentUser.role === 'dm' || currentUser.role === 'co_dm';
      if (!canEdit) return sendJSON(res, 403, { message: 'Forbidden' });
      let character = db.characters.find(c => c.user_id === userId);
      if (req.method === 'GET') {
        return sendJSON(res, 200, character || { user_id: userId, name: '', class_level: '', hp_current: 0, hp_max: 0, ac: 10, speed: 30, abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, skills: {}, inventory: [], weapons: [], coins: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 }, known_spells: [], spell_attack_bonus: 0, spell_save_dc: 0, spell_slots: {}, notes: '' });
      }
      const body = await parseJSON(req);
      const safeCharacter = {
        user_id: userId,
        name: String(body.name || ''),
        class_level: String(body.class_level || ''),
        hp_current: Number(body.hp_current) || 0,
        hp_max: Number(body.hp_max) || 0,
        ac: Number(body.ac) || 10,
        speed: Number(body.speed) || 30,
        abilities: body.abilities && typeof body.abilities === 'object' ? body.abilities : {},
        skills: body.skills && typeof body.skills === 'object' ? body.skills : {},
        inventory: Array.isArray(body.inventory) ? body.inventory.map(String).slice(0, 200) : [],
        weapons: Array.isArray(body.weapons) ? body.weapons.slice(0, 20) : [],
        coins: body.coins && typeof body.coins === 'object' ? body.coins : { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 },
        known_spells: Array.isArray(body.known_spells) ? body.known_spells.map(String).slice(0, 500) : [],
        spell_attack_bonus: Number(body.spell_attack_bonus) || 0,
        spell_save_dc: Number(body.spell_save_dc) || 0,
        spell_slots: body.spell_slots && typeof body.spell_slots === 'object' ? body.spell_slots : {},
        notes: String(body.notes || '').slice(0, 50000),
        updated_at: Date.now(),
      };
      if (character) Object.assign(character, safeCharacter);
      else { character = safeCharacter; db.characters.push(character); }
      await saveDB(db);
      return sendJSON(res, 200, character);
    }
    const characterImportMatch = pathname.match(/^\/api\/characters\/(\d+)\/import-pdf$/);
    if (characterImportMatch && req.method === 'POST') {
      if (!currentUser) return sendJSON(res, 401, { message: 'Unauthenticated' });
      const userId = parseInt(characterImportMatch[1]);
      if (currentUser.id !== userId && currentUser.role !== 'dm' && currentUser.role !== 'co_dm') return sendJSON(res, 403, { message: 'Forbidden' });
      const body = await parseJSON(req);
      const match = String(body.pdfData || '').match(/^data:application\/pdf;base64,(.+)$/);
      if (!match) return sendJSON(res, 400, { message: 'A fillable PDF is required' });
      const pdf = await PDFDocument.load(Buffer.from(match[1], 'base64'));
      const form = pdf.getForm();
      const values = {};
      for (const field of form.getFields()) {
        if (typeof field.getText === 'function') values[field.getName()] = field.getText() || '';
      }
      const numberValue = (name, fallback = 0) => {
        const parsed = parseInt(String(values[name] || '').replace(/[^\d-]/g, ''), 10);
        return Number.isFinite(parsed) ? parsed : fallback;
      };
      const skillFields = { acrobatics: 'Acrobatics', animal_handling: 'Animal', arcana: 'Arcana', athletics: 'Athletics', deception: 'Deception ', history: 'History ', insight: 'Insight', intimidation: 'Intimidation', investigation: 'Investigation ', medicine: 'Medicine', nature: 'Nature', perception: 'Perception ', performance: 'Performance', persuasion: 'Persuasion', religion: 'Religion', sleight_of_hand: 'SleightofHand', stealth: 'Stealth ', survival: 'Survival' };
      const skills = Object.fromEntries(Object.entries(skillFields).map(([key, field]) => [key, numberValue(field)]));
      const weapons = [
        { name: values['Wpn Name'], attack: values['Wpn1 AtkBonus'], damage: values['Wpn1 Damage'] },
        { name: values['Wpn Name 2'], attack: values['Wpn2 AtkBonus '], damage: values['Wpn2 Damage '] },
        { name: values['Wpn Name 3'], attack: values['Wpn3 AtkBonus  '], damage: values['Wpn3 Damage '] },
      ].filter(weapon => weapon.name || weapon.attack || weapon.damage);
      const imported = {
        user_id: userId,
        name: values.CharacterName || '', class_level: values.ClassLevel || '',
        hp_current: numberValue('HPCurrent'), hp_max: numberValue('HPMax'), ac: numberValue('AC', 10), speed: numberValue('Speed', 30),
        abilities: { str: numberValue('STR', 10), dex: numberValue('DEX', 10), con: numberValue('CON', 10), int: numberValue('INT', 10), wis: numberValue('WIS', 10), cha: numberValue('CHA', 10) },
        skills,
        inventory: String(values.Equipment || '').split(/\r?\n/).map(item => item.trim()).filter(Boolean),
        weapons,
        coins: { cp: numberValue('CP'), sp: numberValue('SP'), ep: numberValue('EP'), gp: numberValue('GP'), pp: numberValue('PP') },
        known_spells: [], spell_attack_bonus: numberValue('SpellAtkBonus 2'), spell_save_dc: numberValue('SpellSaveDC  2'), spell_slots: {}, notes: '', updated_at: Date.now(),
      };
      const existing = db.characters.find(c => c.user_id === userId);
      if (existing) Object.assign(existing, imported, { notes: existing.notes || '', known_spells: existing.known_spells || [] }); else db.characters.push(imported);
      await saveDB(db);
      return sendJSON(res, 200, existing || imported);
    }
    // Campaigns
    if (pathname === '/api/campaigns' && req.method === 'GET') {
      // For simplicity return all campaigns
      return sendJSON(res, 200, db.campaigns);
    }
    if (pathname === '/api/campaigns' && req.method === 'POST') {
      if (!currentUser || (currentUser.role !== 'dm' && currentUser.role !== 'co_dm')) {
        return sendJSON(res, 403, { message: 'Forbidden' });
      }
      const body = await parseJSON(req);
      const { name, description } = body;
      if (!name) return sendJSON(res, 400, { message: 'Name is required' });
      const id = nextId(db.campaigns);
      const now = Date.now();
      const campaign = { id, name, description: description || '', owner_id: currentUser.id, created_at: now, updated_at: now };
      db.campaigns.push(campaign);
      await saveDB(db);
      return sendJSON(res, 201, campaign);
    }
    // GET /api/campaigns/:id
    const campaignMatch = pathname.match(/^\/api\/campaigns\/(\d+)$/);
    if (campaignMatch) {
      const campId = parseInt(campaignMatch[1]);
      const campaign = db.campaigns.find(c => c.id === campId);
      if (!campaign) return sendJSON(res, 404, { message: 'Campaign not found' });
      if (req.method === 'GET') {
        // include maps
        const maps = db.maps.filter(m => m.campaign_id === campId);
        return sendJSON(res, 200, { ...campaign, maps });
      }
      if (req.method === 'PUT') {
        if (!currentUser || currentUser.id !== campaign.owner_id) {
          return sendJSON(res, 403, { message: 'Forbidden' });
        }
        const body = await parseJSON(req);
        if (body.name) campaign.name = body.name;
        if (body.description !== undefined) campaign.description = body.description;
        campaign.updated_at = Date.now();
        await saveDB(db);
        return sendJSON(res, 200, campaign);
      }
      if (req.method === 'DELETE') {
        if (!currentUser || currentUser.id !== campaign.owner_id) {
          return sendJSON(res, 403, { message: 'Forbidden' });
        }
        // remove campaign and associated data
        db.campaigns = db.campaigns.filter(c => c.id !== campId);
        db.maps = db.maps.filter(m => m.campaign_id !== campId);
        db.tokens = db.tokens.filter(t => {
          const map = db.maps.find(m => m.id === t.map_id);
          return map && map.campaign_id !== campId;
        });
        db.fog = db.fog.filter(f => {
          const map = db.maps.find(m => m.id === f.map_id);
          return map && map.campaign_id !== campId;
        });
        await saveDB(db);
        return sendJSON(res, 200, { message: 'Deleted' });
      }
    }
    // List maps for campaign: GET /api/campaigns/:id/maps
    const mapsListMatch = pathname.match(/^\/api\/campaigns\/(\d+)\/maps$/);
    if (mapsListMatch && req.method === 'GET') {
      const campId = parseInt(mapsListMatch[1]);
      const maps = db.maps.filter(m => m.campaign_id === campId);
      return sendJSON(res, 200, maps);
    }
    const activeMapMatch = pathname.match(/^\/api\/campaigns\/(\d+)\/active-map$/);
    if (activeMapMatch && req.method === 'PUT') {
      if (!currentUser || (currentUser.role !== 'dm' && currentUser.role !== 'co_dm')) return sendJSON(res, 403, { message: 'Forbidden' });
      const campaign = db.campaigns.find(c => c.id === parseInt(activeMapMatch[1]));
      if (!campaign || campaign.owner_id !== currentUser.id) return sendJSON(res, 403, { message: 'Forbidden' });
      const body = await parseJSON(req); const mapId = body.mapId === null ? null : Number(body.mapId);
      if (mapId !== null && !db.maps.some(m => m.id === mapId && m.campaign_id === campaign.id)) return sendJSON(res, 400, { message: 'Map is not in this campaign' });
      if (mapId !== null) { const map=db.maps.find(m=>m.id===mapId); db.token_profiles.forEach(profile=>ensureProfileTokensForMap(db,map,profile)); }
      campaign.active_map_id = mapId; campaign.updated_at = Date.now(); await saveDB(db);
      return sendJSON(res, 200, { active_map_id: campaign.active_map_id });
    }
    // Map upload: POST /api/maps/upload (base64 image)
    if (pathname === '/api/maps/upload' && req.method === 'POST') {
      if (!currentUser || (currentUser.role !== 'dm' && currentUser.role !== 'co_dm')) {
        return sendJSON(res, 403, { message: 'Forbidden' });
      }
      const body = await parseJSON(req);
      const { campaignId, name, type, gridSize, width, height, imageData } = body;
      const parsedGridSize = Number.parseInt(gridSize, 10);
      const parsedWidth = Number.parseInt(width, 10);
      const parsedHeight = Number.parseInt(height, 10);
      if (!campaignId || !name || !type || !imageData || !Number.isFinite(parsedGridSize) || parsedGridSize <= 0) {
        return sendJSON(res, 400, { message: 'campaignId, name, type, a positive gridSize and imageData are required' });
      }
      if (!Number.isFinite(parsedWidth) || parsedWidth <= 0 || !Number.isFinite(parsedHeight) || parsedHeight <= 0) {
        return sendJSON(res, 400, { message: 'Valid image width and height are required' });
      }
      const campaign = db.campaigns.find(c => c.id === parseInt(campaignId));
      if (!campaign) return sendJSON(res, 404, { message: 'Campaign not found' });
      if (campaign.owner_id !== currentUser.id) return sendJSON(res, 403, { message: 'Not campaign owner' });
      // Decode base64 image
      const matches = imageData.match(/^data:(image\/\w+);base64,(.+)$/);
      if (!matches) return sendJSON(res, 400, { message: 'Invalid imageData' });
      const mime = matches[1];
      const ext = mime.split('/')[1];
      const data = matches[2];
      const buffer = Buffer.from(data, 'base64');
      // Generate filename
      const filename = `map_${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`;
      const asset = await storeAsset(`campaign-${campaignId}/maps`, filename, buffer, mime);
      let displayAsset = null;
      if (['world', 'town'].includes(type) && Math.max(parsedWidth, parsedHeight) > 4096) displayAsset = await createMapDisplayAsset(campaignId, filename, buffer);
      const id = nextId(db.maps);
      const now = Date.now();
      const map = { id, campaign_id: parseInt(campaignId), name, filename: asset.filename, image_url: asset.image_url, storage_provider: asset.storage_provider, storage_key: asset.storage_key, display_url: displayAsset?.image_url || null, display_storage_key: displayAsset?.storage_key || null, type, width: parsedWidth, height: parsedHeight, grid_size: parsedGridSize, darkness: type === 'dungeon', initiative_state: null, created_at: now, updated_at: now };
      db.maps.push(map);
      await saveDB(db);
      return sendJSON(res, 201, map);
    }
    // Map metadata GET /api/maps/:id
    const mapMatch = pathname.match(/^\/api\/maps\/(\d+)$/);
    if (mapMatch && req.method === 'GET') {
      const mapId = parseInt(mapMatch[1]);
      const map = db.maps.find(m => m.id === mapId);
      if (!map) return sendJSON(res, 404, { message: 'Map not found' });
      return sendJSON(res, 200, map);
    }
    // Map image: GET /api/maps/:id/image
    const mapImageMatch = pathname.match(/^\/api\/maps\/(\d+)\/image$/);
    if (mapImageMatch && req.method === 'GET') {
      const mapId = parseInt(mapImageMatch[1]);
      const map = db.maps.find(m => m.id === mapId);
      if (!map) return sendJSON(res, 404, { message: 'Map not found' });
      if (map.image_url) { res.writeHead(302, { Location: map.image_url, 'Access-Control-Allow-Origin': '*' }); return res.end(); }
      const filePath = path.join(UPLOAD_DIR, map.filename);
      if (!fs.existsSync(filePath)) return sendJSON(res, 404, { message: 'Image missing' });
      const ext = path.extname(filePath).toLowerCase();
      const mime = ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': mime, 'Access-Control-Allow-Origin': '*' });
      return fs.createReadStream(filePath).pipe(res);
    }

    // Upload file: GET /api/uploads/:filename
    // Allows token images to be served via the API. The filename is URL decoded
    // to support names with spaces or other encoded characters. Files are
    // located in the UPLOAD_DIR directory. Only simple filenames are allowed
    // to avoid directory traversal attacks.
    const uploadFileMatch = pathname.match(/^\/api\/uploads\/(.+)$/);
    if (uploadFileMatch && req.method === 'GET') {
      const raw = uploadFileMatch[1];
      const filename = decodeURIComponent(raw);
      // Disallow directory traversal by removing any path separators
      if (filename.includes('..') || filename.includes('/') || filename.includes('\\')) {
        return sendJSON(res, 400, { message: 'Invalid filename' });
      }
      const filePath = path.join(UPLOAD_DIR, filename);
      if (!fs.existsSync(filePath)) return sendJSON(res, 404, { message: 'File not found' });
      const ext = path.extname(filePath).toLowerCase();
      const mime = ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': mime, 'Access-Control-Allow-Origin': '*' });
      return fs.createReadStream(filePath).pipe(res);
    }
    // Update map metadata PUT /api/maps/:id
    const mapUpdateMatch = pathname.match(/^\/api\/maps\/(\d+)$/);
    if (mapUpdateMatch && req.method === 'PUT') {
      const mapId = parseInt(mapUpdateMatch[1]);
      const map = db.maps.find(m => m.id === mapId);
      if (!map) return sendJSON(res, 404, { message: 'Map not found' });
      const campaign = db.campaigns.find(c => c.id === map.campaign_id);
      if (!currentUser || currentUser.id !== campaign.owner_id) return sendJSON(res, 403, { message: 'Forbidden' });
      const body = await parseJSON(req);
      if (body.name) map.name = body.name;
      if (body.gridSize !== undefined) {
        const nextGridSize = Number.parseInt(body.gridSize, 10);
        if (!Number.isFinite(nextGridSize) || nextGridSize < 5 || nextGridSize > 500) return sendJSON(res, 400, { message: 'Grid size must be between 5 and 500 pixels' });
        map.grid_size = nextGridSize;
      }
      if (['world', 'town', 'dungeon'].includes(body.type)) map.type = body.type;
      if (body.darkness !== undefined) map.darkness = Boolean(body.darkness);
      map.updated_at = Date.now();
      await saveDB(db);
      return sendJSON(res, 200, map);
    }
    // Delete map DELETE /api/maps/:id
    const mapDeleteMatch = pathname.match(/^\/api\/maps\/(\d+)$/);
    if (mapDeleteMatch && req.method === 'DELETE') {
      const mapId = parseInt(mapDeleteMatch[1]);
      const map = db.maps.find(m => m.id === mapId);
      if (!map) return sendJSON(res, 404, { message: 'Map not found' });
      const campaign = db.campaigns.find(c => c.id === map.campaign_id);
      if (!currentUser || currentUser.id !== campaign.owner_id) return sendJSON(res, 403, { message: 'Forbidden' });
      // remove file
      const filePath = path.join(UPLOAD_DIR, map.filename);
      try { fs.unlinkSync(filePath); } catch (e) {}
      if (map.storage_provider === 'r2' && map.storage_key && r2) try { await r2.send(new DeleteObjectCommand({ Bucket: R2_BUCKET, Key: map.storage_key })); } catch (e) { console.error('R2 delete failed', e); }
      db.maps = db.maps.filter(m => m.id !== mapId);
      db.tokens = db.tokens.filter(t => t.map_id !== mapId);
      db.fog = db.fog.filter(f => f.map_id !== mapId);
      await saveDB(db);
      return sendJSON(res, 200, { message: 'Deleted' });
    }
    // List tokens GET /api/maps/:id/tokens
    const tokensListMatch = pathname.match(/^\/api\/maps\/(\d+)\/tokens$/);
    if (tokensListMatch && req.method === 'GET') {
      const mapId = parseInt(tokensListMatch[1]);
      const map = db.maps.find(m => m.id === mapId);
      if (!map) return sendJSON(res, 404, { message: 'Map not found' });
      let tokens = db.tokens.filter(t => t.map_id === mapId);
      if (currentUser?.role === 'player') {
        const profile = db.token_profiles.find(p => p.user_id === currentUser.id);
        if (profile) { const created=ensureProfileTokensForMap(db,map,profile); tokens=db.tokens.filter(t=>t.map_id===mapId); if(created.length)await saveDB(db); }
      }
      if (currentUser && (currentUser.role === 'player' || currentUser.role === 'observer')) {
        tokens = tokens.filter(t => t.visible === 1 || t.owner_id === currentUser.id);
      }
      return sendJSON(res, 200, tokens.map(token => ({ ...token, owner_username: token.owner_id ? db.users.find(user => user.id === token.owner_id)?.username || null : null })));
    }
    // Create token POST /api/maps/:id/tokens
    if (tokensListMatch && req.method === 'POST') {
      const mapId = parseInt(tokensListMatch[1]);
      const map = db.maps.find(m => m.id === mapId);
      if (!map) return sendJSON(res, 404, { message: 'Map not found' });
      const campaign = db.campaigns.find(c => c.id === map.campaign_id);
      if (!currentUser) return sendJSON(res, 401, { message: 'Unauthenticated' });
      // Only owner can add tokens or player adding their own
      const body = await parseJSON(req);
      const { name, x, y, size, rotation, hp, ac, initiative, notes, conditions, imageData } = body;
      if (!name) return sendJSON(res, 400, { message: 'Name required' });
      let ownerId = null;
      if (currentUser.role === 'player') {
        ownerId = currentUser.id;
      }
      if (currentUser.role === 'dm' || currentUser.role === 'co_dm') {
        ownerId = body.ownerId || null;
      }
      let filename = null, imageUrl = null;
      if (imageData) {
        const matches = imageData.match(/^data:(image\/\w+);base64,(.+)$/);
        if (matches) {
          const mime = matches[1];
          const ext = mime.split('/')[1];
          const data = matches[2];
          const buffer = Buffer.from(data, 'base64');
          filename = `token_${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`;
          const asset = await storeAsset(`campaign-${map.campaign_id}/tokens`, filename, buffer, mime); filename=asset.filename; imageUrl=asset.image_url;
        }
      }
      const id = nextId(db.tokens);
      const token = {
        id,
        map_id: mapId,
        owner_id: ownerId,
        name,
        image: filename,
        image_url: imageUrl,
        x: x !== undefined ? x : 0,
        y: y !== undefined ? y : 0,
        size: size !== undefined ? size : map.grid_size,
        rotation: rotation !== undefined ? rotation : 0,
        hp: hp !== undefined ? hp : null,
        ac: ac !== undefined ? ac : null,
        initiative: initiative !== undefined ? initiative : null,
        notes: notes || '',
        conditions: conditions || '[]',
        visible: 1,
        vision_range: Math.max(0, Number(body.vision_range) || 30),
        statblock: body.statblock && typeof body.statblock === 'object' ? body.statblock : null,
        category: String(body.category || body.statblock?.category || 'Creature'),
      };
      db.tokens.push(token);
      await saveDB(db);
      return sendJSON(res, 201, token);
    }
    // Token update PUT /api/tokens/:id
    const tokenMatch = pathname.match(/^\/api\/tokens\/(\d+)$/);
    if (tokenMatch && req.method === 'PUT') {
      const tokenId = parseInt(tokenMatch[1]);
      const token = db.tokens.find(t => t.id === tokenId);
      if (!token) return sendJSON(res, 404, { message: 'Token not found' });
      const map = db.maps.find(m => m.id === token.map_id);
      const campaign = db.campaigns.find(c => c.id === map.campaign_id);
      const isOwner = currentUser && token.owner_id === currentUser.id;
      const isDM = currentUser && (currentUser.role === 'dm' || currentUser.role === 'co_dm') && campaign.owner_id === currentUser.id;
      if (!isOwner && !isDM) return sendJSON(res, 403, { message: 'Forbidden' });
      const body = await parseJSON(req);
      const fields = ['name', 'x', 'y', 'size', 'rotation', 'hp', 'ac', 'initiative', 'notes', 'conditions', 'visible', 'vision_range', 'statblock', 'category'];
      fields.forEach(key => {
        if (body[key] !== undefined) {
          if (key === 'visible') token[key] = body[key] ? 1 : 0;
          else token[key] = body[key];
        }
      });
      await saveDB(db);
      return sendJSON(res, 200, token);
    }
    const wallsMatch = pathname.match(/^\/api\/maps\/(\d+)\/walls$/);
    if (wallsMatch && req.method === 'GET') {
      if (!currentUser) return sendJSON(res, 401, { message: 'Unauthenticated' });
      return sendJSON(res, 200, db.walls.filter(w => w.map_id === Number(wallsMatch[1])));
    }
    const pointerMatch = pathname.match(/^\/api\/maps\/(\d+)\/pointer$/);
    if (pointerMatch && (req.method === 'GET' || req.method === 'PUT')) {
      if (!currentUser) return sendJSON(res, 401, { message: 'Unauthenticated' });
      const map=db.maps.find(m=>m.id===Number(pointerMatch[1])); if(!map)return sendJSON(res,404,{message:'Map not found'});
      if(req.method==='GET')return sendJSON(res,200,map.pointer_state||null);
      const body=await parseJSON(req); map.pointer_state={x:Number(body.x)||0,y:Number(body.y)||0,user_id:currentUser.id,username:currentUser.username,updated_at:Date.now()};await saveDB(db);return sendJSON(res,200,map.pointer_state);
    }
    if (wallsMatch && req.method === 'POST') {
      const mapId = Number(wallsMatch[1]); const map = db.maps.find(m => m.id === mapId); const campaign = map && db.campaigns.find(c => c.id === map.campaign_id);
      if (!currentUser || !campaign || campaign.owner_id !== currentUser.id || !['dm','co_dm'].includes(currentUser.role)) return sendJSON(res, 403, { message: 'Forbidden' });
      const body = await parseJSON(req); const wall = { id: nextId(db.walls), map_id: mapId, x1:Number(body.x1)||0, y1:Number(body.y1)||0, x2:Number(body.x2)||0, y2:Number(body.y2)||0, type:body.type === 'door' ? 'door' : 'wall', open:Boolean(body.open) }; db.walls.push(wall); await saveDB(db); return sendJSON(res, 201, wall);
    }
    const wallMatch = pathname.match(/^\/api\/walls\/(\d+)$/);
    if (wallMatch && (req.method === 'PUT' || req.method === 'DELETE')) {
      const wall = db.walls.find(w => w.id === Number(wallMatch[1])); const map = wall && db.maps.find(m => m.id === wall.map_id); const campaign = map && db.campaigns.find(c => c.id === map.campaign_id);
      if (!currentUser || !wall || !campaign || campaign.owner_id !== currentUser.id || !['dm','co_dm'].includes(currentUser.role)) return sendJSON(res, 403, { message: 'Forbidden' });
      if (req.method === 'DELETE') db.walls = db.walls.filter(w => w.id !== wall.id); else { const body = await parseJSON(req); if (body.open !== undefined) wall.open = Boolean(body.open); }
      await saveDB(db); return sendJSON(res, 200, req.method === 'DELETE' ? { message:'Deleted' } : wall);
    }
    // Delete token DELETE /api/tokens/:id
    if (tokenMatch && req.method === 'DELETE') {
      const tokenId = parseInt(tokenMatch[1]);
      const token = db.tokens.find(t => t.id === tokenId);
      if (!token) return sendJSON(res, 404, { message: 'Token not found' });
      const map = db.maps.find(m => m.id === token.map_id);
      const campaign = db.campaigns.find(c => c.id === map.campaign_id);
      const isOwner = currentUser && token.owner_id === currentUser.id;
      const isDM = currentUser && (currentUser.role === 'dm' || currentUser.role === 'co_dm') && campaign.owner_id === currentUser.id;
      if (!isOwner && !isDM) return sendJSON(res, 403, { message: 'Forbidden' });
      db.tokens = db.tokens.filter(t => t.id !== tokenId);
      await saveDB(db);
      return sendJSON(res, 200, { message: 'Deleted' });
    }
    // Fog GET /api/maps/:id/fog
    const fogListMatch = pathname.match(/^\/api\/maps\/(\d+)\/fog$/);
    if (fogListMatch && req.method === 'GET') {
      const mapId = parseInt(fogListMatch[1]);
      const shapes = db.fog.filter(f => f.map_id === mapId);
      return sendJSON(res, 200, shapes);
    }
    // Fog create POST /api/maps/:id/fog/create
    const fogCreateMatch = pathname.match(/^\/api\/maps\/(\d+)\/fog\/create$/);
    if (fogCreateMatch && req.method === 'POST') {
      const mapId = parseInt(fogCreateMatch[1]);
      const map = db.maps.find(m => m.id === mapId);
      if (!map) return sendJSON(res, 404, { message: 'Map not found' });
      const campaign = db.campaigns.find(c => c.id === map.campaign_id);
      if (!currentUser || (currentUser.role !== 'dm' && currentUser.role !== 'co_dm') || currentUser.id !== campaign.owner_id) {
        return sendJSON(res, 403, { message: 'Forbidden' });
      }
      const body = await parseJSON(req);
      const { shape } = body;
      if (!shape) return sendJSON(res, 400, { message: 'Shape required' });
      const id = nextId(db.fog);
      const record = { id, map_id: mapId, mode: 'create', shape: JSON.stringify(shape) };
      db.fog.push(record);
      await saveDB(db);
      return sendJSON(res, 201, record);
    }
    // Fog reveal POST /api/maps/:id/fog/reveal
    const fogRevealMatch = pathname.match(/^\/api\/maps\/(\d+)\/fog\/reveal$/);
    if (fogRevealMatch && req.method === 'POST') {
      const mapId = parseInt(fogRevealMatch[1]);
      const map = db.maps.find(m => m.id === mapId);
      if (!map) return sendJSON(res, 404, { message: 'Map not found' });
      const campaign = db.campaigns.find(c => c.id === map.campaign_id);
      if (!currentUser || (currentUser.role !== 'dm' && currentUser.role !== 'co_dm') || currentUser.id !== campaign.owner_id) {
        return sendJSON(res, 403, { message: 'Forbidden' });
      }
      const body = await parseJSON(req);
      const { shape } = body;
      if (!shape) return sendJSON(res, 400, { message: 'Shape required' });
      const id = nextId(db.fog);
      const record = { id, map_id: mapId, mode: 'reveal', shape: JSON.stringify(shape) };
      db.fog.push(record);
      await saveDB(db);
      return sendJSON(res, 201, record);
    }
    // Fog hide POST /api/maps/:id/fog/hide
    const fogHideMatch = pathname.match(/^\/api\/maps\/(\d+)\/fog\/hide$/);
    if (fogHideMatch && req.method === 'POST') {
      const mapId = parseInt(fogHideMatch[1]);
      const map = db.maps.find(m => m.id === mapId);
      if (!map) return sendJSON(res, 404, { message: 'Map not found' });
      const campaign = db.campaigns.find(c => c.id === map.campaign_id);
      if (!currentUser || (currentUser.role !== 'dm' && currentUser.role !== 'co_dm') || currentUser.id !== campaign.owner_id) {
        return sendJSON(res, 403, { message: 'Forbidden' });
      }
      const body = await parseJSON(req);
      const { id } = body;
      if (!id) return sendJSON(res, 400, { message: 'id required' });
      db.fog = db.fog.filter(f => f.id !== id);
      await saveDB(db);
      return sendJSON(res, 200, { message: 'Removed' });
    }
    // Initiative GET /api/maps/:id/initiative
    const initGetMatch = pathname.match(/^\/api\/maps\/(\d+)\/initiative$/);
    if (initGetMatch && req.method === 'GET') {
      const mapId = parseInt(initGetMatch[1]);
      const map = db.maps.find(m => m.id === mapId);
      if (!map) return sendJSON(res, 404, { message: 'Map not found' });
      const state = map.initiative_state ? JSON.parse(map.initiative_state) : { order: [], current: 0, round: 1 };
      return sendJSON(res, 200, state);
    }
    // Initiative update POST /api/maps/:id/initiative
    const initPostMatch = pathname.match(/^\/api\/maps\/(\d+)\/initiative$/);
    if (initPostMatch && req.method === 'POST') {
      const mapId = parseInt(initPostMatch[1]);
      const map = db.maps.find(m => m.id === mapId);
      if (!map) return sendJSON(res, 404, { message: 'Map not found' });
      const campaign = db.campaigns.find(c => c.id === map.campaign_id);
      if (!currentUser || (currentUser.role !== 'dm' && currentUser.role !== 'co_dm') || currentUser.id !== campaign.owner_id) {
        return sendJSON(res, 403, { message: 'Forbidden' });
      }
      const body = await parseJSON(req);
      const state = { order: body.order || [], current: body.current || 0, round: body.round || 1 };
      map.initiative_state = JSON.stringify(state);
      map.updated_at = Date.now();
      await saveDB(db);
      return sendJSON(res, 200, { message: 'Updated' });
    }
    // Default
    res.writeHead(404, { 'Access-Control-Allow-Origin': '*' });
    res.end('Not found');
  } catch (err) {
    console.error(err);
    return sendJSON(res, 500, { message: err.message || 'Server error' });
  }
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log('Server started on port', PORT);
  ensureLargeMapDisplayAssets().catch(err => console.error('Map display optimization failed', err));
});
