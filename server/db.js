const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const dataDir = path.join(__dirname, '..', 'data');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

const db = new Database(path.join(dataDir, 'buzzmingle.db'));
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS questions (
    id TEXT PRIMARY KEY,
    text TEXT NOT NULL,
    image_path TEXT,
    choices TEXT NOT NULL,      -- JSON array of strings
    correct_index INTEGER NOT NULL,
    duration_seconds INTEGER NOT NULL DEFAULT 20,
    position INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS players (
    id TEXT PRIMARY KEY,
    token TEXT NOT NULL,
    name TEXT NOT NULL,
    score INTEGER NOT NULL DEFAULT 0,
    connected INTEGER NOT NULL DEFAULT 0,
    joined_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS answers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    question_id TEXT NOT NULL,
    player_id TEXT NOT NULL,
    choice_index INTEGER,
    correct INTEGER NOT NULL,
    points INTEGER NOT NULL,
    response_ms INTEGER,
    answered_at INTEGER NOT NULL,
    UNIQUE(question_id, player_id)
  );

  CREATE TABLE IF NOT EXISTS game_state (
    key TEXT PRIMARY KEY,
    value TEXT
  );
`);

function getState(key, fallback = null) {
  const row = db.prepare('SELECT value FROM game_state WHERE key = ?').get(key);
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return row.value; }
}

function setState(key, value) {
  const json = JSON.stringify(value);
  db.prepare(
    'INSERT INTO game_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, json);
}

module.exports = { db, getState, setState };
