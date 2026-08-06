import { generateToken, hashPassword, comparePassword } from '../middleware/auth.js';

export function registerRoutes(app, db) {
  // Register a new user
  app.post('/api/register', async (req, res) => {
    try {
      const { username, password, role } = req.body;
      if (!username || !password) {
        return res.status(400).json({ message: 'Username and password are required' });
      }
      // If role not provided, default to player
      const userRole = role || 'player';
      // Check if user exists
      const existing = await db.get('SELECT * FROM users WHERE username = ?', username);
      if (existing) {
        return res.status(409).json({ message: 'Username already exists' });
      }
      const passwordHash = await hashPassword(password);
      const now = Math.floor(Date.now() / 1000);
      const result = await db.run(
        'INSERT INTO users (username, password, role, created_at) VALUES (?, ?, ?, ?)',
        username,
        passwordHash,
        userRole,
        now
      );
      const newId = result.lastID;
      return res.status(201).json({ id: newId, username, role: userRole });
    } catch (err) {
      console.error(err);
      return res.status(500).json({ message: 'Server error' });
    }
  });

  // Login
  app.post('/api/login', async (req, res) => {
    try {
      const { username, password } = req.body;
      if (!username || !password) {
        return res.status(400).json({ message: 'Username and password are required' });
      }
      const user = await db.get('SELECT * FROM users WHERE username = ?', username);
      if (!user) {
        return res.status(401).json({ message: 'Invalid credentials' });
      }
      const match = await comparePassword(password, user.password);
      if (!match) {
        return res.status(401).json({ message: 'Invalid credentials' });
      }
      const token = generateToken(user);
      return res.json({ token, expiresIn: '8h', username: user.username, role: user.role });
    } catch (err) {
      console.error(err);
      return res.status(500).json({ message: 'Server error' });
    }
  });

  // Get current user
  app.get('/api/me', (req, res) => {
    if (!req.user) {
      return res.status(401).json({ message: 'Unauthenticated' });
    }
    return res.json({ id: req.user.id, username: req.user.username, role: req.user.role });
  });
}