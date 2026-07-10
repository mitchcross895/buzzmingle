require('dotenv').config();

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const http = require('http');
const multer = require('multer');
const QRCode = require('qrcode');
const { Server } = require('socket.io');

const { sessionMiddleware, requireAdmin } = require('./auth');
const questions = require('./questions');
const players = require('./players');
const gameEngine = require('./gameEngine');

const PORT = process.env.PORT || 3000;
const PUBLIC_URL = (process.env.PUBLIC_URL || `http://localhost:${PORT}`).replace(/\/$/, '');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.disable('x-powered-by');
app.use(express.json());
app.use(sessionMiddleware);
io.engine.use(sessionMiddleware);

const uploadsDir = path.join(__dirname, '..', 'uploads', 'questions');
fs.mkdirSync(uploadsDir, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: uploadsDir,
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, `${crypto.randomUUID()}${ext}`);
    },
  }),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = ['.jpg', '.jpeg', '.png', '.gif', '.webp'].includes(path.extname(file.originalname).toLowerCase());
    cb(ok ? null : new Error('Unsupported image type'), ok);
  },
});

app.use('/uploads', express.static(path.join(__dirname, '..', 'uploads')));
app.use('/play', express.static(path.join(__dirname, '..', 'public', 'play')));
app.use('/display', express.static(path.join(__dirname, '..', 'public', 'display')));
app.use('/admin', express.static(path.join(__dirname, '..', 'public', 'admin')));
app.use('/shared', express.static(path.join(__dirname, '..', 'public', 'shared')));

app.get('/', (req, res) => res.redirect('/display'));

// ---- Public info ----

app.get('/api/join-info', (req, res) => {
  res.json({ joinUrl: `${PUBLIC_URL}/play` });
});

app.get('/api/qr.png', async (req, res) => {
  try {
    const buffer = await QRCode.toBuffer(`${PUBLIC_URL}/play`, {
      width: 480,
      margin: 2,
      color: { dark: '#101728', light: '#ffffffff' },
    });
    res.set('Content-Type', 'image/png');
    res.set('Cache-Control', 'no-store');
    res.send(buffer);
  } catch (err) {
    res.status(500).json({ error: 'qr_failed' });
  }
});

// ---- Admin auth ----

app.post('/api/admin/login', (req, res) => {
  const { password } = req.body || {};
  if (password && password === process.env.ADMIN_PASSWORD) {
    req.session.isAdmin = true;
    return res.json({ ok: true });
  }
  return res.status(401).json({ error: 'invalid_password' });
});

app.post('/api/admin/logout', (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

app.get('/api/admin/me', (req, res) => {
  res.json({ isAdmin: !!(req.session && req.session.isAdmin) });
});

// ---- Question bank (admin only) ----

app.get('/api/admin/questions', requireAdmin, (req, res) => {
  res.json(questions.listQuestions());
});

app.post('/api/admin/questions', requireAdmin, upload.single('image'), (req, res) => {
  try {
    const { text, correctIndex, durationSeconds } = req.body;
    const choices = JSON.parse(req.body.choices || '[]');
    if (!text || choices.length < 2) return res.status(400).json({ error: 'invalid_question' });
    const imagePath = req.file ? `/uploads/questions/${req.file.filename}` : null;
    const q = questions.createQuestion({
      text,
      choices,
      correctIndex: Number(correctIndex),
      durationSeconds: Number(durationSeconds) || undefined,
      imagePath,
    });
    res.json(q);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/admin/questions/:id', requireAdmin, upload.single('image'), (req, res) => {
  try {
    const { text, correctIndex, durationSeconds, removeImage } = req.body;
    const choices = req.body.choices ? JSON.parse(req.body.choices) : undefined;
    let imagePath;
    if (req.file) imagePath = `/uploads/questions/${req.file.filename}`;
    else if (removeImage === 'true') imagePath = null;

    const updated = questions.updateQuestion(req.params.id, {
      text,
      choices,
      correctIndex: correctIndex !== undefined ? Number(correctIndex) : undefined,
      durationSeconds: durationSeconds !== undefined ? Number(durationSeconds) : undefined,
      imagePath,
    });
    if (!updated) return res.status(404).json({ error: 'not_found' });
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/admin/questions/:id', requireAdmin, (req, res) => {
  questions.deleteQuestion(req.params.id);
  res.json({ ok: true });
});

app.post('/api/admin/questions/reorder', requireAdmin, (req, res) => {
  const { order } = req.body || {};
  if (!Array.isArray(order)) return res.status(400).json({ error: 'invalid_order' });
  questions.reorderQuestions(order);
  res.json({ ok: true });
});

app.get('/api/admin/export.csv', requireAdmin, (req, res) => {
  const rows = players.scoreboard(1000);
  const csv = ['rank,name,score']
    .concat(rows.map((p, i) => `${i + 1},"${p.name.replace(/"/g, '""')}",${p.score}`))
    .join('\n');
  res.set('Content-Type', 'text/csv');
  res.set('Content-Disposition', 'attachment; filename="buzzmingle-results.csv"');
  res.send(csv);
});

// ---- Sockets ----

gameEngine.init(io);

io.on('connection', (socket) => {
  const session = socket.request.session;

  socket.on('player:join', (data, cb) => {
    const name = String((data && data.name) || '').trim();
    if (!name) return cb && cb({ error: 'name_required' });
    const { player, token } = players.createPlayer(name);
    gameEngine.registerSocket(player.id, socket.id);
    socket.data.playerId = player.id;
    socket.join('players');
    cb && cb({ player, token, snapshot: gameEngine.currentSnapshot() });
    gameEngine.broadcastPlayersUpdate();
  });

  socket.on('player:rejoin', (data, cb) => {
    const { playerId, token } = data || {};
    if (!playerId || !token || !players.verifyToken(playerId, token)) {
      return cb && cb({ error: 'invalid_session' });
    }
    players.setConnected(playerId, true);
    gameEngine.registerSocket(playerId, socket.id);
    socket.data.playerId = playerId;
    socket.join('players');
    cb && cb({ player: players.getPlayer(playerId), snapshot: gameEngine.currentSnapshot() });
    gameEngine.broadcastPlayersUpdate();
  });

  socket.on('player:answer', (data, cb) => {
    const playerId = socket.data.playerId;
    if (!playerId) return cb && cb({ ok: false, reason: 'not_joined' });
    const { questionId, choiceIndex } = data || {};
    const result = gameEngine.submitAnswer(playerId, questionId, Number(choiceIndex));
    cb && cb(result);
  });

  socket.on('display:hello', (data, cb) => {
    socket.join('display');
    cb && cb({ snapshot: gameEngine.currentSnapshot() });
  });

  socket.on('admin:hello', (data, cb) => {
    if (!session || !session.isAdmin) return cb && cb({ error: 'not_authenticated' });
    socket.join('admin');
    cb && cb({
      snapshot: gameEngine.currentSnapshot(),
      questions: questions.listQuestions(),
      players: players.listPlayers(),
      defaultDurationSeconds: gameEngine.defaultDurationSeconds,
    });
  });

  function isAdminSocket() {
    return session && session.isAdmin && socket.rooms.has('admin');
  }

  socket.on('admin:showQR', (data, cb) => { if (isAdminSocket()) gameEngine.showQR(); cb && cb({ ok: true }); });
  socket.on('admin:showLobby', (data, cb) => { if (isAdminSocket()) gameEngine.showLobby(); cb && cb({ ok: true }); });
  socket.on('admin:showScoreboard', (data, cb) => { if (isAdminSocket()) gameEngine.showScoreboard(); cb && cb({ ok: true }); });
  socket.on('admin:endGame', (data, cb) => { if (isAdminSocket()) gameEngine.endGame(); cb && cb({ ok: true }); });
  socket.on('admin:resetGame', (data, cb) => { if (isAdminSocket()) gameEngine.resetGame(); cb && cb({ ok: true }); });
  socket.on('admin:endQuestionNow', (data, cb) => { if (isAdminSocket()) gameEngine.endQuestionNow(); cb && cb({ ok: true }); });

  socket.on('admin:setDefaultDuration', (data, cb) => {
    if (!isAdminSocket()) return cb && cb({ ok: false });
    const value = gameEngine.setDefaultDuration(Number(data && data.seconds));
    cb && cb({ ok: true, defaultDurationSeconds: value });
  });

  socket.on('admin:startQuestion', (data, cb) => {
    if (!isAdminSocket()) return cb && cb({ ok: false });
    try {
      const payload = gameEngine.startQuestion(data.questionId, Number(data.durationSeconds) || undefined);
      cb && cb({ ok: true, question: payload });
    } catch (err) {
      cb && cb({ ok: false, error: err.message });
    }
  });

  socket.on('admin:adjustTimer', (data, cb) => {
    if (!isAdminSocket()) return cb && cb({ ok: false });
    const newDuration = gameEngine.adjustTimer(Number((data && data.deltaSeconds) || 0));
    cb && cb({ ok: true, durationMs: newDuration });
  });

  socket.on('disconnect', () => {
    const playerId = socket.data.playerId;
    if (playerId) {
      players.setConnected(playerId, false);
      gameEngine.unregisterSocket(playerId);
      gameEngine.broadcastPlayersUpdate();
    }
  });
});

server.listen(PORT, () => {
  console.log(`BuzzMingle listening on port ${PORT}`);
  console.log(`Join URL: ${PUBLIC_URL}/play`);
  console.log(`Display screen: ${PUBLIC_URL}/display`);
  console.log(`Admin console: ${PUBLIC_URL}/admin`);
});
