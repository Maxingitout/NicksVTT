const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { S3Client, PutObjectCommand, GetObjectCommand, ListObjectsV2Command } = require('@aws-sdk/client-s3');

const BACKUP_FORMAT = 'nicks-vtt-backup-v1';
const REQUIRED_COLLECTIONS = ['users', 'campaigns', 'maps', 'tokens', 'fog', 'characters', 'walls', 'spawn_points', 'token_profiles', 'roll_logs', 'notes'];
const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
const timestamp = (date = new Date()) => date.toISOString().replace(/[:.]/g, '-');

function validateDatabase(db) {
  if (!db || typeof db !== 'object' || Array.isArray(db)) throw new Error('Database must be a JSON object');
  for (const key of REQUIRED_COLLECTIONS) if (!Array.isArray(db[key])) throw new Error(`Database collection ${key} is missing or invalid`);
  // Map entry points were introduced after the original database format. Keep
  // old local and R2 backups readable and migrate them when next saved.
  if (!Array.isArray(db.map_entries)) db.map_entries = [];
  return db;
}

function createR2Client(env = process.env) {
  const required = ['R2_ACCOUNT_ID', 'R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'];
  const missing = required.filter(name => !env[name]);
  if (missing.length) return { client: null, bucket: env.R2_BUCKET || '', missing };
  return {
    client: new S3Client({ requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED', region: 'auto', endpoint: `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`, credentials: { accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY } }),
    bucket: env.R2_BUCKET,
    missing: [],
  };
}

function createBackupEnvelope(snapshot, reason = 'automatic') {
  const db = validateDatabase(JSON.parse(snapshot));
  const canonical = JSON.stringify(db, null, 2);
  return {
    format: BACKUP_FORMAT,
    schema_version: 1,
    created_at: new Date().toISOString(),
    reason,
    checksum_sha256: sha256(canonical),
    byte_length: Buffer.byteLength(canonical),
    collections: Object.fromEntries(Object.entries(db).filter(([, value]) => Array.isArray(value)).map(([key, value]) => [key, value.length])),
    database: db,
  };
}

function verifyBackupEnvelope(envelope) {
  if (!envelope || envelope.format !== BACKUP_FORMAT) throw new Error('Unsupported VTT backup format');
  const db = validateDatabase(envelope.database);
  const canonical = JSON.stringify(db, null, 2);
  const checksum = sha256(canonical);
  if (checksum !== envelope.checksum_sha256) throw new Error('Backup checksum does not match its database');
  return { db, canonical, checksum };
}

async function streamToBuffer(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

function createPersistence(options) {
  const dataFile = options.dataFile;
  const dataDir = path.dirname(dataFile);
  const localBackupDir = path.join(dataDir, 'backups');
  const localBackupLimit = Math.max(5, Number(options.localBackupLimit || process.env.LOCAL_BACKUP_LIMIT || 50));
  const debounceMs = Math.max(1000, Number(options.debounceMs || process.env.R2_BACKUP_DEBOUNCE_MS || 5000));
  const prefix = String(options.prefix || process.env.R2_BACKUP_PREFIX || 'vtt-backups').replace(/^\/+|\/+$/g, '');
  const allowEmptyInit = String(process.env.ALLOW_EMPTY_DB_INIT || '').toLowerCase() === 'true';
  const r2 = options.r2 || createR2Client();
  const secret = options.encryptionKey || process.env.R2_BACKUP_ENCRYPTION_KEY || process.env.JWT_SECRET || '';
  const encryptionKey = secret.length >= 32 ? crypto.createHash('sha256').update(secret).digest() : null;
  function encode(envelope) {
    if (!encryptionKey) throw new Error('R2 backups require R2_BACKUP_ENCRYPTION_KEY (at least 32 characters); securely retain it for disaster recovery.');
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey, iv);
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(envelope), 'utf8'), cipher.final()]);
    return JSON.stringify({ format: 'nicks-vtt-encrypted-v1', iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') });
  }
  function decode(body) {
    const value = JSON.parse(body);
    if (value.format !== 'nicks-vtt-encrypted-v1') return value;
    if (!encryptionKey) throw new Error('The backup encryption key is required for recovery');
    const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey, Buffer.from(value.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(value.tag, 'base64'));
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(value.ciphertext, 'base64')), decipher.final()]).toString('utf8'));
  }
  let saveQueue = Promise.resolve();
  let remoteTimer = null;
  let pendingEnvelope = null;
  let remoteQueue = Promise.resolve();
  let lastRemoteStatus = { enabled: Boolean(r2.client), ok: null, saved_at: null, key: null, error: null };

  async function atomicWrite(filename, content) {
    await fsp.mkdir(path.dirname(filename), { recursive: true });
    const temporary = `${filename}.${process.pid}.${Date.now()}.tmp`;
    await fsp.writeFile(temporary, content, 'utf8');
    // Windows FlushFileBuffers requires a writable handle.
    const handle = await fsp.open(temporary, 'r+');
    try { await handle.sync(); } finally { await handle.close(); }
    await fsp.rename(temporary, filename);
  }

  async function pruneLocalBackups() {
    const entries = (await fsp.readdir(localBackupDir, { withFileTypes: true })).filter(entry => entry.isFile() && entry.name.endsWith('.json')).map(entry => entry.name).sort().reverse();
    await Promise.all(entries.slice(localBackupLimit).map(name => fsp.unlink(path.join(localBackupDir, name))));
  }

  async function saveLocalBackup(snapshot, reason) {
    await fsp.mkdir(localBackupDir, { recursive: true });
    const envelope = createBackupEnvelope(snapshot, reason);
    const filename = `${timestamp()}-${envelope.checksum_sha256.slice(0, 12)}.json`;
    await atomicWrite(path.join(localBackupDir, filename), JSON.stringify(envelope, null, 2));
    await pruneLocalBackups();
    return envelope;
  }

  async function uploadEnvelope(envelope) {
    if (!r2.client) return null;
    const body = Buffer.from(encode(envelope));
    const leaf = `${timestamp(new Date(envelope.created_at))}-${envelope.checksum_sha256.slice(0, 12)}.json`;
    const key = `${prefix}/database/snapshots/${leaf}`;
    await r2.client.send(new PutObjectCommand({ Bucket: r2.bucket, Key: key, Body: body, ContentLength: body.length }));
    await r2.client.send(new PutObjectCommand({ Bucket: r2.bucket, Key: `${prefix}/database/latest.json`, Body: body, ContentLength: body.length }));
    lastRemoteStatus = { enabled: true, ok: true, saved_at: envelope.created_at, key, error: null };
    return key;
  }

  function scheduleRemote(delay = debounceMs) {
    if (remoteTimer) return;
    remoteTimer = setTimeout(() => {
      const next = pendingEnvelope;
      pendingEnvelope = null;
      remoteTimer = null;
      remoteQueue = remoteQueue.catch(() => {}).then(() => uploadEnvelope(next)).catch(error => {
        if (!pendingEnvelope) pendingEnvelope = next;
        lastRemoteStatus = { enabled: true, ok: false, saved_at: null, key: null, error: error.message };
        console.error('R2 database backup failed:', error.message);
        scheduleRemote(30000);
      });
    }, delay);
  }

  function queueRemote(envelope) {
    if (!r2.client) return;
    pendingEnvelope = envelope;
    scheduleRemote();
  }

  function save(db, reason = 'state-change') {
    const snapshot = JSON.stringify(validateDatabase(db), null, 2);
    const operation = saveQueue.then(async () => {
      if (fs.existsSync(dataFile)) await saveLocalBackup(await fsp.readFile(dataFile, 'utf8'), `before-${reason}`);
      await atomicWrite(dataFile, snapshot);
      queueRemote(createBackupEnvelope(snapshot, reason));
    });
    saveQueue = operation.catch(() => {});
    return operation;
  }

  async function getObject(key) {
    if (!r2.client) throw new Error(`R2 is not configured (${r2.missing.join(', ') || 'credentials unavailable'})`);
    const object = await r2.client.send(new GetObjectCommand({ Bucket: r2.bucket, Key: key }));
    return streamToBuffer(object.Body);
  }

  async function getBackup(key = `${prefix}/database/latest.json`) {
    const envelope = decode((await getObject(key)).toString('utf8'));
    return { key, envelope, ...verifyBackupEnvelope(envelope) };
  }

  async function listBackups(limit = 100) {
    if (!r2.client) throw new Error(`R2 is not configured (${r2.missing.join(', ') || 'credentials unavailable'})`);
    const contents = [];
    let ContinuationToken;
    do {
      const page = await r2.client.send(new ListObjectsV2Command({ Bucket: r2.bucket, Prefix: `${prefix}/database/snapshots/`, MaxKeys: 1000, ContinuationToken }));
      contents.push(...(page.Contents || []));
      ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (ContinuationToken);
    return contents.map(item => ({ key: item.Key, size: item.Size, last_modified: item.LastModified })).sort((a, b) => String(b.key).localeCompare(String(a.key))).slice(0, limit);
  }

  async function restore(key, reason = 'manual-restore') {
    const backup = await getBackup(key);
    if (fs.existsSync(dataFile)) {
      const original = await fsp.readFile(dataFile, 'utf8');
      try { validateDatabase(JSON.parse(original)); }
      catch {
        await atomicWrite(path.join(dataDir, 'corrupt', `${timestamp()}.json`), original);
        await atomicWrite(dataFile, backup.canonical);
        return backup;
      }
      await saveLocalBackup(original, `before-${reason}`);
    }
    await atomicWrite(dataFile, backup.canonical);
    return backup;
  }

  async function ensureReady() {
    if (r2.client && !encryptionKey) throw new Error('Configure and retain R2_BACKUP_ENCRYPTION_KEY before starting the VTT');
    await fsp.mkdir(dataDir, { recursive: true });
    let localError = null;
    if (fs.existsSync(dataFile)) {
      try {
        validateDatabase(JSON.parse(await fsp.readFile(dataFile, 'utf8')));
        return { source: 'local' };
      } catch (error) { localError = error; }
    }
    if (r2.client) {
      try {
        const restored = await restore(`${prefix}/database/latest.json`, 'automatic-recovery');
        console.log(`Recovered database from R2 backup ${restored.key}`);
        return { source: 'r2', key: restored.key };
      } catch (error) {
        if (localError || !allowEmptyInit) throw new Error(`Local database is missing or invalid and R2 recovery failed: ${error.message}. Refusing to create an empty database.`);
      }
    }
    if (localError || !allowEmptyInit) throw new Error('Local database is missing or invalid. Refusing to create an empty database. Restore a backup or set ALLOW_EMPTY_DB_INIT=true for a deliberate first-time initialization.');
    return { source: 'empty' };
  }

  async function flush() {
    await saveQueue;
    await remoteQueue.catch(() => {});
    if (remoteTimer) {
      clearTimeout(remoteTimer);
      remoteTimer = null;
      const next = pendingEnvelope;
      pendingEnvelope = null;
      if (next) remoteQueue = remoteQueue.catch(() => {}).then(() => uploadEnvelope(next)).catch(error => {
        pendingEnvelope = pendingEnvelope || next;
        lastRemoteStatus = { ...lastRemoteStatus, ok: false, error: error.message };
        throw error;
      });
    }
    else if (pendingEnvelope) {
      const next = pendingEnvelope;
      pendingEnvelope = null;
      remoteQueue = uploadEnvelope(next).catch(error => { pendingEnvelope = next; throw error; });
    }
    await remoteQueue;
    if (lastRemoteStatus.ok === false) throw new Error(lastRemoteStatus.error);
  }

  return { save, flush, ensureReady, getObject, getBackup, listBackups, restore, status: () => ({ ...lastRemoteStatus, prefix, bucket: r2.bucket || null }) };
}

module.exports = { BACKUP_FORMAT, createPersistence, createR2Client, createBackupEnvelope, verifyBackupEnvelope, validateDatabase };



