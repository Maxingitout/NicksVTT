import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { requireRole } from '../middleware/auth.js';
import { promisify } from 'util';
import sizeOf from 'image-size';

// Configure multer for map uploads
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(process.cwd(), 'data', 'uploads');
// Ensure upload dir exists
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, UPLOAD_DIR);
  },
  filename: function (req, file, cb) {
    // Generate unique filename
    const ext = path.extname(file.originalname);
    const basename = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9_-]/g, '');
    const timestamp = Date.now();
    cb(null, `${basename}-${timestamp}${ext}`);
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

const upload = multer({ storage, fileFilter, limits: { fileSize: 50 * 1024 * 1024 } });

export function registerMapRoutes(app, db) {
  // Upload a map
  app.post('/api/maps/upload', requireRole(['dm', 'co_dm']), upload.single('file'), async (req, res) => {
    try {
      const { campaignId, name, type, gridSize } = req.body;
      if (!campaignId || !name || !type || !gridSize) {
        return res.status(400).json({ message: 'campaignId, name, type and gridSize are required' });
      }
      const campaign = await db.get('SELECT * FROM campaigns WHERE id = ?', parseInt(campaignId, 10));
      if (!campaign) {
        return res.status(404).json({ message: 'Campaign not found' });
      }
      // Only owner can upload
      if (campaign.owner_id !== req.user.id) {
        return res.status(403).json({ message: 'Not campaign owner' });
      }
      const file = req.file;
      if (!file) {
        return res.status(400).json({ message: 'File upload required' });
      }
      // Determine image dimensions
      const dims = sizeOf(file.path);
      const now = Math.floor(Date.now() / 1000);
      const result = await db.run(
        'INSERT INTO maps (campaign_id, name, filename, type, width, height, grid_size, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        parseInt(campaignId, 10),
        name,
        file.filename,
        type,
        dims.width,
        dims.height,
        parseInt(gridSize, 10),
        now,
        now
      );
      return res.status(201).json({ id: result.lastID, name, type, width: dims.width, height: dims.height, gridSize: parseInt(gridSize, 10) });
    } catch (err) {
      console.error(err);
      return res.status(500).json({ message: err.message || 'Server error' });
    }
  });

  // List maps for a campaign
  app.get('/api/campaigns/:id/maps', async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      const campaign = await db.get('SELECT * FROM campaigns WHERE id = ?', id);
      if (!campaign) {
        return res.status(404).json({ message: 'Campaign not found' });
      }
      const maps = await db.all('SELECT * FROM maps WHERE campaign_id = ?', id);
      return res.json(maps);
    } catch (err) {
      console.error(err);
      return res.status(500).json({ message: 'Server error' });
    }
  });

  // Get map metadata
  app.get('/api/maps/:id', async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      const map = await db.get('SELECT * FROM maps WHERE id = ?', id);
      if (!map) {
        return res.status(404).json({ message: 'Map not found' });
      }
      return res.json(map);
    } catch (err) {
      console.error(err);
      return res.status(500).json({ message: 'Server error' });
    }
  });

  // Serve map image
  app.get('/api/maps/:id/image', async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      const map = await db.get('SELECT * FROM maps WHERE id = ?', id);
      if (!map) {
        return res.status(404).json({ message: 'Map not found' });
      }
      const filePath = path.join(UPLOAD_DIR, map.filename);
      if (!fs.existsSync(filePath)) {
        return res.status(404).json({ message: 'Image file missing' });
      }
      return res.sendFile(filePath);
    } catch (err) {
      console.error(err);
      return res.status(500).json({ message: 'Server error' });
    }
  });

  // Update map metadata
  app.put('/api/maps/:id', requireRole(['dm', 'co_dm']), async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      const { name, gridSize } = req.body;
      const map = await db.get('SELECT * FROM maps WHERE id = ?', id);
      if (!map) {
        return res.status(404).json({ message: 'Map not found' });
      }
      // Ensure the user is the campaign owner
      const campaign = await db.get('SELECT * FROM campaigns WHERE id = ?', map.campaign_id);
      if (campaign.owner_id !== req.user.id) {
        return res.status(403).json({ message: 'Not campaign owner' });
      }
      const now = Math.floor(Date.now() / 1000);
      await db.run(
        'UPDATE maps SET name = COALESCE(?, name), grid_size = COALESCE(?, grid_size), updated_at = ? WHERE id = ?',
        name,
        gridSize ? parseInt(gridSize, 10) : null,
        now,
        id
      );
      const updated = await db.get('SELECT * FROM maps WHERE id = ?', id);
      return res.json(updated);
    } catch (err) {
      console.error(err);
      return res.status(500).json({ message: 'Server error' });
    }
  });

  // Delete map
  app.delete('/api/maps/:id', requireRole(['dm', 'co_dm']), async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      const map = await db.get('SELECT * FROM maps WHERE id = ?', id);
      if (!map) {
        return res.status(404).json({ message: 'Map not found' });
      }
      const campaign = await db.get('SELECT * FROM campaigns WHERE id = ?', map.campaign_id);
      if (campaign.owner_id !== req.user.id) {
        return res.status(403).json({ message: 'Not campaign owner' });
      }
      // Delete associated files
      const filePath = path.join(UPLOAD_DIR, map.filename);
      try {
        fs.unlinkSync(filePath);
      } catch (e) {
        // ignore if missing
      }
      await db.run('DELETE FROM maps WHERE id = ?', id);
      return res.json({ message: 'Deleted' });
    } catch (err) {
      console.error(err);
      return res.status(500).json({ message: 'Server error' });
    }
  });
}