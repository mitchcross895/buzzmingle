const crypto = require('crypto');
const { db } = require('./db');

function rowToPlayer(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    score: row.score,
    connected: !!row.connected,
    joinedAt: row.joined_at,
  };
}

function createPlayer(name) {
  const id = crypto.randomUUID();
  const token = crypto.randomBytes(16).toString('hex');
  db.prepare(
    'INSERT INTO players (id, token, name, score, connected, joined_at) VALUES (?, ?, ?, 0, 1, ?)'
  ).run(id, token, name.trim().slice(0, 24), Date.now());
  return { player: rowToPlayer(getPlayer(id)), token };
}

function getPlayer(id) {
  return rowToPlayer(db.prepare('SELECT * FROM players WHERE id = ?').get(id));
}

function verifyToken(id, token) {
  const row = db.prepare('SELECT * FROM players WHERE id = ?').get(id);
  if (!row) return false;
  return row.token === token;
}

function setConnected(id, connected) {
  db.prepare('UPDATE players SET connected = ? WHERE id = ?').run(connected ? 1 : 0, id);
}

function addScore(id, points) {
  db.prepare('UPDATE players SET score = score + ? WHERE id = ?').run(points, id);
}

function listPlayers() {
  return db.prepare('SELECT * FROM players ORDER BY joined_at ASC').all().map(rowToPlayer);
}

function scoreboard(limit = 1000) {
  return db
    .prepare('SELECT * FROM players ORDER BY score DESC, joined_at ASC LIMIT ?')
    .all(limit)
    .map(rowToPlayer);
}

function resetAll() {
  db.prepare('DELETE FROM answers').run();
  db.prepare('DELETE FROM players').run();
}

module.exports = {
  createPlayer,
  getPlayer,
  verifyToken,
  setConnected,
  addScore,
  listPlayers,
  scoreboard,
  resetAll,
};
