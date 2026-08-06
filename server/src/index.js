import express from 'express';
import http from 'http';
import cors from 'cors';
import bodyParser from 'body-parser';
import { Server as SocketIOServer } from 'socket.io';
import { init as initDB } from './db.js';
import { authenticateJWT } from './middleware/auth.js';
import { registerRoutes as registerAuth } from './routes/auth.js';
import { registerCampaignRoutes } from './routes/campaigns.js';
import { registerMapRoutes } from './routes/maps.js';
import { registerTokenRoutes } from './routes/tokens.js';
import { registerFogRoutes } from './routes/fog.js';
import { registerInitiativeRoutes } from './routes/initiative.js';
import jwt from 'jsonwebtoken';

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'changeme-secret';

async function start() {
  const db = await initDB();
  const app = express();
  const server = http.createServer(app);
  const io = new SocketIOServer(server, {
    cors: {
      origin: '*',
      methods: ['GET', 'POST']
    }
  });

  app.use(cors());
  app.use(bodyParser.json());
  app.use(bodyParser.urlencoded({ extended: true }));
  // Attach current user via JWT on API routes (except login/register)
  app.use((req, res, next) => {
    // Skip authentication for login/register
    if (req.path.startsWith('/api/login') || req.path.startsWith('/api/register')) {
      return next();
    }
    // Extract token
    const authHeader = req.headers['authorization'];
    if (!authHeader) {
      return next();
    }
    const token = authHeader.split(' ')[1];
    if (!token) {
      return next();
    }
    jwt.verify(token, JWT_SECRET, (err, user) => {
      if (!err) {
        req.user = user;
      }
      return next();
    });
  });

  // Serve uploaded files statically under /uploads
  import fs from 'fs';
  import path from 'path';
  const uploadDir = process.env.UPLOAD_DIR || path.join(process.cwd(), 'data', 'uploads');
  if (fs.existsSync(uploadDir)) {
    app.use('/uploads', express.static(uploadDir));
  }

  // Register API routes
  registerAuth(app, db);
  registerCampaignRoutes(app, db);
  registerMapRoutes(app, db);
  registerTokenRoutes(app, db, io);
  registerFogRoutes(app, db, io);
  registerInitiativeRoutes(app, db, io);

  // Socket.IO authentication middleware
  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token) {
      return next(new Error('Authentication error'));
    }
    jwt.verify(token, JWT_SECRET, (err, user) => {
      if (err) return next(new Error('Authentication error'));
      socket.user = user;
      next();
    });
  });

  io.on('connection', async socket => {
    // join map room
    socket.on('joinMap', async ({ mapId }) => {
      const room = `map_${mapId}`;
      socket.join(room);
      // Send initial tokens, fog and initiative
      const tokens = await db.all('SELECT * FROM tokens WHERE map_id = ?', mapId);
      // Filter for player roles
      let filteredTokens = tokens;
      if (socket.user.role === 'player' || socket.user.role === 'observer') {
        filteredTokens = tokens.filter(t => t.visible === 1 || t.owner_id === socket.user.id);
      }
      socket.emit('initial:tokens', filteredTokens);
      const fog = await db.all('SELECT * FROM fog WHERE map_id = ?', mapId);
      socket.emit('initial:fog', fog);
      const map = await db.get('SELECT * FROM maps WHERE id = ?', mapId);
      const initiativeState = map.initiative_state ? JSON.parse(map.initiative_state) : { order: [], current: 0, round: 1 };
      socket.emit('initial:initiative', initiativeState);
    });

    // Move token (only owner or DM)
    socket.on('moveToken', async ({ id, x, y }) => {
      const token = await db.get('SELECT * FROM tokens WHERE id = ?', id);
      if (!token) return;
      const map = await db.get('SELECT * FROM maps WHERE id = ?', token.map_id);
      const campaign = await db.get('SELECT * FROM campaigns WHERE id = ?', map.campaign_id);
      const isOwner = token.owner_id === socket.user.id;
      const isDM = (socket.user.role === 'dm' || socket.user.role === 'co_dm') && campaign.owner_id === socket.user.id;
      if (!isOwner && !isDM) return;
      await db.run('UPDATE tokens SET x = ?, y = ? WHERE id = ?', x, y, id);
      const updated = await db.get('SELECT * FROM tokens WHERE id = ?', id);
      io.to(`map_${token.map_id}`).emit('token:updated', updated);
    });

    // Reveal fog shape
    socket.on('fog:reveal', async ({ mapId, shape }) => {
      // Only DM/co_dm
      if (socket.user.role !== 'dm' && socket.user.role !== 'co_dm') return;
      const map = await db.get('SELECT * FROM maps WHERE id = ?', mapId);
      if (!map) return;
      const campaign = await db.get('SELECT * FROM campaigns WHERE id = ?', map.campaign_id);
      if (campaign.owner_id !== socket.user.id) return;
      const result = await db.run('INSERT INTO fog (map_id, shape) VALUES (?, ?)', mapId, JSON.stringify(shape));
      const id = result.lastID;
      const record = await db.get('SELECT * FROM fog WHERE id = ?', id);
      io.to(`map_${mapId}`).emit('fog:added', record);
    });

    socket.on('fog:hide', async ({ mapId, id }) => {
      if (socket.user.role !== 'dm' && socket.user.role !== 'co_dm') return;
      const map = await db.get('SELECT * FROM maps WHERE id = ?', mapId);
      if (!map) return;
      const campaign = await db.get('SELECT * FROM campaigns WHERE id = ?', map.campaign_id);
      if (campaign.owner_id !== socket.user.id) return;
      const record = await db.get('SELECT * FROM fog WHERE id = ?', id);
      if (!record) return;
      await db.run('DELETE FROM fog WHERE id = ?', id);
      io.to(`map_${mapId}`).emit('fog:removed', { id });
    });

    socket.on('initiative:update', async ({ mapId, state }) => {
      if (socket.user.role !== 'dm' && socket.user.role !== 'co_dm') return;
      const map = await db.get('SELECT * FROM maps WHERE id = ?', mapId);
      if (!map) return;
      const campaign = await db.get('SELECT * FROM campaigns WHERE id = ?', map.campaign_id);
      if (campaign.owner_id !== socket.user.id) return;
      const serialized = JSON.stringify(state);
      await db.run('UPDATE maps SET initiative_state = ?, updated_at = ? WHERE id = ?', serialized, Math.floor(Date.now()/1000), mapId);
      io.to(`map_${mapId}`).emit('initiative:update', state);
    });
  });

  server.listen(PORT, () => {
    console.log(`Server listening on port ${PORT}`);
  });
}

start().catch(err => {
  console.error(err);
});