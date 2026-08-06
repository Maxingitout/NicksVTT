import { requireRole } from '../middleware/auth.js';

export function registerFogRoutes(app, db, io) {
  // Get fog shapes for a map
  app.get('/api/maps/:id/fog', async (req, res) => {
    try {
      const mapId = parseInt(req.params.id, 10);
      const shapes = await db.all('SELECT * FROM fog WHERE map_id = ?', mapId);
      return res.json(shapes);
    } catch (err) {
      console.error(err);
      return res.status(500).json({ message: 'Server error' });
    }
  });

  // Reveal: add fog shape
  app.post('/api/maps/:id/fog/reveal', requireRole(['dm', 'co_dm']), async (req, res) => {
    try {
      const mapId = parseInt(req.params.id, 10);
      const { shape } = req.body;
      if (!shape) {
        return res.status(400).json({ message: 'Shape is required' });
      }
      // Ensure map exists
      const map = await db.get('SELECT * FROM maps WHERE id = ?', mapId);
      if (!map) {
        return res.status(404).json({ message: 'Map not found' });
      }
      // Insert shape as JSON string
      const result = await db.run('INSERT INTO fog (map_id, shape) VALUES (?, ?)', mapId, JSON.stringify(shape));
      const id = result.lastID;
      const record = await db.get('SELECT * FROM fog WHERE id = ?', id);
      // Broadcast addition
      io.to(`map_${mapId}`).emit('fog:added', record);
      return res.status(201).json(record);
    } catch (err) {
      console.error(err);
      return res.status(500).json({ message: 'Server error' });
    }
  });

  // Hide: remove fog shape
  app.post('/api/maps/:id/fog/hide', requireRole(['dm', 'co_dm']), async (req, res) => {
    try {
      const mapId = parseInt(req.params.id, 10);
      const { id } = req.body;
      if (!id) {
        return res.status(400).json({ message: 'Shape id required' });
      }
      const record = await db.get('SELECT * FROM fog WHERE id = ?', id);
      if (!record) {
        return res.status(404).json({ message: 'Fog shape not found' });
      }
      await db.run('DELETE FROM fog WHERE id = ?', id);
      io.to(`map_${mapId}`).emit('fog:removed', { id });
      return res.json({ message: 'Removed' });
    } catch (err) {
      console.error(err);
      return res.status(500).json({ message: 'Server error' });
    }
  });
}