const crypto = require('crypto');
const { db } = require('./db');

function rowToQuestion(row) {
  if (!row) return null;
  return {
    id: row.id,
    text: row.text,
    imagePath: row.image_path || null,
    choices: JSON.parse(row.choices),
    correctIndex: row.correct_index,
    durationSeconds: row.duration_seconds,
    position: row.position,
  };
}

function listQuestions() {
  const rows = db.prepare('SELECT * FROM questions ORDER BY position ASC').all();
  return rows.map(rowToQuestion);
}

function getQuestion(id) {
  return rowToQuestion(db.prepare('SELECT * FROM questions WHERE id = ?').get(id));
}

function nextPosition() {
  const row = db.prepare('SELECT MAX(position) as maxPos FROM questions').get();
  return (row.maxPos ?? -1) + 1;
}

function createQuestion({ text, choices, correctIndex, durationSeconds, imagePath }) {
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO questions (id, text, image_path, choices, correct_index, duration_seconds, position, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    text,
    imagePath || null,
    JSON.stringify(choices),
    correctIndex,
    durationSeconds || 20,
    nextPosition(),
    Date.now()
  );
  return getQuestion(id);
}

function updateQuestion(id, { text, choices, correctIndex, durationSeconds, imagePath }) {
  const existing = getQuestion(id);
  if (!existing) return null;
  db.prepare(
    `UPDATE questions SET text = ?, choices = ?, correct_index = ?, duration_seconds = ?, image_path = ?
     WHERE id = ?`
  ).run(
    text ?? existing.text,
    JSON.stringify(choices ?? existing.choices),
    correctIndex ?? existing.correctIndex,
    durationSeconds ?? existing.durationSeconds,
    imagePath === undefined ? existing.imagePath : imagePath,
    id
  );
  return getQuestion(id);
}

function deleteQuestion(id) {
  db.prepare('DELETE FROM questions WHERE id = ?').run(id);
}

function reorderQuestions(orderedIds) {
  const update = db.prepare('UPDATE questions SET position = ? WHERE id = ?');
  const tx = db.transaction((ids) => {
    ids.forEach((id, index) => update.run(index, id));
  });
  tx(orderedIds);
}

module.exports = {
  listQuestions,
  getQuestion,
  createQuestion,
  updateQuestion,
  deleteQuestion,
  reorderQuestions,
};
