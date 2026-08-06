import { requireRole } from '../middleware/auth.js';

export function registerInitiativeRoutes(app, db, io) {
  // Get initiative state
  app.get('/api/maps/:id/initiative', async (req, res) => {
    try {
      const mapId = parseInt(req.params.id, 10);
      const map = await db.get('SELECT * FROM maps WHERE id = ?', mapId);
      if (!map) {
        return res.status(404).json({ message: 'Map not found' });
      }
      const state = map.initiative_state ? JSON.parse(map.initiative_state) : { order: [], current: 0, round: 1 };
      return res.json(state);
    } catch (err) {
      console.error(err);
      return res.status(500).json({ message: 'Server error' });
    }
  });

  // Update initiative state
  app.post('/api/maps/:id/initiative', requireRole(['dm', 'co_dm']), async (req, res) => {
    try {
      const mapId = parseInt(req.params.id, 10);
      const { order, current, round } = req.body;
      const map = await db.get('SELECT * FROM maps WHERE id = ?', mapId);
      if (!map) {
        return res.status(404).json({ message: 'Map not found' });
      }
      // Save JSON string
      const state = JSON.stringify({ order: order || [], current: current || 0, round: round || 1 });
      await db.run('UPDATE maps SET initiative_state = ?, updated_at = ? WHERE id = ?', state, Math.floor(Date.now() / 1000), mapId);
      // Broadcast
      io.to(`map_${mapId}`).emit('initiative:update', JSON.parse(state));
      return res.json({ message: 'Updated' });
    } catch (err) {
      console.error(err);
      return res.status(500).json({ message: 'Server error' });
    }
  });
}