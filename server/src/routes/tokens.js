import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { requireRole } from '../middleware/auth.js';

const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(process.cwd(), 'data', 'uploads');
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}
// Multer for token images
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, UPLOAD_DIR);
  },
  filename: function (req, file, cb) {
    const ext = path.extname(file.originalname);
    const basename = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9_-]/g, '');
    const timestamp = Date.now();
    cb(null, `${basename}-token-${timestamp}${ext}`);
  }
});
const allowedTypes = ['image/png', 'image/jpeg', 'image/webp'];
function fileFilter(req, file, cb) {
  if (allowedTypes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error('Invalid file type'));
  }
}
const upload = multer({ storage, fileFilter, limits: { fileSize: 20 * 1024 * 1024 } });

export function registerTokenRoutes(app, db, io) {
  // List tokens for a map
  app.get('/api/maps/:id/tokens', async (req, res) => {
    try {
      const mapId = parseInt(req.params.id, 10);
      const map = await db.get('SELECT * FROM maps WHERE id = ?', mapId);
      if (!map) {
        return res.status(404).json({ message: 'Map not found' });
      }
      let tokens = await db.all('SELECT * FROM tokens WHERE map_id = ?', mapId);
      // Filter tokens for players: only visible ones
      if (req.user && (req.user.role === 'player' || req.user.role === 'observer')) {
        tokens = tokens.filter(t => t.visible === 1 || t.owner_id === req.user.id);
      }
      return res.json(tokens);
    } catch (err) {
      console.error(err);
      return res.status(500).json({ message: 'Server error' });
    }
  });

  // Create token
  app.post('/api/maps/:id/tokens', requireRole(['dm', 'co_dm', 'player']), upload.single('image'), async (req, res) => {
    try {
      const mapId = parseInt(req.params.id, 10);
      const map = await db.get('SELECT * FROM maps WHERE id = ?', mapId);
      if (!map) {
        return res.status(404).json({ message: 'Map not found' });
      }
      // Parse fields
      const {
        name,
        x,
        y,
        size,
        rotation,
        hp,
        ac,
        initiative,
        notes,
        conditions,
        ownerId,
        visible
      } = req.body;
      if (!name) {
        return res.status(400).json({ message: 'Name is required' });
      }
      const file = req.file;
      let imageFilename = null;
      if (file) {
        imageFilename = file.filename;
      }
      // Determine owner: DM/co_dm can assign ownerId; players automatically own their tokens
      let owner_id = null;
      if (req.user.role === 'player') {
        owner_id = req.user.id;
      } else if (ownerId) {
        owner_id = parseInt(ownerId, 10);
      }
      const now = Math.floor(Date.now() / 1000);
      const result = await db.run(
        `INSERT INTO tokens (map_id, owner_id, name, image, x, y, size, rotation, hp, ac, initiative, notes, conditions, visible)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        mapId,
        owner_id,
        name,
        imageFilename,
        parseFloat(x || 0),
        parseFloat(y || 0),
        parseFloat(size || map.grid_size || 50),
        parseFloat(rotation || 0),
        hp ? parseInt(hp, 10) : null,
        ac ? parseInt(ac, 10) : null,
        initiative ? parseInt(initiative, 10) : null,
        notes || '',
        conditions || '[]',
        visible !== undefined ? (visible ? 1 : 0) : 1
      );
      const newId = result.lastID;
      const token = await db.get('SELECT * FROM tokens WHERE id = ?', newId);
      // Broadcast via socket
      io.to(`map_${mapId}`).emit('token:added', token);
      return res.status(201).json(token);
    } catch (err) {
      console.error(err);
      return res.status(500).json({ message: err.message || 'Server error' });
    }
  });

  // Update token
  app.put('/api/tokens/:id', async (req, res) => {
    try {
      const tokenId = parseInt(req.params.id, 10);
      const token = await db.get('SELECT * FROM tokens WHERE id = ?', tokenId);
      if (!token) {
        return res.status(404).json({ message: 'Token not found' });
      }
      // Only owner or DM can edit
      const map = await db.get('SELECT * FROM maps WHERE id = ?', token.map_id);
      const campaign = await db.get('SELECT * FROM campaigns WHERE id = ?', map.campaign_id);
      const isOwner = token.owner_id && req.user && token.owner_id === req.user.id;
      const isDM = req.user && (req.user.role === 'dm' || req.user.role === 'co_dm') && campaign.owner_id === req.user.id;
      if (!isOwner && !isDM) {
        return res.status(403).json({ message: 'Forbidden' });
      }
      const fields = req.body;
      // Build dynamic update query
      const columns = [];
      const values = [];
      for (const key of ['name', 'x', 'y', 'size', 'rotation', 'hp', 'ac', 'initiative', 'notes', 'conditions', 'visible']) {
        if (fields[key] !== undefined) {
          columns.push(`${key} = ?`);
          if (key === 'visible') {
            values.push(fields[key] ? 1 : 0);
          } else {
            values.push(fields[key]);
          }
        }
      }
      if (columns.length === 0) {
        return res.status(400).json({ message: 'No fields to update' });
      }
      values.push(tokenId);
      await db.run(`UPDATE tokens SET ${columns.join(', ')} WHERE id = ?`, values);
      const updated = await db.get('SELECT * FROM tokens WHERE id = ?', tokenId);
      // Broadcast update
      io.to(`map_${token.map_id}`).emit('token:updated', updated);
      return res.json(updated);
    } catch (err) {
      console.error(err);
      return res.status(500).json({ message: err.message || 'Server error' });
    }
  });

  // Delete token
  app.delete('/api/tokens/:id', async (req, res) => {
    try {
      const tokenId = parseInt(req.params.id, 10);
      const token = await db.get('SELECT * FROM tokens WHERE id = ?', tokenId);
      if (!token) {
        return res.status(404).json({ message: 'Token not found' });
      }
      const map = await db.get('SELECT * FROM maps WHERE id = ?', token.map_id);
      const campaign = await db.get('SELECT * FROM campaigns WHERE id = ?', map.campaign_id);
      const isOwner = token.owner_id && req.user && token.owner_id === req.user.id;
      const isDM = req.user && (req.user.role === 'dm' || req.user.role === 'co_dm') && campaign.owner_id === req.user.id;
      if (!isOwner && !isDM) {
        return res.status(403).json({ message: 'Forbidden' });
      }
      await db.run('DELETE FROM tokens WHERE id = ?', tokenId);
      // Broadcast deletion
      io.to(`map_${token.map_id}`).emit('token:removed', { id: tokenId });
      return res.json({ message: 'Deleted' });
    } catch (err) {
      console.error(err);
      return res.status(500).json({ message: err.message || 'Server error' });
    }
  });
}