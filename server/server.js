const http = require('http');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const url = require('url');
const { PDFDocument, StandardFonts } = require('pdf-lib');
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const sharp = require('sharp');
const { applyFeats, configureMagic, castFeatSpell } = require('./feats');
const { publicCatalog, grantCatalogFeat, completeCatalogFeatChoice } = require('./feat-catalog');
const { storageRequest } = require('./storage-manager');
const { createPersistence } = require('./persistence');
const subclassChanges = require('./subclass-changes');
const { catalog: subclassCatalog } = require('./subclass-benefits');
const presence = new Map();
const livePointers = new Map();
const pointerSubscribers = new Map();
const authAttempts = new Map();
function authLimited(req) {
  const key = req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const entry = authAttempts.get(key) || { count: 0, until: now + 60_000 };
  if (now >= entry.until) { entry.count = 0; entry.until = now + 60_000; }
  entry.count += 1;
  authAttempts.set(key, entry);
  return entry.count > 20;
}
const SUBCLASS_OPTIONS={Barbarian:['Path of the Berserker','Path of the Wild Heart','Path of the World Tree','Path of the Zealot'],Bard:['College of Dance','College of Glamour','College of Lore','College of Valor'],Cleric:['Life Domain','Light Domain','Trickery Domain','War Domain'],Druid:['Circle of the Land','Circle of the Moon','Circle of the Sea','Circle of the Stars'],Fighter:['Battle Master','Champion','Eldritch Knight','Psi Warrior'],Monk:['Warrior of Mercy','Warrior of Shadow','Warrior of the Elements','Warrior of the Open Hand'],Paladin:['Oath of the Ancients','Oath of Devotion','Oath of Glory','Oath of Vengeance'],Ranger:['Beast Master','Fey Wanderer','Gloom Stalker','Hunter'],Rogue:['Arcane Trickster','Assassin','Soulknife','Thief'],Sorcerer:['Aberrant Sorcery','Clockwork Sorcery','Draconic Sorcery','Wild Magic Sorcery'],Warlock:['Archfey Patron','Celestial Patron','Fiend Patron','Great Old One Patron'],Wizard:['Abjurer','Diviner','Evoker','Illusionist']};
const tokenSubscribers = new Map();
function broadcastToken(mapId, payload) {
  const event = `data: ${JSON.stringify(payload)}\n\n`;
  for (const subscriber of tokenSubscribers.get(mapId) || []) {
    const token = payload.token;
    if (token && (subscriber.user.role === 'player' || subscriber.user.role === 'observer') && token.visible !== 1 && token.owner_id !== subscriber.user.id) continue;
    try { subscriber.res.write(event); } catch { tokenSubscribers.get(mapId)?.delete(subscriber); }
  }
}

// Paths for data storage
const DATA_FILE = process.env.VTT_DATA_FILE || path.join(__dirname, 'data', 'db.json');
const DATA_DIR = path.dirname(DATA_FILE);
const persistence = createPersistence({ dataFile: DATA_FILE });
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

async function loadMapImage(map) {
  if (map.storage_provider === 'r2' && map.storage_key && r2) {
    const object = await r2.send(new GetObjectCommand({ Bucket: R2_BUCKET, Key: map.storage_key }));
    return streamToBuffer(object.Body);
  }
  return fsp.readFile(path.join(UPLOAD_DIR, path.basename(map.filename)));
}

async function detectMapWalls(map) {
  const source = await loadMapImage(map);
  const metadata = await sharp(source).metadata();
  const sourceWidth = Number(metadata.width) || Number(map.width) || 1;
  const sourceHeight = Number(metadata.height) || Number(map.height) || 1;
  const ratio = Math.min(1, 1800 / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * ratio));
  const height = Math.max(1, Math.round(sourceHeight * ratio));
  const { data, info } = await sharp(source).resize(width, height, { fit: 'fill' }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const pixelCount = info.width * info.height;
  const dark = new Uint8Array(pixelCount);
  const voidMask = new Uint8Array(pixelCount);
  const queue = new Int32Array(pixelCount);
  // Treat only pure/near-pure black as exterior. The small fixed tolerance
  // survives image resizing and JPEG noise without turning dark map art into void.
  const cutoff = 10;
  for (let index = 0; index < pixelCount; index += 1) dark[index] = data[index] <= cutoff ? 1 : 0;
  // Remove hairline black cracks before the edge flood. Without this cleanup,
  // texture seams can connect the true background to dark artwork inside walls.
  const cleanupRadius = Math.max(1, Math.round(Math.max(5, (Number(map.grid_size) || 40) * ratio) * 0.04));
  const integralWidth = info.width + 1;
  const darkIntegral = new Uint32Array((info.width + 1) * (info.height + 1));
  for (let y = 0; y < info.height; y += 1) {
    let rowTotal = 0;
    for (let x = 0; x < info.width; x += 1) {
      rowTotal += dark[y * info.width + x];
      darkIntegral[(y + 1) * integralWidth + x + 1] = darkIntegral[y * integralWidth + x + 1] + rowTotal;
    }
  }
  const cleanedDark = new Uint8Array(pixelCount);
  for (let y = 0; y < info.height; y += 1) for (let x = 0; x < info.width; x += 1) {
    const left = Math.max(0, x - cleanupRadius), right = Math.min(info.width - 1, x + cleanupRadius);
    const top = Math.max(0, y - cleanupRadius), bottom = Math.min(info.height - 1, y + cleanupRadius);
    const area = (right - left + 1) * (bottom - top + 1);
    const sum = darkIntegral[(bottom + 1) * integralWidth + right + 1] - darkIntegral[top * integralWidth + right + 1] - darkIntegral[(bottom + 1) * integralWidth + left] + darkIntegral[top * integralWidth + left];
    cleanedDark[y * info.width + x] = sum / area >= 0.88 ? 1 : 0;
  }
  // Only darkness connected to the image edge is map void. Dark furniture,
  // rugs, shadows and floor art inside rooms must never become vision walls.
  let head = 0, tail = 0;
  const enqueue = index => { if (index >= 0 && index < pixelCount && cleanedDark[index] && !voidMask[index]) { voidMask[index] = 1; queue[tail++] = index; } };
  for (let x = 0; x < info.width; x += 1) { enqueue(x); enqueue((info.height - 1) * info.width + x); }
  for (let y = 0; y < info.height; y += 1) { enqueue(y * info.width); enqueue(y * info.width + info.width - 1); }
  while (head < tail) {
    const current = queue[head++], x = current % info.width, y = Math.floor(current / info.width);
    for (let offsetY = -1; offsetY <= 1; offsetY += 1) for (let offsetX = -1; offsetX <= 1; offsetX += 1) {
      if ((!offsetX && !offsetY) || x + offsetX < 0 || x + offsetX >= info.width || y + offsetY < 0 || y + offsetY >= info.height) continue;
      enqueue((y + offsetY) * info.width + x + offsetX);
    }
  }
  const grid = Math.max(5, (Number(map.grid_size) || 40) * ratio);
  // Reduce the flood-filled background to grid-aware cells, then trace only
  // interfaces between those exterior cells and map content. This follows the
  // outside edge of rooms/corridors and deliberately ignores interior art.
  const cellSize = Math.max(2, Math.round(grid * 0.06));
  const columns = Math.ceil(info.width / cellSize);
  const rows = Math.ceil(info.height / cellSize);
  const exterior = new Uint8Array(columns * rows);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const left = column * cellSize, top = row * cellSize;
      const right = Math.min(info.width, left + cellSize), bottom = Math.min(info.height, top + cellSize);
      let exteriorPixels = 0, pixels = 0;
      for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) {
        exteriorPixels += voidMask[y * info.width + x]; pixels += 1;
      }
      exterior[row * columns + column] = exteriorPixels / pixels >= 0.5 ? 1 : 0;
    }
  }
  const cellIsExterior = (column, row) => column < 0 || row < 0 || column >= columns || row >= rows || exterior[row * columns + column] === 1;
  // Retain genuine short returns while suppressing single-pixel texture teeth.
  const minimumLength = Math.max(cellSize, Math.round(grid * 0.08));
  const traced = [];
  // Horizontal runs where content has exterior immediately above or below.
  for (let edgeRow = 0; edgeRow <= rows; edgeRow += 1) {
    let start = -1;
    for (let column = 0; column <= columns; column += 1) {
      const boundary = column < columns && cellIsExterior(column, edgeRow - 1) !== cellIsExterior(column, edgeRow);
      if (boundary && start < 0) start = column;
      if (!boundary && start >= 0) {
        const from = start * cellSize, to = Math.min(info.width, column * cellSize);
        if (to - from >= minimumLength) traced.push({ orientation: 'h', start: from, end: to, coordinate: Math.min(info.height, edgeRow * cellSize) });
        start = -1;
      }
    }
  }
  // Vertical runs where content has exterior immediately left or right.
  for (let edgeColumn = 0; edgeColumn <= columns; edgeColumn += 1) {
    let start = -1;
    for (let row = 0; row <= rows; row += 1) {
      const boundary = row < rows && cellIsExterior(edgeColumn - 1, row) !== cellIsExterior(edgeColumn, row);
      if (boundary && start < 0) start = row;
      if (!boundary && start >= 0) {
        const from = start * cellSize, to = Math.min(info.height, row * cellSize);
        if (to - from >= minimumLength) traced.push({ orientation: 'v', start: from, end: to, coordinate: Math.min(info.width, edgeColumn * cellSize) });
        start = -1;
      }
    }
  }
  const inverse = 1 / ratio;
  return traced.sort((a, b) => (b.end - b.start) - (a.end - a.start)).slice(0, 600).map(line => line.orientation === 'h'
    ? { x1: Math.round(line.start * inverse), y1: Math.round(line.coordinate * inverse), x2: Math.round(line.end * inverse), y2: Math.round(line.coordinate * inverse), type: 'wall', source: 'auto' }
    : { x1: Math.round(line.coordinate * inverse), y1: Math.round(line.start * inverse), x2: Math.round(line.coordinate * inverse), y2: Math.round(line.end * inverse), type: 'wall', source: 'auto' });
}

async function ensureLargeMapDisplayAssets() {
  if (!USE_R2) return;
  const db = await loadDB();
  let changed = false;
  for (const map of db.maps || []) {
    if (!['world', 'town', 'city'].includes(map.type) || Math.max(Number(map.width) || 0, Number(map.height) || 0) <= 4096 || map.display_storage_key || map.storage_provider !== 'r2' || !map.storage_key) continue;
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
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 24 || ['change-me', 'secret-key-change'].includes(JWT_SECRET)) throw new Error('JWT_SECRET must be configured with at least 24 characters');
const DM_USERNAME = process.env.DM_USERNAME || 'Nick - DM';

function base64url(input) {
  return Buffer.from(input).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function signToken(payload) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const headerEnc = base64url(JSON.stringify(header));
  const payloadEnc = base64url(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + 8 * 60 * 60 }));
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
    if (signature.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
    const payload = JSON.parse(Buffer.from(payloadEnc, 'base64').toString());
    if (!Number.isFinite(payload.exp) || payload.exp <= Date.now() / 1000) return null;
    return payload;
  } catch (err) {
    return null;
  }
}

// Password hashing using pbkdf2
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

function comparePassword(password, stored) {
  if (typeof password !== 'string' || typeof stored !== 'string') return false;
  const parts = stored.split(':');
  const [salt, hash] = parts.length === 3 && parts[0] === 'scrypt' ? parts.slice(1) : parts;
  if (!salt || !/^[a-f0-9]{128}$/i.test(hash || '')) return false;
  const derived = parts.length === 3 ? crypto.scryptSync(password, salt, 64) : crypto.pbkdf2Sync(password, salt, 10000, 64, 'sha512');
  return crypto.timingSafeEqual(derived, Buffer.from(hash, 'hex'));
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
      spawn_points: [],
      token_profiles: [],
      roll_logs: [],
      notes: [],
      map_entries: [],
    });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const text = await fsp.readFile(DATA_FILE, 'utf8');
      return JSON.parse(text);
    } catch (err) {
      if (err.code === 'ENOENT' && String(process.env.ALLOW_EMPTY_DB_INIT).toLowerCase() === 'true') return emptyDB();
      if (attempt === 2) throw err;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  }
}

function saveDB(db) { return persistence.save(db); }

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
    'Access-Control-Allow-Origin': process.env.VTT_ALLOWED_ORIGIN || 'https://vtt.nicks-vtt.com',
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

function nextDuplicateName(tokens, sourceName) {
  const base = String(sourceName || 'Token').replace(/(?:\s+copy|\s+\d+)$/i, '').trim() || 'Token';
  const escaped = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const numberedCopy = new RegExp(`^${escaped}\\s+(\\d+)$`, 'i');
  const highest = tokens.reduce((max, token) => {
    const match = String(token.name || '').match(numberedCopy);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);
  return `${base} ${highest + 1}`;
}

function ensureProfileTokensForMap(db, map, profile) {
  const definitions = [{ slot: 'primary', name: profile.name, image: profile.image, image_url: profile.image_url, vision_range: profile.vision_range, category: 'Humanoid' }, ...(profile.companions || []).map(companion => ({ slot: `companion:${companion.id}`, name: companion.name, image: null, image_url: null, vision_range: companion.vision_range ?? 30, category: companion.category || 'Beast' }))];
  const created = [];
  definitions.forEach((definition, index) => {
    let token = db.tokens.find(item => item.map_id === map.id && item.owner_id === profile.user_id && (definition.slot === 'primary' ? (!item.profile_slot || item.profile_slot === 'primary') : item.profile_slot === definition.slot));
    if (!token) {
      const spawn = db.spawn_points.find(point => point.map_id === map.id);
      if (!spawn) return;
      token = { id: nextId(db.tokens), map_id: map.id, owner_id: profile.user_id, profile_slot: definition.slot, spawn_point_id: spawn.id, name: definition.name, image: definition.image, image_url: definition.image_url, category: definition.category, x: spawn.x, y: spawn.y, size: map.grid_size, rotation: 0, hp: null, ac: null, initiative: null, notes: definition.slot === 'primary' ? '' : 'Persistent companion or summon', conditions: [], visible: 1, vision_range: definition.vision_range, statblock: null };
      db.tokens.push(token); created.push(token);
    } else {
      Object.assign(token, { profile_slot: definition.slot, name: definition.name, image: definition.image, image_url: definition.image_url, category: definition.category, vision_range: definition.vision_range });
    }
  });
  const validSlots = new Set(definitions.map(item => item.slot));
  db.tokens = db.tokens.filter(token => token.map_id !== map.id || token.owner_id !== profile.user_id || !token.profile_slot?.startsWith('companion:') || validSlots.has(token.profile_slot));
  return created;
}

const handleRequest = async (req, res) => {
  const parsed = url.parse(req.url, true);
  const pathname = parsed.pathname || '';
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(200, {
      'Access-Control-Allow-Origin': process.env.VTT_ALLOWED_ORIGIN || 'https://vtt.nicks-vtt.com',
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
  if (!Array.isArray(db.spawn_points)) db.spawn_points = [];
  if (!Array.isArray(db.token_profiles)) db.token_profiles = [];
  if (!Array.isArray(db.notes)) db.notes = [];
  if (!Array.isArray(db.map_entries)) db.map_entries = [];
  let persistentDM = db.users.find(user => user.username.toLowerCase() === DM_USERNAME.toLowerCase());
  if (!persistentDM && process.env.DM_INITIAL_PASSWORD) {
    persistentDM = { id: nextId(db.users), username: DM_USERNAME, password: hashPassword(process.env.DM_INITIAL_PASSWORD), role: 'dm', created_at: Date.now() };
    db.users.push(persistentDM);
    await saveDB(db);
  }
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
  const headerToken = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  const streamToken = pathname.match(/^\/api\/maps\/\d+\/(?:pointer|tokens)\/stream$/) ? parsed.query.token : null;
  if (headerToken || streamToken) {
    const payload = verifyToken(headerToken || streamToken);
    const account = payload && db.users.find(user => user.id === payload.id);
    if (account) currentUser = { id: account.id, username: account.username, role: account.role };
  }
  if (currentUser) presence.set(currentUser.id,{id:currentUser.id,username:currentUser.username,role:currentUser.role,last_seen:Date.now()});
  // Routing
  try {
    if (pathname === '/api/storage/files') {
      const result = await storageRequest({req,query:parsed.query,db,currentUser,r2,bucket:R2_BUCKET,backupPrefix:persistence.status().prefix,publicUrl:R2_PUBLIC_URL,parseJSON});
      return sendJSON(res,result.code,result.body);
    }
    if (pathname === '/api/maps/import-r2' && req.method === 'POST') {
      if (!currentUser || currentUser.role !== 'dm') return sendJSON(res, 403, { message: 'Only the DM can import R2 maps' });
      if (!r2) return sendJSON(res, 503, { message: 'R2 asset storage is not configured' });
      const body = await parseJSON(req);
      const campaignId = Number.parseInt(body.campaignId, 10);
      const key = String(body.key || '').trim();
      const name = String(body.name || '').trim();
      const requestedType = String(body.type || '').toLowerCase();
      const type = requestedType === 'town' ? 'city' : requestedType;
      const gridSize = Number.parseInt(body.gridSize, 10);
      const campaign = db.campaigns.find(item => item.id === campaignId);
      if (!campaign || campaign.owner_id !== currentUser.id) return sendJSON(res, 404, { message: 'Campaign not found' });
      if (!key || !name || !['world', 'city', 'dungeon'].includes(type) || !Number.isFinite(gridSize) || gridSize < 5 || gridSize > 500) return sendJSON(res, 400, { message: 'Choose an image, name, map type and grid size between 5 and 500' });
      if (!/\.(png|jpe?g|webp)$/i.test(key) || key.startsWith('vtt-backups/') || key.startsWith('app-updates/')) return sendJSON(res, 400, { message: 'Only PNG, JPEG and WebP map objects can be imported' });
      const object = await r2.send(new GetObjectCommand({ Bucket: R2_BUCKET, Key: key }));
      if (Number(object.ContentLength) > 250 * 1024 * 1024) return sendJSON(res, 413, { message: 'R2 map is larger than the 250 MB import limit' });
      const source = await streamToBuffer(object.Body);
      const metadata = await sharp(source).metadata();
      const width = Number(metadata.width), height = Number(metadata.height);
      if (!width || !height) return sendJSON(res, 400, { message: 'R2 object is not a readable map image' });
      let displayAsset = null;
      if (['world', 'city'].includes(type) && Math.max(width, height) > 4096) displayAsset = await createMapDisplayAsset(campaignId, path.basename(key), source);
      const now = Date.now();
      const map = { id: nextId(db.maps), campaign_id: campaignId, name, filename: path.basename(key), image_url: `${R2_PUBLIC_URL}/${key.split('/').map(encodeURIComponent).join('/')}`, storage_provider: 'r2', storage_key: key, display_url: displayAsset?.image_url || null, display_storage_key: displayAsset?.storage_key || null, type, width, height, grid_size: gridSize, darkness: type === 'dungeon', initiative_state: null, created_at: now, updated_at: now };
      db.maps.push(map);
      await saveDB(db, 'r2-map-import');
      return sendJSON(res, 201, map);
    }
    // Authentication routes
    if (req.method === 'POST' && pathname === '/api/register') {
      if (authLimited(req)) return sendJSON(res, 429, { message: 'Too many attempts. Try again shortly.' });
      const body = await parseJSON(req);
      const { username, password } = body;
      if (!username || !password) {
        return sendJSON(res, 400, { message: 'Username and password required' });
      }
      if (db.users.find(u => u.username.toLowerCase() === String(username).toLowerCase())) {
        return sendJSON(res, 409, { message: 'Username already exists' });
      }
      const id = nextId(db.users);
      const hashed = hashPassword(password);
      const newUser = { id, username, password: hashed, role: 'player', created_at: Date.now() };
      db.users.push(newUser);
      await saveDB(db);
      return sendJSON(res, 201, { id: newUser.id, username: newUser.username, role: newUser.role });
    }
    if (req.method === 'POST' && pathname === '/api/login') {
      if (authLimited(req)) return sendJSON(res, 429, { message: 'Too many attempts. Try again shortly.' });
      const body = await parseJSON(req);
      const { username, password } = body;
      const user = db.users.find(u => u.username === username);
      if (!user || !comparePassword(password, user.password)) {
        return sendJSON(res, 401, { message: 'Invalid credentials' });
      }
      if (!user.password.startsWith('scrypt:')) { user.password = hashPassword(password); }
      user.last_login_at = Date.now();
      await saveDB(db);
      const payload = { id: user.id, username: user.username, role: user.role };
      const token = signToken(payload);
      // Return id so the client knows which user is logged in
      return sendJSON(res, 200, { id: user.id, token, username: user.username, role: user.role });
    }
    if (req.method === 'GET' && pathname === '/api/me') {
      if (!currentUser) return sendJSON(res, 401, { message: 'Unauthenticated' });
      return sendJSON(res, 200, currentUser);
    }
    if (pathname === '/api/personalisation' && (req.method === 'GET' || req.method === 'PUT')) {
      if (!currentUser) return sendJSON(res, 401, { message: 'Unauthenticated' });
      const account = db.users.find(item => item.id === currentUser.id);
      const pointerPalette = ['#00e5ff','#ff4f81','#7cff6b','#ffd54f','#b388ff','#ff8a3d','#52a7ff','#ff6ef1','#f5f5f5','#65ffd8'];
      const usedPointerColours = () => db.users.filter(item => item.id !== account.id && item.personalisation?.pointer_colour).map(item => item.personalisation.pointer_colour.toLowerCase());
      const defaults = { dice_colour: '#d5a94e', tray_colour: '#4c1d20', pointer_colour: pointerPalette.find(colour => !usedPointerColours().includes(colour)) || '#00e5ff' };
      if (req.method === 'GET') { if (!account.personalisation) { account.personalisation = defaults; await saveDB(db); } return sendJSON(res, 200, { ...defaults, ...account.personalisation, taken_pointer_colours: usedPointerColours() }); }
      const body = await parseJSON(req), validColour = value => /^#[0-9a-f]{6}$/i.test(String(value || ''));
      if (![body.dice_colour, body.tray_colour, body.pointer_colour].every(validColour)) return sendJSON(res, 400, { message: 'Choose valid colours.' });
      const pointerColour = String(body.pointer_colour).toLowerCase();
      if (db.users.some(item => item.id !== account.id && item.personalisation?.pointer_colour?.toLowerCase() === pointerColour)) return sendJSON(res, 409, { message: 'That pointer colour is already used by another account.' });
      account.personalisation = { dice_colour: String(body.dice_colour).toLowerCase(), tray_colour: String(body.tray_colour).toLowerCase(), pointer_colour: pointerColour };
      await saveDB(db); return sendJSON(res, 200, account.personalisation);
    }
    if (req.method === 'GET' && pathname === '/api/presence') {
      if (!currentUser || !['dm','co_dm'].includes(currentUser.role)) return sendJSON(res,403,{message:'Forbidden'});
      const cutoff=Date.now()-60000;return sendJSON(res,200,Array.from(presence.values()).filter(item=>item.last_seen>=cutoff).sort((a,b)=>a.username.localeCompare(b.username)));
    }
    if (req.method === 'GET' && pathname === '/api/admin/users') {
      if (!currentUser || currentUser.role !== 'dm') return sendJSON(res, 403, { message: 'Only the DM can manage users' });
      const cutoff = Date.now() - 60000;
      const users = db.users.map(user => ({
        id: user.id, username: user.username, role: user.role,
        created_at: user.created_at || null, last_login_at: user.last_login_at || null,
        online: (presence.get(user.id)?.last_seen || 0) >= cutoff,
        data: {
          characters: db.characters.filter(item => item.user_id === user.id).length,
          token_profiles: db.token_profiles.filter(item => item.user_id === user.id).length,
          tokens: db.tokens.filter(item => item.owner_id === user.id).length,
          roll_logs: db.roll_logs.filter(item => item.user_id === user.id).length,
          campaigns: db.campaigns.filter(item => item.owner_id === user.id).length,
        },
      })).sort((a, b) => (b.last_login_at || b.created_at || 0) - (a.last_login_at || a.created_at || 0));
      return sendJSON(res, 200, users);
    }
    const adminUserMatch = pathname.match(/^\/api\/admin\/users\/(\d+)$/);
    if (req.method === 'DELETE' && adminUserMatch) {
      if (!currentUser || currentUser.role !== 'dm') return sendJSON(res, 403, { message: 'Only the DM can delete users' });
      const userId = Number(adminUserMatch[1]);
      if (userId === currentUser.id) return sendJSON(res, 400, { message: 'You cannot delete the account you are currently using' });
      const user = db.users.find(item => item.id === userId);
      if (!user) return sendJSON(res, 404, { message: 'User not found' });
      if (user.username === DM_USERNAME) return sendJSON(res, 400, { message: 'The primary DM account cannot be deleted' });
      if (db.campaigns.some(item => item.owner_id === userId)) return sendJSON(res, 409, { message: 'This user owns a campaign. Delete or transfer that campaign first.' });
      const profile = db.token_profiles.find(item => item.user_id === userId);
      if (profile?.storage_provider === 'r2' && profile.storage_key && r2) {
        try { await r2.send(new DeleteObjectCommand({ Bucket: R2_BUCKET, Key: profile.storage_key })); } catch (err) { console.error('Could not delete user token profile from R2', err); }
      } else if (profile?.image) {
        try { await fsp.unlink(path.join(UPLOAD_DIR, path.basename(profile.image))); } catch (err) { if (err.code !== 'ENOENT') console.error('Could not delete local user token profile', err); }
      }
      const ownedTokenIds = new Set(db.tokens.filter(item => item.owner_id === userId).map(item => item.id));
      db.users = db.users.filter(item => item.id !== userId);
      db.characters = db.characters.filter(item => item.user_id !== userId);
      db.token_profiles = db.token_profiles.filter(item => item.user_id !== userId);
      db.tokens = db.tokens.filter(item => item.owner_id !== userId);
      db.roll_logs = db.roll_logs.filter(item => item.user_id !== userId);
      db.notes = db.notes.filter(item => item.user_id !== userId);
      db.fog = db.fog.filter(item => !ownedTokenIds.has(item.token_id));
      db.maps.forEach(map => {
        if (map.pointer_state?.user_id === userId) map.pointer_state = null;
        if (!map.initiative_state) return;
        try {
          const state = JSON.parse(map.initiative_state);
          state.order = (state.order || []).filter(id => !ownedTokenIds.has(Number(id)));
          for (const tokenId of ownedTokenIds) delete state.scores?.[tokenId];
          state.current = Math.min(Number(state.current) || 0, Math.max(0, state.order.length - 1));
          map.initiative_state = JSON.stringify(state);
        } catch (err) { console.error('Could not clean deleted user from initiative state', err); }
      });
      presence.delete(userId);
      await saveDB(db);
      return sendJSON(res, 200, { message: `${user.username} and all of their VTT data were deleted.` });
    }
    if (req.method === 'POST' && pathname === '/api/admin/wipe-data') {
      if (!currentUser || currentUser.role!=='dm') return sendJSON(res,403,{message:'Only the DM can wipe VTT data'});
      const body=await parseJSON(req);if(body.confirmation!=='WIPE ALL VTT DATA')return sendJSON(res,400,{message:'Exact confirmation phrase required'});
      db.campaigns=[];db.maps=[];db.tokens=[];db.fog=[];db.characters=[];db.walls=[];db.spawn_points=[];db.token_profiles=[];db.roll_logs=[];db.notes=[];db.map_entries=[];await saveDB(db);
      return sendJSON(res,200,{message:'All campaign and character data was wiped. User accounts were retained.'});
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
        {name:'Skeleton',category:'Undead',hp:13,ac:13,attack_name:'Shortsword',attack_bonus:4,initiative_bonus:2,damage:'1d6+2',speed:30},{name:'Zombie',category:'Undead',hp:22,ac:8,attack_name:'Slam',attack_bonus:3,initiative_bonus:-2,damage:'1d6+1',speed:20},{name:'Ghoul',category:'Undead',hp:22,ac:12,attack_name:'Claw',attack_bonus:4,initiative_bonus:2,damage:'2d4+2',speed:30},{name:'Wight',category:'Undead',hp:45,ac:14,attack_name:'Longsword',attack_bonus:4,initiative_bonus:2,damage:'1d8+2',speed:30},{name:'Specter',category:'Undead',hp:22,ac:12,attack_name:'Life Drain',attack_bonus:4,initiative_bonus:2,damage:'3d6',speed:50},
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
    if (pathname === '/api/feats' && req.method === 'GET') {
      if (!currentUser) return sendJSON(res, 401, { message:'Unauthenticated' });
      return sendJSON(res, 200, publicCatalog());
    }
    const levelGrantMatch = pathname.match(/^\/api\/characters\/(\d+)\/grant-level$/);
    if (levelGrantMatch && req.method === 'POST') {
      if (!currentUser || (currentUser.role !== 'dm' && currentUser.role !== 'co_dm')) return sendJSON(res, 403, { message: 'Only the DM can grant level-ups' });
      const userId = parseInt(levelGrantMatch[1]);
      let character = db.characters.find(c => c.user_id === userId);
      if (!character) { character = { user_id:userId, name:'', class_level:'', character_class:'', level:0, level_grants:0, hp_current:0, hp_max:0, ac:10, speed:30, abilities:{str:10,dex:10,con:10,int:10,wis:10,cha:10}, skills:{}, inventory:[], weapons:[], coins:{cp:0,sp:0,ep:0,gp:0,pp:0}, known_spells:[], spell_attack_bonus:0, spell_save_dc:0, spell_slots:{}, notes:'' }; db.characters.push(character); }
      character.level_grants = Math.min(20, Math.max(0, Number(character.level_grants)||0) + 1);
      character.updated_at = Date.now(); await saveDB(db);
      return sendJSON(res, 200, character);
    }
    const featGrantMatch = pathname.match(/^\/api\/characters\/(\d+)\/grant-feat$/);
    if (featGrantMatch && req.method === 'POST') {
      if (!currentUser || (currentUser.role !== 'dm' && currentUser.role !== 'co_dm')) return sendJSON(res, 403, { message: 'Only the DM can grant feats' });
      const userId = parseInt(featGrantMatch[1]);
      const character = db.characters.find(c => c.user_id === userId);
      if (!character) return sendJSON(res, 404, { message: 'That player must create a character before receiving a feat' });
      const body = await parseJSON(req);
      const previous = JSON.parse(JSON.stringify(character));
      let granted;
      try { granted = grantCatalogFeat(character, body.featId || body.feat); }
      catch (error) { return sendJSON(res, 400, { message:error.message }); }
      applyFeats(character, previous);
      character.updated_at = Date.now(); await saveDB(db);
      return sendJSON(res, 200, { character, feat:granted.feat });
    }
    if(pathname==='/api/subclasses' && req.method==='GET') {
      if(!currentUser)return sendJSON(res,401,{message:'Unauthenticated'});
      return sendJSON(res,200,Object.fromEntries(Object.entries(subclassCatalog.classes).map(([name,items])=>[name,Object.keys(items)])));
    }
    const subclassGrantMatch=pathname.match(/^\/api\/characters\/(\d+)\/grant-subclass-change$/);
    if(subclassGrantMatch&&req.method==='POST'){
      try{
        subclassChanges.authorize(currentUser,Number(subclassGrantMatch[1]),true);
        const character=db.characters.find(c=>c.user_id===Number(subclassGrantMatch[1]));
        if(!character)return sendJSON(res,404,{message:'That player must create a character first'});
        const next=subclassChanges.grantChange(character,currentUser);
        await subclassChanges.persistCharacter(db,character,next,saveDB);
        return sendJSON(res,200,next);
      }catch(error){return sendJSON(res,error.status||500,{message:error.message});}
    }
    const subclassCastMatch=pathname.match(/^\/api\/characters\/(\d+)\/subclass-cast$/);
    if(subclassCastMatch&&req.method==='POST'){
      try{
        subclassChanges.authorize(currentUser,Number(subclassCastMatch[1]));
        const character=db.characters.find(c=>c.user_id===Number(subclassCastMatch[1]));
        if(!character)return sendJSON(res,404,{message:'Character not found'});
        const result=subclassChanges.castSubclassSpell(character,await parseJSON(req),currentUser);
        await subclassChanges.persistCharacter(db,character,result.character,saveDB);
        return sendJSON(res,200,result);
      }catch(error){return sendJSON(res,error.status||500,{message:error.message});}
    }
    const subclassFlowMatch=pathname.match(/^\/api\/characters\/(\d+)\/(change-subclass|subclass-change-preview|subclass-change-draft)$/);
    if(subclassFlowMatch&&['POST','PUT'].includes(req.method)){
      try{
        const userId=Number(subclassFlowMatch[1]);subclassChanges.authorize(currentUser,userId);
        const character=db.characters.find(c=>c.user_id===userId);
        if(!character)return sendJSON(res,404,{message:'Character not found'});
        const body=await parseJSON(req),route=subclassFlowMatch[2];
        if(route==='subclass-change-preview'){
          return sendJSON(res,200,subclassChanges.proposal(character,body,currentUser));
        }
        if(route==='subclass-change-draft'){
          const review=subclassChanges.proposal(character,body,currentUser);
          const next={...character,subclass_change_pending:{class_name:review.class_name,subclass:review.new_subclass,choices:review.choices,mode:review.mode}};
          await subclassChanges.persistCharacter(db,character,next,saveDB);
          return sendJSON(res,200,next);
        }
        const next=subclassChanges.commitChange(character,body,currentUser);
        await subclassChanges.persistCharacter(db,character,next,saveDB);
        return sendJSON(res,200,next);
      }catch(error){return sendJSON(res,error.status||(error.message.startsWith('Choose')||error.message.startsWith('Complete')?400:500),{message:error.message});}
    }

    const featAction = pathname.match(/^\/api\/characters\/(\d+)\/(feat-choices|feat-cast|long-rest)$/);
    if (featAction && req.method === 'POST') {
      const userId = Number(featAction[1]);
      if (!currentUser || (currentUser.id !== userId && !['dm','co_dm'].includes(currentUser.role))) return sendJSON(res,403,{message:'Forbidden'});
      const character = db.characters.find(item=>item.user_id===userId);
      if (!character) return sendJSON(res,404,{message:'Character not found'});
      const body = await parseJSON(req);
      let cast;
      try {
        if (featAction[2] === 'feat-choices') {
          if (/^Magic Initiate/i.test(String(body.feat || ''))) { configureMagic(character,body.feat,body); const grant=character.feat_grants?.[body.feat]; if(grant)character.feat_grants[body.feat]={...grant,status:'complete',completed_at:Date.now()}; }
          else completeCatalogFeatChoice(character,body.featId || body.feat,body);
          applyFeats(character, JSON.parse(JSON.stringify(character)));
        }
        else if (featAction[2] === 'feat-cast') cast=castFeatSpell(character,body.spell,body.use_slot===true);
        else {
          for (const slot of Object.values(character.spell_slots||{})) slot.remaining=slot.max;
          for (const resource of Object.values(character.resources||{})) if (String(resource.recovery).includes('Long Rest')) resource.current=resource.max;
        }
      } catch(error) { return sendJSON(res,400,{message:error.message}); }
      await saveDB(db);return sendJSON(res,200,{character,cast});
    }
    const characterMatch = pathname.match(/^\/api\/characters\/(\d+)$/);
    if (characterMatch && (req.method === 'GET' || req.method === 'PUT')) {
      if (!currentUser) return sendJSON(res, 401, { message: 'Unauthenticated' });
      const userId = parseInt(characterMatch[1]);
      const canEdit = currentUser.id === userId || currentUser.role === 'dm' || currentUser.role === 'co_dm';
      if (!canEdit) return sendJSON(res, 403, { message: 'Forbidden' });
      let character = db.characters.find(c => c.user_id === userId);
      if (req.method === 'GET') {
        return sendJSON(res, 200, character || { user_id: userId, name: '', class_level: '', character_class:'', level:0, level_grants:0, hp_current: 0, hp_max: 0, ac: 10, speed: 30, abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, skills: {}, inventory: [], weapons: [], coins: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 }, known_spells: [], spell_attack_bonus: 0, spell_save_dc: 0, spell_slots: {}, notes: '' });
      }
      const body = await parseJSON(req);
      const parsedExistingLevel = Number(character?.level) || Number((String(character?.class_level||'').match(/\d+/)||['0'])[0]);
      const requestedLevel = Math.max(0, Math.min(20, Number(body.level) || Number((String(body.class_level||'').match(/\d+/)||['0'])[0])));
      const currentGrants = Math.max(0, Number(character?.level_grants)||0);
      if (currentUser.id === userId && character && parsedExistingLevel > 0 && requestedLevel > parsedExistingLevel + currentGrants) return sendJSON(res, 403, { message: 'Ask your DM to grant a level-up first' });
      const grantsUsed = currentUser.id === userId ? Math.max(0, requestedLevel - parsedExistingLevel) : 0;
      const characterClass = String(body.character_class || String(body.class_level||'').replace(/\d+/g,'').trim()).slice(0,40);
      const allowedClasses = ['Artificer','Barbarian','Bard','Cleric','Druid','Fighter','Monk','Paladin','Ranger','Rogue','Sorcerer','Warlock','Wizard'];
      const classLevels = body.class_levels && typeof body.class_levels === 'object' ? Object.fromEntries(Object.entries(body.class_levels).filter(([name,level]) => allowedClasses.includes(name) && Number(level) >= 0 && Number(level) <= 20).map(([name,level]) => [name, Math.floor(Number(level))])) : (character?.class_levels || (characterClass ? { [characterClass]: requestedLevel } : {}));
      if (Object.values(classLevels).reduce((sum,level) => sum + Number(level),0) !== requestedLevel) return sendJSON(res, 400, { message:'Class levels must add up to the character level' });
      const subclasses = body.subclasses && typeof body.subclasses === 'object' ? Object.fromEntries(Object.entries(body.subclasses).filter(([name,value]) => allowedClasses.includes(name) && Number(classLevels[name]) >= 3 && typeof value === 'string' && value.length <= 80)) : (character?.subclasses || {});
      const prereqs = {Artificer:{int:13},Barbarian:{str:13},Bard:{cha:13},Cleric:{wis:13},Druid:{wis:13},Fighter:{str:13},Monk:{dex:13,wis:13},Paladin:{str:13,cha:13},Ranger:{dex:13,wis:13},Rogue:{dex:13},Sorcerer:{cha:13},Warlock:{cha:13},Wizard:{int:13}};
      const priorClasses = character?.class_levels || (character?.character_class ? {[character.character_class]:parsedExistingLevel}:{});
      const newlyAdded = Object.keys(classLevels).find(name => !priorClasses[name]);
      if (currentUser.id === userId && character && parsedExistingLevel > 0 && newlyAdded) { const requirements = {...(prereqs[newlyAdded]||{})}; Object.keys(priorClasses).forEach(name=>Object.assign(requirements,prereqs[name]||{})); if(Object.entries(requirements).some(([ability,minimum])=>Number(body.abilities?.[ability]||character.abilities?.[ability]||0)<minimum)) return sendJSON(res,400,{message:'Multiclass ability prerequisites are not met'}); }
      const submittedFeats = Array.isArray(body.feats) ? Array.from(new Set(body.feats.map(value => String(value).trim()).filter(Boolean))).slice(0,20) : (character?.feats||[]);
      const canChangeFeats = !character || currentUser.id !== userId || requestedLevel > parsedExistingLevel;
      let safeCharacter = {
        user_id: userId,
        name: String(body.name || ''),
        class_level: characterClass && requestedLevel ? `${characterClass} ${requestedLevel}` : String(body.class_level || ''),
        character_class: characterClass,
        subclass: String(subclasses[characterClass] || '').slice(0,80),
        class_levels: classLevels,
        subclasses,
        feats: canChangeFeats ? submittedFeats : (character?.feats||[]),
        feat_grants: character?.feat_grants || {},
        subclass_change_grants: Math.max(0,Number(character?.subclass_change_grants)||0),
        subclass_change_history: character?.subclass_change_history || [],
        subclass_grant_ledger: character?.subclass_grant_ledger || [],
        subclass_change_pending: character?.subclass_change_pending,
        subclass_effects: character?.subclass_effects || {},
        spell_sources: character?.spell_sources || {},
        feat_effects: character?.feat_effects || {},
        armor_training: character?.armor_training || [],
        saving_throw_proficiencies: character?.saving_throw_proficiencies || [],
        level_history: Array.isArray(body.level_history) ? body.level_history.slice(0,20) : (character?.level_history||[]),
        initiative_bonus: Number(body.initiative_bonus)||0,
        class_choices: body.class_choices && typeof body.class_choices === 'object' ? body.class_choices : (character?.class_choices||{}),
        proficiency_bonus: 2 + Math.floor(Math.max(0,requestedLevel-1)/4),
        skill_proficiencies: body.skill_proficiencies && typeof body.skill_proficiencies === 'object' ? body.skill_proficiencies : (character?.skill_proficiencies||{}),
        species: String(body.species||character?.species||'').slice(0,80),
        background: String(body.background||character?.background||'').slice(0,80),
        origin_traits: Array.isArray(body.origin_traits)?body.origin_traits.slice(0,100):(character?.origin_traits||[]),
        level: requestedLevel,
        level_grants: currentUser.id === userId ? Math.max(0,currentGrants-grantsUsed) : Math.max(0,Number(body.level_grants ?? currentGrants)||0),
        hp_current: Number(body.hp_current) || 0,
        hp_max: Number(body.hp_max) || 0,
        ac: Number(body.ac) || 10,
        speed: Number(body.speed) || 30,
        abilities: body.abilities && typeof body.abilities === 'object' ? body.abilities : {},
        skills: body.skills && typeof body.skills === 'object' ? body.skills : {},
        inventory: Array.isArray(body.inventory) ? body.inventory.map(String).slice(0, 200) : [],
        weapons: Array.isArray(body.weapons) ? body.weapons.slice(0, 20) : [],
        coins: body.coins && typeof body.coins === 'object' ? body.coins : { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 },
        known_spells: Array.isArray(body.known_spells) ? Array.from(new Set(body.known_spells.map(String))).slice(0, 500) : [],
        spell_attack_bonus: Number(body.spell_attack_bonus) || 0,
        spell_save_dc: Number(body.spell_save_dc) || 0,
        spell_slots: body.spell_slots && typeof body.spell_slots === 'object' ? body.spell_slots : {},
        resources: body.resources && typeof body.resources === 'object' ? body.resources : (character?.resources||{}),
        notes: String(body.notes || '').slice(0, 50000),
        updated_at: Date.now(),
      };
      try {
        if(character)subclassChanges.protectIdentity(character,safeCharacter);
        else subclassChanges.protectIdentity({},safeCharacter);
        if(character?.subclass && body.subclass && body.subclass!==character.subclass)throw Object.assign(Error('Use the subclass-change workflow'),{status:403});
        applyFeats(safeCharacter, character);
        safeCharacter.resources=Object.fromEntries(Object.entries(safeCharacter.resources||{}).map(([key,value])=>[key,{...value,source:character?.resources?.[key]?.source}]));
        safeCharacter=subclassChanges.maintainEffects(safeCharacter,character,body.subclass_level_choices);
      } catch(error){return sendJSON(res,error.status||400,{message:error.message});}
      if (character) Object.assign(character, safeCharacter);
      else { character = safeCharacter; db.characters.push(character); }
      await saveDB(db);
      return sendJSON(res, 200, character);
    }
    const characterWipeMatch=pathname.match(/^\/api\/characters\/(\d+)\/wipe$/);
    if(characterWipeMatch&&req.method==='POST'){
      if(!currentUser)return sendJSON(res,401,{message:'Unauthenticated'});const userId=Number(characterWipeMatch[1]);if(currentUser.id!==userId)return sendJSON(res,403,{message:'You can wipe only your own character'});
      const body=await parseJSON(req);if(String(body.confirmation||'').trim().toLowerCase()!=='delete')return sendJSON(res,400,{message:'Type delete to confirm'});
      db.characters=db.characters.filter(character=>character.user_id!==userId);db.token_profiles=db.token_profiles.filter(profile=>profile.user_id!==userId);db.tokens=db.tokens.filter(token=>token.owner_id!==userId);await saveDB(db);
      return sendJSON(res,200,{message:'Your character sheet, level history, choices and character tokens were wiped.'});
    }
    const characterExportMatch=pathname.match(/^\/api\/characters\/(\d+)\/export-pdf$/);
    if(characterExportMatch&&req.method==='GET'){
      if(!currentUser)return sendJSON(res,401,{message:'Unauthenticated'});const userId=Number(characterExportMatch[1]),isDM=['dm','co_dm'].includes(currentUser.role);if(currentUser.id!==userId&&!isDM)return sendJSON(res,403,{message:'Forbidden'});
      const character=db.characters.find(item=>item.user_id===userId);if(!character)return sendJSON(res,404,{message:'Character not found'});
      const template=await fsp.readFile(path.join(__dirname,'assets','5E_CharacterSheet_Fillable-MASTER.pdf')),pdf=await PDFDocument.load(template),form=pdf.getForm(),font=await pdf.embedFont(StandardFonts.Helvetica);
      const text=(name,value,size)=>{try{const field=form.getTextField(name);if(size)field.acroField.setDefaultAppearance('/Helvetica '+size+' Tf 0 g');field.setText(String(value??'').replace(/[^\x20-\x7E\r\n]/g,'-'))}catch(error){console.warn('PDF field skipped:',name,error.message)}};
      const check=name=>{try{form.getCheckBox(name).check()}catch(error){console.warn('PDF checkbox skipped:',name,error.message)}};
      const abilities=character.abilities||{},modifier=key=>Math.floor(((Number(abilities[key])||10)-10)/2),signed=value=>(Number(value)>=0?'+':'')+Number(value),proficiency=Number(character.proficiency_bonus)||2+Math.floor(Math.max(0,(Number(character.level)||1)-1)/4),initiative=modifier('dex')+(Number(character.initiative_bonus)||0);
      const drawWrapped=(page,value,x,y,maxWidth,size,lineHeight,maxLines=60)=>{const paragraphs=String(value||'').split(/\r?\n/),lines=[];for(const paragraph of paragraphs){let line='';for(const word of paragraph.split(/\s+/).filter(Boolean)){const candidate=line?line+' '+word:word;if(font.widthOfTextAtSize(candidate,size)>maxWidth&&line){lines.push(line);line=word}else line=candidate}if(line)lines.push(line)}lines.slice(0,maxLines).forEach((line,index)=>page.drawText(line,{x,y:y-index*lineHeight,size,font}))};
      text('CharacterName',character.name,14);text('CharacterName 2',character.name,12);text('ClassLevel',character.class_level||((character.character_class||'')+' '+(character.level||'')),9);text('Background',character.background||'',9);text('Race ',character.species||'',9);text('ProfBonus',signed(proficiency));text('AC',character.ac);text('Initiative',signed(initiative));text('Speed',character.speed);text('HPMax',character.hp_max);text('HPCurrent',character.hp_current);text('HDTotal',character.level||1);text('HD',(character.level||1)+'d'+({Barbarian:12,Fighter:10,Paladin:10,Ranger:10,Bard:8,Cleric:8,Druid:8,Monk:8,Rogue:8,Warlock:8,Sorcerer:6,Wizard:6}[character.character_class]||8));
      const abilityFields={str:['STR','STRmod'],dex:['DEX','DEXmod '],con:['CON','CONmod'],int:['INT','INTmod'],wis:['WIS','WISmod'],cha:['CHA','CHamod']};for(const [key,[scoreField,modField]] of Object.entries(abilityFields)){text(scoreField,abilities[key]??10);text(modField,signed(modifier(key)))}
      const saveFields={str:'ST Strength',dex:'ST Dexterity',con:'ST Constitution',int:'ST Intelligence',wis:'ST Wisdom',cha:'ST Charisma'};for(const [key,field] of Object.entries(saveFields))text(field,signed(modifier(key)));
      const skillFields={acrobatics:'Acrobatics',animal_handling:'Animal',arcana:'Arcana',athletics:'Athletics',deception:'Deception ',history:'History ',insight:'Insight',intimidation:'Intimidation',investigation:'Investigation ',medicine:'Medicine',nature:'Nature',perception:'Perception ',performance:'Performance',persuasion:'Persuasion',religion:'Religion',sleight_of_hand:'SleightofHand',stealth:'Stealth ',survival:'Survival'},skillBoxes=['Check Box 23','Check Box 24','Check Box 25','Check Box 26','Check Box 27','Check Box 28','Check Box 29','Check Box 30','Check Box 31','Check Box 32','Check Box 33','Check Box 34','Check Box 35','Check Box 36','Check Box 37','Check Box 38','Check Box 39','Check Box 40'];Object.keys(skillFields).forEach((key,index)=>{text(skillFields[key],signed(Number(character.skills?.[key])||0));if(Number(character.skill_proficiencies?.[key])>0)check(skillBoxes[index])});text('Passive',10+(Number(character.skills?.perception)||0));
      const weapons=character.weapons||[],weaponFields=[['Wpn Name','Wpn1 AtkBonus','Wpn1 Damage'],['Wpn Name 2','Wpn2 AtkBonus ','Wpn2 Damage '],['Wpn Name 3','Wpn3 AtkBonus  ','Wpn3 Damage ']];weaponFields.forEach((fields,index)=>{const weapon=weapons[index]||{};text(fields[0],weapon.name||'');text(fields[1],weapon.attack||'');text(fields[2],weapon.damage||'')});
      text('CP',character.coins?.cp||0);text('SP',character.coins?.sp||0);text('EP',character.coins?.ep||0);text('GP',character.coins?.gp||0);text('PP',character.coins?.pp||0);text('Equipment',(character.inventory||[]).join('\n'),5);text('ProficienciesLang',Object.entries(character.class_choices||{}).map(([key,values])=>key.replace(/_/g,' ')+': '+(Array.isArray(values)?values.join(', '):values)).join('\n'),5);
      const classSummary=Object.entries(character.class_levels||{[character.character_class]:character.level}).filter(([name,level])=>name&&level!=null).map(([name,level])=>name+' '+level+(character.subclasses?.[name]?' - '+character.subclasses[name]:'')),originSummary=(character.origin_traits||[]).filter(item=>item&&typeof item==='object'&&item.name).map(item=>item.name+(item.description?': '+item.description:'')),traits=[...classSummary,...originSummary,...(character.feats||[]).filter(Boolean).map(name=>'Feat: '+name)],traitText=traits.join('\n');drawWrapped(pdf.getPages()[0],traitText,410,365,165,5,7,47);drawWrapped(pdf.getPages()[1],traitText,225,375,345,6,8,24);text('Backstory',character.notes||'',6);text('Treasure','',6);
      const castingAbility={Bard:'CHA',Cleric:'WIS',Druid:'WIS',Paladin:'CHA',Ranger:'WIS',Sorcerer:'CHA',Warlock:'CHA',Wizard:'INT'}[character.character_class]||'';drawWrapped(pdf.getPages()[2],character.character_class||'',48,714,205,9,10,1);drawWrapped(pdf.getPages()[2],castingAbility,297,718,50,10,11,1);text('SpellSaveDC  2',character.spell_save_dc||'',10);text('SpellAtkBonus 2',signed(character.spell_attack_bonus||0),10);for(let level=1;level<=9;level++){const slot=character.spell_slots?.[String(level)]||{};text('SlotsTotal '+(18+level),slot.max||'');text('SlotsRemaining '+(18+level),slot.remaining||'')}
      const spellCatalog=JSON.parse(await fsp.readFile(path.join(__dirname,'assets','spells.json'),'utf8')),spellLevels=new Map(spellCatalog.map(spell=>[spell.name,spell.level])),spellFields=Array.from({length:10},()=>[]);for(const field of form.getFields().filter(field=>/^Spells 10/.test(field.getName()))){const widget=field.acroField.getWidgets()[0],rect=widget?.getRectangle();if(!rect)continue;let level;if(rect.x<210)level=rect.y>480?0:rect.y>225?1:2;else if(rect.x<400)level=rect.y>410?3:rect.y>175?4:5;else level=rect.y>465?6:rect.y>285?7:rect.y>145?8:9;spellFields[level].push({name:field.getName(),y:rect.y})}spellFields.forEach(group=>group.sort((a,b)=>b.y-a.y));for(const name of character.known_spells||[]){const level=Number(spellLevels.get(name))||0,field=spellFields[level].shift();if(field)text(field.name,name,7)}
      form.updateFieldAppearances(font);form.flatten();drawWrapped(pdf.getPages()[0],traitText,410,365,165,5,7,47);drawWrapped(pdf.getPages()[1],traitText,225,375,345,6,8,24);drawWrapped(pdf.getPages()[2],character.character_class||'',48,714,205,9,10,1);drawWrapped(pdf.getPages()[2],castingAbility,297,718,50,10,11,1);const bytes=await pdf.save();res.writeHead(200,{'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="'+String(character.name||'character').replace(/[^a-z0-9_-]/gi,'_')+'.pdf"','Content-Length':bytes.length,'Access-Control-Allow-Origin':'*'});return res.end(Buffer.from(bytes));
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
      const checked = new Set();
      for (const field of form.getFields()) {
        if (typeof field.getText === 'function') values[field.getName()] = field.getText() || '';
        if (typeof field.isChecked === 'function' && field.isChecked()) checked.add(field.getName());
      }
      const numberValue = (name, fallback = 0) => {
        const parsed = parseInt(String(values[name] || '').replace(/[^\d-]/g, ''), 10);
        return Number.isFinite(parsed) ? parsed : fallback;
      };
      const skillFields = { acrobatics: 'Acrobatics', animal_handling: 'Animal', arcana: 'Arcana', athletics: 'Athletics', deception: 'Deception ', history: 'History ', insight: 'Insight', intimidation: 'Intimidation', investigation: 'Investigation ', medicine: 'Medicine', nature: 'Nature', perception: 'Perception ', performance: 'Performance', persuasion: 'Persuasion', religion: 'Religion', sleight_of_hand: 'SleightofHand', stealth: 'Stealth ', survival: 'Survival' };
      const skills = Object.fromEntries(Object.entries(skillFields).map(([key, field]) => [key, numberValue(field)]));
      const skillBoxes=['Check Box 23','Check Box 24','Check Box 25','Check Box 26','Check Box 27','Check Box 28','Check Box 29','Check Box 30','Check Box 31','Check Box 32','Check Box 33','Check Box 34','Check Box 35','Check Box 36','Check Box 37','Check Box 38','Check Box 39','Check Box 40'];
      const skillProficiencies=Object.fromEntries(Object.keys(skillFields).map((key,index)=>[key,checked.has(skillBoxes[index])?1:0]));
      const saveBoxes={str:'Check Box 11',dex:'Check Box 18',con:'Check Box 19',int:'Check Box 20',wis:'Check Box 21',cha:'Check Box 22'};
      const savingThrowProficiencies=Object.fromEntries(Object.entries(saveBoxes).map(([key,box])=>[key,checked.has(box)?1:0]));
      const weapons = [
        { name: values['Wpn Name'], attack: values['Wpn1 AtkBonus'], damage: values['Wpn1 Damage'] },
        { name: values['Wpn Name 2'], attack: values['Wpn2 AtkBonus '], damage: values['Wpn2 Damage '] },
        { name: values['Wpn Name 3'], attack: values['Wpn3 AtkBonus  '], damage: values['Wpn3 Damage '] },
      ].filter(weapon => weapon.name || weapon.attack || weapon.damage);
      const rawClassLevel = String(values.ClassLevel || '').trim();
      const classNames = ['Barbarian','Bard','Cleric','Druid','Fighter','Monk','Paladin','Ranger','Rogue','Sorcerer','Warlock','Wizard'];
      const normalizedClassText=rawClassLevel.replace(/\brouge\b/ig,'Rogue');
      const characterClass = classNames.find(name => new RegExp('\\b' + name + '\\b','i').test(normalizedClassText)) || normalizedClassText.replace(/\d+/g,'').trim();
      const hitDiceLevel = numberValue('HD');
      const detectedClassLevels=Object.fromEntries(classNames.map(name=>{const after=normalizedClassText.match(new RegExp('\\b'+name+'\\s*(?:level\\s*)?(\\d+)','i')),before=normalizedClassText.match(new RegExp('(?:level\\s*)?(\\d+)\\s*'+name+'\\b','i')),match=after||before;return[name,match?Number(match[1]):0]}).filter(([,level])=>level>0));
      const importedLevel = Object.values(detectedClassLevels).reduce((sum,level)=>sum+Number(level),0)||numberValue('ClassLevel') || hitDiceLevel;
      const featureText = String(values['Features and Traits'] || values['Feat+Traits'] || '');
      const normalizedFeatures = featureText.toLowerCase().replace(/[^a-z0-9]/g,'');
      const importedSubclasses=Object.fromEntries(Object.entries(detectedClassLevels).filter(([,level])=>Number(level)>=3).map(([name])=>[name,(SUBCLASS_OPTIONS[name]||[]).find(subclass=>normalizedFeatures.includes(subclass.toLowerCase().replace(/[^a-z0-9]/g,'')))||'']));
      const importedSubclass=importedSubclasses[characterClass]||'';
      const favoredEnemyMatch=featureText.match(/favou?red enem(?:y|ies)\s*:\s*([^\r\n]+)/i);
      const importedChoices={favored_enemies:favoredEnemyMatch?favoredEnemyMatch[1].split(/[,;/]/).map(value=>value.trim()).filter(Boolean):[]};
      const spellCatalog=JSON.parse(await fsp.readFile(path.join(__dirname,'assets','spells.json'),'utf8'));
      const canonicalSpells=new Map(spellCatalog.map(spell=>[String(spell.name).toLowerCase(),spell.name]));
      const rawSpells=Object.entries(values).filter(([name,value])=>/^Spells 10/.test(name)&&String(value).trim()).map(([,value])=>String(value).trim());
      const knownSpells=Array.from(new Set(rawSpells.map(name=>canonicalSpells.get(name.toLowerCase())||name))).slice(0,500);
      const spellSlots={};for(let level=1;level<=9;level++){const max=numberValue('SlotsTotal '+(18+level)),remaining=numberValue('SlotsRemaining '+(18+level));if(max||remaining)spellSlots[String(level)]={max,remaining:Math.min(max||remaining,remaining)};}
      const inventory=String(values.Equipment||'').split(/\r?\n/).map(item=>item.trim()).filter(Boolean);
      const notes=[values.Backstory&&`Backstory\n${values.Backstory}`,values.Allies&&`Allies and organisations\n${values.Allies}`,values.Treasure&&`Treasure\n${values.Treasure}`].filter(Boolean).join('\n\n');
      const imported = {
        user_id: userId,
        name: values.CharacterName || '', class_level: characterClass && importedLevel ? characterClass + ' ' + importedLevel : rawClassLevel, character_class:characterClass, level:importedLevel, level_grants:0,
        subclass: importedSubclass, class_levels: Object.keys(detectedClassLevels).length?detectedClassLevels:(characterClass&&importedLevel?{[characterClass]:importedLevel}:{}), subclasses:importedSubclasses, feats:[], level_history:[],
        class_choices:importedChoices, initiative_bonus:numberValue('Initiative')-Math.floor((numberValue('DEX',10)-10)/2),
        species:String(values['Race ']||values.Race||'').trim(),background:String(values.Background||'').trim(),origin_traits:featureText.split(/\r?\n/).map(line=>line.trim()).filter(Boolean).slice(0,60).map((description,index)=>({name:'Imported trait '+(index+1),description,source:'Imported PDF'})),
        player_name:String(values.PlayerName||'').trim(),alignment:String(values.Alignment||'').trim(),xp:numberValue('XP'),inspiration:numberValue('Inspiration'),hp_current: numberValue('HPCurrent'), hp_max: numberValue('HPMax'), hp_temp:numberValue('HPTemp'), ac: numberValue('AC', 10), speed: numberValue('Speed', 30),hit_dice:String(values.HD||'').trim(),hit_dice_total:numberValue('HDTotal'),
        abilities: { str: numberValue('STR', 10), dex: numberValue('DEX', 10), con: numberValue('CON', 10), int: numberValue('INT', 10), wis: numberValue('WIS', 10), cha: numberValue('CHA', 10) },
        skills,skill_proficiencies:skillProficiencies,saving_throw_proficiencies:savingThrowProficiencies,
        inventory,proficiencies_languages:String(values.ProficienciesLang||'').trim(),attacks_spellcasting:String(values.AttacksSpellcasting||'').trim(),
        weapons,
        coins: { cp: numberValue('CP'), sp: numberValue('SP'), ep: numberValue('EP'), gp: numberValue('GP'), pp: numberValue('PP') },
        known_spells:knownSpells, spellcasting_class:String(values['Spellcasting Class 2']||'').trim(),spellcasting_ability:String(values['SpellcastingAbility 2']||'').trim(),spell_attack_bonus: numberValue('SpellAtkBonus 2'), spell_save_dc: numberValue('SpellSaveDC  2'), spell_slots:spellSlots,
        personality:{traits:String(values['PersonalityTraits ']||'').trim(),ideals:String(values.Ideals||'').trim(),bonds:String(values.Bonds||'').trim(),flaws:String(values.Flaws||'').trim()},appearance:{age:String(values.Age||'').trim(),height:String(values.Height||'').trim(),weight:String(values.Weight||'').trim(),eyes:String(values.Eyes||'').trim(),skin:String(values.Skin||'').trim(),hair:String(values.Hair||'').trim()},faction_name:String(values.FactionName||'').trim(),notes,pdf_feature_text:featureText,pdf_import_report:{fields_found:Object.values(values).filter(value=>String(value).trim()).length,checkboxes_found:checked.size,spells_found:knownSpells.length,inventory_lines:inventory.length,warnings:rawSpells.filter(name=>!canonicalSpells.has(name.toLowerCase())).map(name=>`Spell not matched to catalogue: ${name}`)},updated_at: Date.now(),
      };
      if (body.preview === true) return sendJSON(res,200,imported);
      const overrides=body.overrides&&typeof body.overrides==='object'?body.overrides:{};
      for(const key of ['name','character_class','species','background','notes'])if(overrides[key]!==undefined)imported[key]=String(overrides[key]).trim().slice(0,key==='notes'?20000:120);
      if(overrides.level!==undefined){imported.level=Math.max(0,Math.min(20,Number(overrides.level)||0));imported.class_level=`${imported.character_class} ${imported.level}`.trim();imported.class_levels=imported.character_class?{[imported.character_class]:imported.level}:{};}
      if(overrides.class_levels&&typeof overrides.class_levels==='object'){imported.class_levels=Object.fromEntries(Object.entries(overrides.class_levels).filter(([name,level])=>SUBCLASS_OPTIONS[name]&&Number(level)>=0&&Number(level)<=20).map(([name,level])=>[name,Math.floor(Number(level))]));imported.level=Object.values(imported.class_levels).reduce((sum,level)=>sum+Number(level),0);imported.class_level=Object.entries(imported.class_levels).map(([name,level])=>`${name} ${level}`).join(' / ');imported.character_class=Object.keys(imported.class_levels)[0]||imported.character_class;}
      if(overrides.subclasses&&typeof overrides.subclasses==='object')imported.subclasses=Object.fromEntries(Object.entries(overrides.subclasses).filter(([name,value])=>Number(imported.class_levels[name])>=3&&SUBCLASS_OPTIONS[name]?.includes(String(value))));
      if(Array.isArray(overrides.known_spells))imported.known_spells=Array.from(new Set(overrides.known_spells.map(value=>String(value).trim()).filter(Boolean))).slice(0,500);
      if(Array.isArray(overrides.inventory))imported.inventory=overrides.inventory.map(value=>String(value).trim()).filter(Boolean).slice(0,500);
      if(overrides.abilities&&typeof overrides.abilities==='object')for(const key of ['str','dex','con','int','wis','cha'])if(overrides.abilities[key]!==undefined)imported.abilities[key]=Math.max(1,Math.min(30,Number(overrides.abilities[key])||10));
      for(const key of ['hp_current','hp_max','hp_temp','ac','speed'])if(overrides[key]!==undefined)imported[key]=Math.max(0,Number(overrides[key])||0);
      if(overrides.coins&&typeof overrides.coins==='object')for(const key of ['cp','sp','ep','gp','pp'])if(overrides.coins[key]!==undefined)imported.coins[key]=Math.max(0,Math.floor(Number(overrides.coins[key])||0));
      const existing = db.characters.find(c => c.user_id === userId);
      if (existing) {
        const selected=new Set(Array.isArray(body.import_sections)?body.import_sections:['identity','abilities','combat','proficiencies','coins','inventory','spells','story']);
        if(selected.has('identity')){try{subclassChanges.protectIdentity(existing,imported);}catch(error){return sendJSON(res,error.status||400,{message:error.message});}}
        const groups={identity:['name','class_level','character_class','level','subclass','class_levels','subclasses','species','background','player_name','alignment','xp','inspiration'],abilities:['abilities'],combat:['hp_current','hp_max','hp_temp','ac','speed','initiative_bonus','hit_dice','hit_dice_total','weapons','attacks_spellcasting'],proficiencies:['skills','skill_proficiencies','saving_throw_proficiencies','proficiencies_languages'],coins:['coins'],inventory:['inventory'],spells:['known_spells','spellcasting_class','spellcasting_ability','spell_attack_bonus','spell_save_dc','spell_slots'],story:['personality','appearance','faction_name','notes','pdf_feature_text','origin_traits']};
        for(const [section,keys] of Object.entries(groups))if(selected.has(section))for(const key of keys)existing[key]=imported[key];
        existing.pdf_import_report=imported.pdf_import_report;existing.updated_at=Date.now();existing.level_grants=existing.level_grants||0;existing.feats=existing.feats||[];existing.level_history=existing.level_history||[];
        if(selected.has('identity'))existing.class_choices={...importedChoices,...existing.class_choices};
        Object.assign(existing,subclassChanges.maintainEffects(existing,existing));
      } else db.characters.push(imported);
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
        const campaignMapIds = new Set(db.maps.filter(map => map.campaign_id === campId).map(map => map.id));
        db.campaigns = db.campaigns.filter(c => c.id !== campId);
        db.maps = db.maps.filter(m => m.campaign_id !== campId);
        db.map_entries = db.map_entries.filter(entry => !campaignMapIds.has(entry.map_id) && !campaignMapIds.has(entry.destination_map_id));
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
    // Persistent navigation markers. Coordinates are normalized so entry
    // points stay aligned when the same permanent world map is resized.
    const mapEntriesMatch = pathname.match(/^\/api\/maps\/(\d+)\/entries$/);
    if (mapEntriesMatch) {
      if (!currentUser) return sendJSON(res, 401, { message: 'Unauthenticated' });
      const sourceMap = db.maps.find(map => map.id === Number(mapEntriesMatch[1]));
      if (!sourceMap) return sendJSON(res, 404, { message: 'Map not found' });
      if (req.method === 'GET') {
        const canEdit = currentUser.role === 'dm' || currentUser.role === 'co_dm';
        return sendJSON(res, 200, db.map_entries.filter(entry => entry.map_id === sourceMap.id && (canEdit || entry.visibility !== 'hidden')));
      }
      if (req.method === 'POST') {
        if (currentUser.role !== 'dm' && currentUser.role !== 'co_dm') return sendJSON(res, 403, { message: 'Only the DM can create entry points' });
        const campaign = db.campaigns.find(item => item.id === sourceMap.campaign_id);
        if (!campaign || campaign.owner_id !== currentUser.id) return sendJSON(res, 403, { message: 'Forbidden' });
        const body = await parseJSON(req);
        const destination = db.maps.find(map => map.id === Number(body.destination_map_id) && map.campaign_id === sourceMap.campaign_id && map.id !== sourceMap.id);
        if (!destination) return sendJSON(res, 400, { message: 'Choose a destination map from this campaign' });
        const entry = { id: nextId(db.map_entries), map_id: sourceMap.id, destination_map_id: destination.id, name: String(body.name || destination.name).trim().slice(0, 100), description: String(body.description || '').trim().slice(0, 500), x: Math.max(0, Math.min(1, Number(body.x))), y: Math.max(0, Math.min(1, Number(body.y))), visibility: ['hidden','discovered','visible'].includes(body.visibility) ? body.visibility : 'visible', icon: String(body.icon || '🏰').slice(0, 8), created_at: Date.now(), updated_at: Date.now() };
        db.map_entries.push(entry); await saveDB(db); return sendJSON(res, 201, { ...entry, destination });
      }
    }
    const mapEntryMatch = pathname.match(/^\/api\/map-entries\/(\d+)$/);
    if (mapEntryMatch && (req.method === 'PUT' || req.method === 'DELETE')) {
      if (!currentUser || (currentUser.role !== 'dm' && currentUser.role !== 'co_dm')) return sendJSON(res, 403, { message: 'Only the DM can edit entry points' });
      const entry = db.map_entries.find(item => item.id === Number(mapEntryMatch[1]));
      const sourceMap = entry && db.maps.find(map => map.id === entry.map_id);
      const campaign = sourceMap && db.campaigns.find(item => item.id === sourceMap.campaign_id);
      if (!entry || !campaign || campaign.owner_id !== currentUser.id) return sendJSON(res, 404, { message: 'Entry point not found' });
      if (req.method === 'DELETE') { db.map_entries = db.map_entries.filter(item => item.id !== entry.id); await saveDB(db); return sendJSON(res, 200, { message: 'Entry point deleted' }); }
      const body = await parseJSON(req);
      if (body.name !== undefined) entry.name = String(body.name).trim().slice(0, 100);
      if (body.description !== undefined) entry.description = String(body.description).trim().slice(0, 500);
      if (body.visibility !== undefined && ['hidden','discovered','visible'].includes(body.visibility)) entry.visibility = body.visibility;
      if (body.x !== undefined) entry.x = Math.max(0, Math.min(1, Number(body.x)));
      if (body.y !== undefined) entry.y = Math.max(0, Math.min(1, Number(body.y)));
      entry.updated_at = Date.now(); await saveDB(db); return sendJSON(res, 200, entry);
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
      if (['world', 'town', 'city'].includes(type) && Math.max(parsedWidth, parsedHeight) > 4096) displayAsset = await createMapDisplayAsset(campaignId, filename, buffer);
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
      // R2 is the reusable map library. Removing a campaign map deletes its
      // state record but deliberately retains the underlying image object.
      // Unused objects can be deleted explicitly from the R2 map library.
      db.maps = db.maps.filter(m => m.id !== mapId);
      db.tokens = db.tokens.filter(t => t.map_id !== mapId);
      db.fog = db.fog.filter(f => f.map_id !== mapId);
      await saveDB(db);
      return sendJSON(res, 200, { message: map.storage_provider === 'r2' ? 'Map removed; R2 image retained in the map library' : 'Deleted' });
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
      const { x, y, rotation, hp, ac, initiative, notes, conditions, imageData } = body;
      const duplicateSource = body.duplicateOfId === undefined ? null : db.tokens.find(token => token.id === Number(body.duplicateOfId) && token.map_id === mapId);
      if (body.duplicateOfId !== undefined && !duplicateSource) return sendJSON(res, 404, { message: 'Token to duplicate was not found' });
      const name = duplicateSource ? nextDuplicateName(db.tokens.filter(token => token.map_id === mapId), duplicateSource.name) : String(body.name || '').trim();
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
        size: map.grid_size,
        rotation: rotation !== undefined ? rotation : 0,
        hp: hp !== undefined ? hp : null,
        ac: ac !== undefined ? ac : null,
        initiative: initiative !== undefined ? initiative : null,
        notes: notes || '',
        conditions: conditions || '[]',
        visible: 1,
        locked: Boolean(body.locked),
        layer: ['prop','token','effect','note'].includes(body.layer) ? body.layer : 'token',
        vision_range: ownerId ? Math.max(0, Number(body.vision_range) || 30) : 0,
        statblock: body.statblock && typeof body.statblock === 'object' ? body.statblock : null,
        category: String(body.category || body.statblock?.category || 'Creature'),
      };
      db.tokens.push(token);
      await saveDB(db);
      broadcastToken(mapId,{type:'created',token});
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
      const fields = ['name', 'x', 'y', 'size', 'rotation', 'hp', 'ac', 'initiative', 'notes', 'conditions', 'visible', 'locked', 'layer', 'vision_range', 'statblock', 'category'];
      fields.forEach(key => {
        if (body[key] !== undefined) {
          if (key === 'visible') token[key] = body[key] ? 1 : 0;
          else if (key === 'locked') token[key] = Boolean(body[key]);
          else if (key === 'layer') token[key] = ['prop','token','effect','note'].includes(body[key]) ? body[key] : token[key];
          else if (key === 'size') token[key] = map.grid_size;
          else token[key] = body[key];
        }
      });
      await saveDB(db);
      broadcastToken(token.map_id,{type:'updated',token});
      return sendJSON(res, 200, token);
    }
    const tokenPreviewMatch = pathname.match(/^\/api\/tokens\/(\d+)\/preview$/);
    if (tokenPreviewMatch && req.method === 'PUT') {
      if (!currentUser) return sendJSON(res,401,{message:'Unauthenticated'});
      const token=db.tokens.find(item=>item.id===Number(tokenPreviewMatch[1])),map=token&&db.maps.find(item=>item.id===token.map_id),campaign=map&&db.campaigns.find(item=>item.id===map.campaign_id);
      if(!token||!campaign)return sendJSON(res,404,{message:'Token not found'});
      const permitted=token.owner_id===currentUser.id||(['dm','co_dm'].includes(currentUser.role)&&campaign.owner_id===currentUser.id);if(!permitted)return sendJSON(res,403,{message:'Forbidden'});
      const body=await parseJSON(req),x=Number(body.x),y=Number(body.y);if(!Number.isFinite(x)||!Number.isFinite(y))return sendJSON(res,400,{message:'Valid coordinates required'});
      broadcastToken(token.map_id,{type:'preview',token:{...token,x,y},sender_id:currentUser.id});return sendJSON(res,200,{ok:true});
    }
    const tokenStreamMatch = pathname.match(/^\/api\/maps\/(\d+)\/tokens\/stream$/);
    if(tokenStreamMatch&&req.method==='GET'){
      if(!currentUser)return sendJSON(res,401,{message:'Unauthenticated'});const mapId=Number(tokenStreamMatch[1]);
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache, no-transform',Connection:'keep-alive','Access-Control-Allow-Origin':'*'});res.write(': connected\n\n');
      if(!tokenSubscribers.has(mapId))tokenSubscribers.set(mapId,new Set());const subscriber={res,user:currentUser};tokenSubscribers.get(mapId).add(subscriber);const heartbeat=setInterval(()=>res.write(': heartbeat\n\n'),15000);req.on('close',()=>{clearInterval(heartbeat);tokenSubscribers.get(mapId)?.delete(subscriber)});return;
    }
    const wallsMatch = pathname.match(/^\/api\/maps\/(\d+)\/walls$/);
    if (wallsMatch && req.method === 'GET') {
      if (!currentUser) return sendJSON(res, 401, { message: 'Unauthenticated' });
      return sendJSON(res, 200, db.walls.filter(w => w.map_id === Number(wallsMatch[1])));
    }
    const spawnPointsMatch = pathname.match(/^\/api\/maps\/(\d+)\/spawn-points$/);
    if (spawnPointsMatch && (req.method === 'GET' || req.method === 'POST')) {
      if (!currentUser) return sendJSON(res, 401, { message:'Unauthenticated' });
      const mapId=Number(spawnPointsMatch[1]),map=db.maps.find(item=>item.id===mapId),campaign=map&&db.campaigns.find(item=>item.id===map.campaign_id);
      if (!map || !campaign) return sendJSON(res,404,{message:'Map not found'});
      if (req.method === 'GET') return sendJSON(res,200,(currentUser.role==='dm'||currentUser.role==='co_dm')?db.spawn_points.filter(point=>point.map_id===mapId).slice(0,1):[]);
      if (campaign.owner_id!==currentUser.id||!['dm','co_dm'].includes(currentUser.role)) return sendJSON(res,403,{message:'Forbidden'});
      const body=await parseJSON(req),grid=Math.max(1,Number(map.grid_size)||1),maxX=Math.max(grid/2,(Number(map.width)||grid)-grid/2),maxY=Math.max(grid/2,(Number(map.height)||grid)-grid/2),nextX=Math.max(grid/2,Math.min(maxX,Math.floor((Number(body.x)||0)/grid)*grid+grid/2)),nextY=Math.max(grid/2,Math.min(maxY,Math.floor((Number(body.y)||0)/grid)*grid+grid/2));let point=db.spawn_points.find(item=>item.map_id===mapId);if(point){const previousX=point.x,previousY=point.y;point.x=nextX;point.y=nextY;point.label='Party Spawn';db.spawn_points=db.spawn_points.filter(item=>item.map_id!==mapId||item.id===point.id);db.tokens.filter(token=>token.map_id===mapId&&token.spawn_point_id===point.id&&token.x===previousX&&token.y===previousY).forEach(token=>{token.x=nextX;token.y=nextY;token.size=grid;});}else{point={id:nextId(db.spawn_points),map_id:mapId,x:nextX,y:nextY,label:'Party Spawn'};db.spawn_points.push(point);}
      db.token_profiles.forEach(profile=>ensureProfileTokensForMap(db,map,profile));await saveDB(db);return sendJSON(res,201,point);
    }
    const spawnPointMatch=pathname.match(/^\/api\/spawn-points\/(\d+)$/);
    if(spawnPointMatch&&req.method==='DELETE'){
      const point=db.spawn_points.find(item=>item.id===Number(spawnPointMatch[1])),map=point&&db.maps.find(item=>item.id===point.map_id),campaign=map&&db.campaigns.find(item=>item.id===map.campaign_id);
      if(!currentUser||!point||!campaign||campaign.owner_id!==currentUser.id||!['dm','co_dm'].includes(currentUser.role))return sendJSON(res,403,{message:'Forbidden'});
      db.spawn_points=db.spawn_points.filter(item=>item.id!==point.id);await saveDB(db);return sendJSON(res,200,{message:'Deleted'});
    }
    const notesListMatch = pathname.match(/^\/api\/maps\/(\d+)\/notes$/);
    if (notesListMatch && (req.method === 'GET' || req.method === 'POST')) {
      if (!currentUser) return sendJSON(res, 401, { message: 'Unauthenticated' });
      const mapId = Number(notesListMatch[1]), map = db.maps.find(item => item.id === mapId);
      if (!map) return sendJSON(res, 404, { message: 'Map not found' });
      if (req.method === 'GET') return sendJSON(res, 200, db.notes.filter(note => note.map_id === mapId));
      if (currentUser.role === 'observer') return sendJSON(res, 403, { message: 'Observers cannot add text' });
      const body = await parseJSON(req), text = String(body.text || '').trim().slice(0, 1000);
      if (!text) return sendJSON(res, 400, { message: 'Text is required' });
      const note = { id: nextId(db.notes), map_id: mapId, user_id: currentUser.id, username: currentUser.username, text, x: Number(body.x) || 0, y: Number(body.y) || 0, width: Math.max(40, Math.min(1200, Number(body.width) || map.grid_size * 4)), height: Math.max(24, Math.min(800, Number(body.height) || map.grid_size * 2)), rotation: Math.max(-360, Math.min(360, Number(body.rotation) || 0)), created_at: Date.now(), updated_at: Date.now() };
      db.notes.push(note); await saveDB(db); return sendJSON(res, 201, note);
    }
    const noteMatch = pathname.match(/^\/api\/notes\/(\d+)$/);
    if (noteMatch && (req.method === 'PUT' || req.method === 'DELETE')) {
      if (!currentUser) return sendJSON(res, 401, { message: 'Unauthenticated' });
      const note = db.notes.find(item => item.id === Number(noteMatch[1]));
      if (!note) return sendJSON(res, 404, { message: 'Text not found' });
      const isDM = currentUser.role === 'dm' || currentUser.role === 'co_dm';
      if (note.user_id !== currentUser.id && !isDM) return sendJSON(res, 403, { message: 'You can edit only your own text' });
      if (req.method === 'DELETE') { db.notes = db.notes.filter(item => item.id !== note.id); await saveDB(db); return sendJSON(res, 200, { message: 'Deleted' }); }
      const body = await parseJSON(req);
      if (body.text !== undefined) note.text = String(body.text).trim().slice(0, 1000) || note.text;
      if (body.x !== undefined) note.x = Number(body.x) || 0;
      if (body.y !== undefined) note.y = Number(body.y) || 0;
      if (body.width !== undefined) note.width = Math.max(40, Math.min(1200, Number(body.width) || 40));
      if (body.height !== undefined) note.height = Math.max(24, Math.min(800, Number(body.height) || 24));
      if (body.rotation !== undefined) note.rotation = Math.max(-360, Math.min(360, Number(body.rotation) || 0));
      note.updated_at = Date.now(); await saveDB(db); return sendJSON(res, 200, note);
    }
    const pointerStreamMatch = pathname.match(/^\/api\/maps\/(\d+)\/pointer\/stream$/);
    if (pointerStreamMatch && req.method === 'GET') {
      if (!currentUser) return sendJSON(res, 401, { message: 'Unauthenticated' });
      const mapId = Number(pointerStreamMatch[1]);
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'Access-Control-Allow-Origin': '*' });
      res.write(': connected\n\n');
      if (!pointerSubscribers.has(mapId)) pointerSubscribers.set(mapId, new Set());
      pointerSubscribers.get(mapId).add(res);
      const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 15000);
      req.on('close', () => { clearInterval(heartbeat); pointerSubscribers.get(mapId)?.delete(res); });
      return;
    }
    const pointerMatch = pathname.match(/^\/api\/maps\/(\d+)\/pointer$/);
    if (pointerMatch && (req.method === 'GET' || req.method === 'PUT')) {
      if (!currentUser) return sendJSON(res, 401, { message: 'Unauthenticated' });
      const map=db.maps.find(m=>m.id===Number(pointerMatch[1])); if(!map)return sendJSON(res,404,{message:'Map not found'});
      if(req.method==='GET')return sendJSON(res,200,livePointers.get(map.id)||map.pointer_state||null);
      const body=await parseJSON(req),account=db.users.find(item=>item.id===currentUser.id),pointer={x:Number(body.x)||0,y:Number(body.y)||0,user_id:currentUser.id,username:currentUser.username,colour:account?.personalisation?.pointer_colour||'#00e5ff',updated_at:Date.now()};livePointers.set(map.id,pointer);
      const event=`data: ${JSON.stringify(pointer)}\n\n`;for(const subscriber of pointerSubscribers.get(map.id)||[]){try{subscriber.write(event)}catch(error){pointerSubscribers.get(map.id)?.delete(subscriber)}}
      return sendJSON(res,200,pointer);
    }
    if (wallsMatch && req.method === 'POST') {
      const mapId = Number(wallsMatch[1]); const map = db.maps.find(m => m.id === mapId); const campaign = map && db.campaigns.find(c => c.id === map.campaign_id);
      if (!currentUser || !campaign || campaign.owner_id !== currentUser.id || !['dm','co_dm'].includes(currentUser.role)) return sendJSON(res, 403, { message: 'Forbidden' });
      const body = await parseJSON(req); const wall = { id: nextId(db.walls), map_id: mapId, x1:Number(body.x1)||0, y1:Number(body.y1)||0, x2:Number(body.x2)||0, y2:Number(body.y2)||0, type:body.type === 'door' ? 'door' : 'wall', open:Boolean(body.open) }; db.walls.push(wall); await saveDB(db); return sendJSON(res, 201, wall);
    }
    const wallsBulkMatch=pathname.match(/^\/api\/maps\/(\d+)\/walls\/bulk$/);
    if(wallsBulkMatch&&req.method==='POST'){
      const mapId=Number(wallsBulkMatch[1]),map=db.maps.find(item=>item.id===mapId),campaign=map&&db.campaigns.find(item=>item.id===map.campaign_id);if(!currentUser||!campaign||campaign.owner_id!==currentUser.id||!['dm','co_dm'].includes(currentUser.role))return sendJSON(res,403,{message:'Forbidden'});
      const body=await parseJSON(req),input=Array.isArray(body.walls)?body.walls.slice(0,600):[],created=input.map(item=>({id:0,map_id:mapId,x1:Number(item.x1)||0,y1:Number(item.y1)||0,x2:Number(item.x2)||0,y2:Number(item.y2)||0,type:item.type==='door'?'door':'wall',open:false})).filter(item=>Math.hypot(item.x2-item.x1,item.y2-item.y1)>=5);created.forEach(item=>{item.id=nextId(db.walls);db.walls.push(item)});await saveDB(db);return sendJSON(res,201,created);
    }
    const wallsAutoMatch = pathname.match(/^\/api\/maps\/(\d+)\/walls\/auto$/);
    if (wallsAutoMatch && req.method === 'POST') {
      const mapId = Number(wallsAutoMatch[1]), map = db.maps.find(item => item.id === mapId), campaign = map && db.campaigns.find(item => item.id === map.campaign_id);
      if (!currentUser || !map || !campaign || campaign.owner_id !== currentUser.id || !['dm','co_dm'].includes(currentUser.role)) return sendJSON(res, 403, { message: 'Forbidden' });
      if (map.type !== 'dungeon') return sendJSON(res, 400, { message: 'Auto-create walls is available for dungeon maps' });
      const body = await parseJSON(req);
      let candidates = await detectMapWalls(map);
      if (body.region && typeof body.region === 'object') {
        const left = Math.min(Number(body.region.x1) || 0, Number(body.region.x2) || 0);
        const right = Math.max(Number(body.region.x1) || 0, Number(body.region.x2) || 0);
        const top = Math.min(Number(body.region.y1) || 0, Number(body.region.y2) || 0);
        const bottom = Math.max(Number(body.region.y1) || 0, Number(body.region.y2) || 0);
        candidates = candidates.filter(wall => Math.max(wall.x1, wall.x2) >= left && Math.min(wall.x1, wall.x2) <= right && Math.max(wall.y1, wall.y2) >= top && Math.min(wall.y1, wall.y2) <= bottom);
      }
      if (!candidates.length) return sendJSON(res, 422, { message: 'No map boundaries were detected' });
      if (body.preview === true) return sendJSON(res, 200, candidates);
      if (body.replaceExisting === true) db.walls = db.walls.filter(item => item.map_id !== mapId);
      const created = candidates.map(candidate => ({ id: 0, map_id: mapId, ...candidate, open: false }));
      created.forEach(wall => { wall.id = nextId(db.walls); db.walls.push(wall); });
      await saveDB(db);
      return sendJSON(res, 201, created);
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
      broadcastToken(token.map_id,{type:'deleted',token_id:tokenId});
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
    const fogExploreMatch = pathname.match(/^\/api\/maps\/(\d+)\/fog\/explore$/);
    if (fogExploreMatch && req.method === 'POST') {
      const mapId = Number(fogExploreMatch[1]); const map = db.maps.find(item => item.id === mapId); const campaign = map && db.campaigns.find(item => item.id === map.campaign_id);
      if (!currentUser || !map || !campaign) return sendJSON(res, 404, { message: 'Map not found' });
      const body = await parseJSON(req); const token = db.tokens.find(item => item.id === Number(body.tokenId) && item.map_id === mapId); const isDM = ['dm','co_dm'].includes(currentUser.role) && campaign.owner_id === currentUser.id;
      if (!token || !token.owner_id || (token.owner_id !== currentUser.id && !isDM)) return sendJSON(res, 403, { message: 'Only player-owned tokens can explore' });
      const x=Number(body.x),y=Number(body.y),radius=((Math.max(0,Number(token.vision_range)||0))/5)*(map.grid_size||1);
      if(!Number.isFinite(x)||!Number.isFinite(y)||radius<=0)return sendJSON(res,400,{message:'A valid token position and vision radius are required'});
      const record = { id: nextId(db.fog), map_id: mapId, mode: 'reveal', source: 'exploration', token_id: token.id, shape: JSON.stringify({ type:'vision', x, y, radius }) }; db.fog.push(record);
      const exploration = db.fog.filter(item => item.map_id === mapId && item.source === 'exploration'); if (exploration.length > 1500) { const removeIds = new Set(exploration.slice(0, exploration.length - 1500).map(item => item.id)); db.fog = db.fog.filter(item => !removeIds.has(item.id)); }
      await saveDB(db); return sendJSON(res, 201, record);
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
      const state = map.initiative_state ? JSON.parse(map.initiative_state) : { order: [], scores: {}, current: 0, round: 1 };
      return sendJSON(res, 200, state);
    }
    const initRollMatch = pathname.match(/^\/api\/maps\/(\d+)\/initiative\/roll$/);
    if (initRollMatch && req.method === 'POST') {
      if (!currentUser) return sendJSON(res,401,{message:'Unauthenticated'});
      const mapId=parseInt(initRollMatch[1]),map=db.maps.find(m=>m.id===mapId);if(!map)return sendJSON(res,404,{message:'Map not found'});
      const body=await parseJSON(req),token=db.tokens.find(t=>t.id===Number(body.token_id)&&t.map_id===mapId);if(!token)return sendJSON(res,404,{message:'Token not found'});
      const isDM=currentUser.role==='dm'||currentUser.role==='co_dm';if(!isDM&&token.owner_id!==currentUser.id)return sendJSON(res,403,{message:'You can roll initiative only for your own token'});
      const total=Math.max(-20,Math.min(60,Math.floor(Number(body.total)||0)));token.initiative=total;
      const state=map.initiative_state?JSON.parse(map.initiative_state):{order:[],scores:{},current:0,round:1};state.scores={...(state.scores||{}),[token.id]:total};state.order=Object.keys(state.scores).map(Number).filter(id=>db.tokens.some(t=>t.id===id&&t.map_id===mapId)).sort((a,b)=>Number(state.scores[b])-Number(state.scores[a])||a-b);state.current=Math.min(Number(state.current)||0,Math.max(0,state.order.length-1));state.round=Number(state.round)||1;
      map.initiative_state=JSON.stringify(state);map.updated_at=Date.now();await saveDB(db);return sendJSON(res,200,state);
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
      const state = { order: body.order || [], scores: body.scores || {}, current: body.current || 0, round: body.round || 1 };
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
};

// Serialize read-modify-write requests so concurrent players cannot overwrite
// each other's changes or spend the same limited-use resource twice.
let mutationQueue = Promise.resolve();
const server = http.createServer((req, res) => {
  const run = () => handleRequest(req, res).catch(error => {
    console.error(error);
    if (!res.headersSent) sendJSON(res, 500, { message: 'Request failed' });
    else res.end();
  });
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    mutationQueue = mutationQueue.then(run, run);
  } else void run();
});

const PORT = process.env.PORT || 3000;
persistence.ensureReady().then(() => server.listen(PORT, () => {
  console.log('Server started on port', PORT);
  ensureLargeMapDisplayAssets().catch(err => console.error('Map display optimization failed', err));
})).catch(error => { console.error('VTT startup refused:', error.message); process.exitCode = 1; });

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  const closeStreams = setTimeout(() => server.closeAllConnections?.(), 10000);
  closeStreams.unref();
  server.close(async () => {
    try { await mutationQueue; await persistence.flush(); process.exit(0); }
    catch (error) { console.error('Final backup failed:', error.message); process.exit(1); }
  });
  server.closeIdleConnections?.();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

