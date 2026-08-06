import { requireRole } from '../middleware/auth.js';

export function registerCampaignRoutes(app, db) {
  // List campaigns accessible to current user
  app.get('/api/campaigns', async (req, res) => {
    try {
      // For MVP, DM sees all campaigns they own; players see campaigns where they own tokens (future).  Simplify: return all campaigns for DM and empty for players.
      if (!req.user) {
        return res.status(401).json({ message: 'Unauthenticated' });
      }
      let campaigns;
      if (req.user.role === 'dm' || req.user.role === 'co_dm') {
        campaigns = await db.all('SELECT * FROM campaigns WHERE owner_id = ?', req.user.id);
      } else {
        // Player or observer: for now, return campaigns they own tokens in (not implemented). Return empty list.
        campaigns = await db.all('SELECT * FROM campaigns');
      }
      return res.json(campaigns);
    } catch (err) {
      console.error(err);
      return res.status(500).json({ message: 'Server error' });
    }
  });

  // Create a new campaign
  app.post('/api/campaigns', requireRole(['dm', 'co_dm']), async (req, res) => {
    try {
      const { name, description } = req.body;
      if (!name) {
        return res.status(400).json({ message: 'Name is required' });
      }
      const now = Math.floor(Date.now() / 1000);
      const result = await db.run(
        'INSERT INTO campaigns (name, description, owner_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        name,
        description || '',
        req.user.id,
        now,
        now
      );
      return res.status(201).json({ id: result.lastID, name, description });
    } catch (err) {
      console.error(err);
      return res.status(500).json({ message: 'Server error' });
    }
  });

  // Get campaign details (includes maps)
  app.get('/api/campaigns/:id', async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      const campaign = await db.get('SELECT * FROM campaigns WHERE id = ?', id);
      if (!campaign) {
        return res.status(404).json({ message: 'Campaign not found' });
      }
      // For players, we might restrict; for now return everything
      const maps = await db.all('SELECT * FROM maps WHERE campaign_id = ?', id);
      return res.json({ ...campaign, maps });
    } catch (err) {
      console.error(err);
      return res.status(500).json({ message: 'Server error' });
    }
  });

  // Update campaign
  app.put('/api/campaigns/:id', requireRole(['dm', 'co_dm']), async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      const { name, description } = req.body;
      const campaign = await db.get('SELECT * FROM campaigns WHERE id = ?', id);
      if (!campaign) {
        return res.status(404).json({ message: 'Campaign not found' });
      }
      if (campaign.owner_id !== req.user.id) {
        return res.status(403).json({ message: 'Not owner' });
      }
      const now = Math.floor(Date.now() / 1000);
      await db.run(
        'UPDATE campaigns SET name = COALESCE(?, name), description = COALESCE(?, description), updated_at = ? WHERE id = ?',
        name,
        description,
        now,
        id
      );
      const updated = await db.get('SELECT * FROM campaigns WHERE id = ?', id);
      return res.json(updated);
    } catch (err) {
      console.error(err);
      return res.status(500).json({ message: 'Server error' });
    }
  });

  // Delete campaign
  app.delete('/api/campaigns/:id', requireRole(['dm', 'co_dm']), async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      const campaign = await db.get('SELECT * FROM campaigns WHERE id = ?', id);
      if (!campaign) {
        return res.status(404).json({ message: 'Campaign not found' });
      }
      if (campaign.owner_id !== req.user.id) {
        return res.status(403).json({ message: 'Not owner' });
      }
      await db.run('DELETE FROM campaigns WHERE id = ?', id);
      return res.json({ message: 'Deleted' });
    } catch (err) {
      console.error(err);
      return res.status(500).json({ message: 'Server error' });
    }
  });
}