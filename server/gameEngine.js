const { getState, setState, db } = require('./db');
const questions = require('./questions');
const players = require('./players');
const { computePoints } = require('./scoring');

const MIN_DURATION_SECONDS = 5;
const MAX_DURATION_SECONDS = 120;
const LATE_GRACE_MS = 400; // small network-latency allowance for last-moment answers

function clampDuration(seconds) {
  return Math.max(MIN_DURATION_SECONDS, Math.min(MAX_DURATION_SECONDS, seconds));
}

class GameEngine {
  constructor() {
    this.io = null;
    this.phase = 'qr'; // qr | lobby | question | reveal | scoreboard | ended
    this.currentQuestionId = null;
    this.questionStartedAt = null;
    this.questionDurationMs = null;
    this.answeredPlayerIds = new Set();
    this.revealTimer = null;
    this.socketByPlayerId = new Map();
    this.defaultDurationSeconds = getState('defaultDurationSeconds', 20);
  }

  init(io) {
    this.io = io;
    const persisted = getState('phase');
    // If the server restarted mid-question, that question's deadline has almost
    // certainly passed already, so close it out using whatever answers came in.
    if (persisted === 'question') {
      const savedQuestionId = getState('currentQuestionId');
      if (savedQuestionId) {
        this.currentQuestionId = savedQuestionId;
        this.phase = 'question';
        this._reveal();
      } else {
        this.phase = 'lobby';
      }
    } else if (persisted) {
      this.phase = persisted;
      this.currentQuestionId = getState('currentQuestionId', null);
    }
    this._persist();
  }

  _persist() {
    setState('phase', this.phase);
    setState('currentQuestionId', this.currentQuestionId);
  }

  registerSocket(playerId, socketId) {
    this.socketByPlayerId.set(playerId, socketId);
  }

  unregisterSocket(playerId) {
    this.socketByPlayerId.delete(playerId);
  }

  emitToPlayer(playerId, event, payload) {
    const socketId = this.socketByPlayerId.get(playerId);
    if (socketId) this.io.to(socketId).emit(event, payload);
  }

  broadcastPlayersUpdate() {
    const list = players.listPlayers();
    this.io.to('admin').emit('players:update', { count: list.length, players: list });
    this.io.to('display').emit('players:count', { count: list.length });
  }

  publicQuestionPayload(q) {
    return {
      id: q.id,
      text: q.text,
      imagePath: q.imagePath,
      choices: q.choices,
      durationMs: this.questionDurationMs,
      startedAt: this.questionStartedAt,
    };
  }

  // Full state snapshot sent to a client on connect, tailored to phase.
  currentSnapshot() {
    const base = { phase: this.phase };
    if (this.phase === 'question' && this.currentQuestionId) {
      const q = questions.getQuestion(this.currentQuestionId);
      if (q) base.question = this.publicQuestionPayload(q);
    }
    if (this.phase === 'scoreboard' || this.phase === 'ended') {
      base.scoreboard = players.scoreboard(20);
    }
    return base;
  }

  showQR() {
    this._clearRevealTimer();
    this.phase = 'qr';
    this.currentQuestionId = null;
    this._persist();
    this.io.to('display').emit('display:mode', { mode: 'qr' });
    this.io.to('admin').emit('phase:update', { phase: this.phase });
  }

  showLobby() {
    this._clearRevealTimer();
    this.phase = 'lobby';
    this.currentQuestionId = null;
    this._persist();
    this.io.to('display').emit('display:mode', { mode: 'lobby' });
    this.io.to('players').emit('display:mode', { mode: 'lobby' });
    this.io.to('admin').emit('phase:update', { phase: this.phase });
  }

  setDefaultDuration(seconds) {
    this.defaultDurationSeconds = clampDuration(seconds);
    setState('defaultDurationSeconds', this.defaultDurationSeconds);
    this.io.to('admin').emit('settings:update', { defaultDurationSeconds: this.defaultDurationSeconds });
    return this.defaultDurationSeconds;
  }

  startQuestion(questionId, durationSecondsOverride) {
    const q = questions.getQuestion(questionId);
    if (!q) throw new Error('Question not found');
    this._clearRevealTimer();

    const durationSeconds = clampDuration(durationSecondsOverride || q.durationSeconds || this.defaultDurationSeconds);
    this.phase = 'question';
    this.currentQuestionId = questionId;
    this.questionStartedAt = Date.now();
    this.questionDurationMs = durationSeconds * 1000;
    this.answeredPlayerIds = new Set();
    this._persist();

    const payload = this.publicQuestionPayload(q);
    this.io.to('players').emit('question:show', payload);
    this.io.to('display').emit('display:mode', { mode: 'question', question: payload });
    this.io.to('admin').emit('question:started', {
      ...payload,
      answeredCount: 0,
      totalPlayers: players.listPlayers().length,
    });

    this._scheduleReveal(this.questionDurationMs);
    return payload;
  }

  _scheduleReveal(delayMs) {
    this._clearRevealTimer();
    this.revealTimer = setTimeout(() => this._reveal(), Math.max(0, delayMs));
  }

  _clearRevealTimer() {
    if (this.revealTimer) {
      clearTimeout(this.revealTimer);
      this.revealTimer = null;
    }
  }

  adjustTimer(deltaSeconds) {
    if (this.phase !== 'question' || !this.questionStartedAt) return null;
    const elapsed = Date.now() - this.questionStartedAt;
    const newDurationMs = Math.max(
      elapsed + 500, // never cut off less than half a second from now
      Math.min(MAX_DURATION_SECONDS * 1000, this.questionDurationMs + deltaSeconds * 1000)
    );
    this.questionDurationMs = newDurationMs;
    const remaining = newDurationMs - elapsed;

    this.io.to('players').emit('question:timer', { durationMs: newDurationMs, startedAt: this.questionStartedAt });
    this.io.to('display').emit('question:timer', { durationMs: newDurationMs, startedAt: this.questionStartedAt });
    this.io.to('admin').emit('question:timer', { durationMs: newDurationMs, startedAt: this.questionStartedAt });

    this._scheduleReveal(remaining);
    return newDurationMs;
  }

  endQuestionNow() {
    if (this.phase !== 'question') return;
    this._reveal();
  }

  submitAnswer(playerId, questionId, choiceIndex) {
    if (this.phase !== 'question' || questionId !== this.currentQuestionId) {
      return { ok: false, reason: 'question_closed' };
    }
    if (this.answeredPlayerIds.has(playerId)) {
      return { ok: false, reason: 'already_answered' };
    }
    const elapsed = Date.now() - this.questionStartedAt;
    if (elapsed > this.questionDurationMs + LATE_GRACE_MS) {
      return { ok: false, reason: 'too_late' };
    }
    const q = questions.getQuestion(questionId);
    if (!q || choiceIndex < 0 || choiceIndex >= q.choices.length) {
      return { ok: false, reason: 'invalid_choice' };
    }

    const responseMs = Math.max(0, elapsed);
    const correct = choiceIndex === q.correctIndex ? 1 : 0;
    const points = computePoints(!!correct, responseMs, this.questionDurationMs);

    db.prepare(
      `INSERT INTO answers (question_id, player_id, choice_index, correct, points, response_ms, answered_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(questionId, playerId, choiceIndex, correct, points, responseMs, Date.now());

    this.answeredPlayerIds.add(playerId);
    this.io.to('admin').emit('answers:progress', {
      answeredCount: this.answeredPlayerIds.size,
      totalPlayers: players.listPlayers().length,
    });
    this.io.to('display').emit('answers:progress', {
      answeredCount: this.answeredPlayerIds.size,
      totalPlayers: players.listPlayers().length,
    });

    return { ok: true };
  }

  _reveal() {
    this._clearRevealTimer();
    const q = questions.getQuestion(this.currentQuestionId);
    if (!q) {
      this.phase = 'lobby';
      this._persist();
      return;
    }
    this.phase = 'reveal';
    this._persist();

    const rows = db.prepare('SELECT * FROM answers WHERE question_id = ?').all(this.currentQuestionId);
    const distribution = new Array(q.choices.length).fill(0);
    for (const row of rows) {
      if (row.choice_index !== null && row.choice_index !== undefined) {
        distribution[row.choice_index] = (distribution[row.choice_index] || 0) + 1;
      }
      if (row.points > 0) players.addScore(row.player_id, row.points);
      const total = players.getPlayer(row.player_id)?.score ?? 0;
      this.emitToPlayer(row.player_id, 'question:result', {
        questionId: q.id,
        correct: !!row.correct,
        points: row.points,
        totalScore: total,
        correctIndex: q.correctIndex,
        correctText: q.choices[q.correctIndex],
      });
    }

    // Anyone connected who never answered gets a zero-point result too.
    const answeredIds = new Set(rows.map((r) => r.player_id));
    for (const player of players.listPlayers()) {
      if (!answeredIds.has(player.id)) {
        this.emitToPlayer(player.id, 'question:result', {
          questionId: q.id,
          correct: false,
          points: 0,
          totalScore: player.score,
          correctIndex: q.correctIndex,
          correctText: q.choices[q.correctIndex],
        });
      }
    }

    const revealPayload = {
      questionId: q.id,
      correctIndex: q.correctIndex,
      correctText: q.choices[q.correctIndex],
      choices: q.choices,
      distribution,
      totalAnswered: rows.length,
      totalPlayers: players.listPlayers().length,
      scoreboard: players.scoreboard(10),
    };
    this.io.to('display').emit('display:mode', { mode: 'reveal', reveal: revealPayload });
    this.io.to('admin').emit('question:revealed', revealPayload);
  }

  showScoreboard() {
    this._clearRevealTimer();
    this.phase = 'scoreboard';
    this._persist();
    const scoreboard = players.scoreboard(20);
    this.io.to('display').emit('display:mode', { mode: 'scoreboard', scoreboard });
    this.io.to('players').emit('display:mode', { mode: 'scoreboard', scoreboard: scoreboard.slice(0, 5) });
    this.io.to('admin').emit('phase:update', { phase: this.phase });
  }

  endGame() {
    this._clearRevealTimer();
    this.phase = 'ended';
    this._persist();
    const scoreboard = players.scoreboard(50);
    this.io.to('display').emit('display:mode', { mode: 'ended', scoreboard });
    this.io.to('players').emit('display:mode', { mode: 'ended', scoreboard: scoreboard.slice(0, 5) });
    this.io.to('admin').emit('phase:update', { phase: this.phase });
  }

  resetGame() {
    this._clearRevealTimer();
    players.resetAll();
    this.phase = 'qr';
    this.currentQuestionId = null;
    this.questionStartedAt = null;
    this.questionDurationMs = null;
    this.answeredPlayerIds = new Set();
    this._persist();
    this.io.emit('game:reset');
    this.io.to('display').emit('display:mode', { mode: 'qr' });
    this.io.to('admin').emit('phase:update', { phase: this.phase });
  }
}

module.exports = new GameEngine();
