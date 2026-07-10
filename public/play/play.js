(() => {
  const app = document.getElementById('app');
  const socket = io();

  const STORAGE_KEY = 'buzzmingle_player';
  let me = null; // { id, name, token }
  let currentQuestion = null;
  let timerRaf = null;
  let hasAnswered = false;

  function loadStored() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch { return null; }
  }
  function saveStored(data) { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); }

  function render(templateId) {
    const tpl = document.getElementById(templateId);
    app.innerHTML = '';
    app.className = 'center-screen';
    app.appendChild(tpl.content.cloneNode(true));
  }

  function showJoin(errorMsg) {
    render('tpl-join');
    if (errorMsg) document.getElementById('join-error').textContent = errorMsg;
    document.getElementById('join-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = document.getElementById('name-input').value.trim();
      if (!name) return;
      socket.emit('player:join', { name }, (res) => {
        if (res.error) return showJoin('Could not join, try again.');
        me = { id: res.player.id, name: res.player.name, token: res.token };
        saveStored(me);
        handleSnapshot(res.snapshot);
      });
    });
  }

  function showLobby() {
    render('tpl-lobby');
    document.getElementById('lobby-name').textContent = me?.name || '';
  }

  function stopTimer() {
    if (timerRaf) cancelAnimationFrame(timerRaf);
    timerRaf = null;
  }

  function showQuestion(question) {
    currentQuestion = question;
    hasAnswered = false;
    render('tpl-question');

    if (question.imagePath) {
      const img = document.getElementById('question-image');
      img.src = question.imagePath;
      img.hidden = false;
    }
    document.getElementById('question-text').textContent = question.text;

    const choicesEl = document.getElementById('choices');
    question.choices.forEach((choice, index) => {
      const btn = document.createElement('button');
      btn.className = 'choice-btn';
      btn.textContent = choice;
      btn.addEventListener('click', () => submitAnswer(index, btn));
      choicesEl.appendChild(btn);
    });

    runTimer(question.startedAt, question.durationMs);
  }

  function runTimer(startedAt, durationMs) {
    stopTimer();
    const fill = document.getElementById('timer-fill');
    function tick() {
      if (!fill) return;
      const elapsed = Date.now() - startedAt;
      const remaining = Math.max(0, durationMs - elapsed);
      const pct = Math.max(0, Math.min(100, (remaining / durationMs) * 100));
      fill.style.width = pct + '%';
      fill.classList.toggle('urgent', pct < 25);
      if (remaining > 0) {
        timerRaf = requestAnimationFrame(tick);
      }
    }
    tick();
  }

  function submitAnswer(choiceIndex, btnEl) {
    if (hasAnswered || !currentQuestion) return;
    hasAnswered = true;
    document.querySelectorAll('.choice-btn').forEach((b) => (b.disabled = true));
    btnEl.classList.add('selected');
    socket.emit('player:answer', { questionId: currentQuestion.id, choiceIndex }, (res) => {
      if (!res || !res.ok) return;
      stopTimer();
      render('tpl-waiting');
    });
  }

  function showResult(data) {
    stopTimer();
    render('tpl-result');
    const icon = document.getElementById('result-icon');
    const headline = document.getElementById('result-headline');
    const points = document.getElementById('result-points');
    document.getElementById('result-total').textContent = data.totalScore;
    if (data.correct) {
      icon.textContent = '✔️';
      icon.className = 'result-icon correct';
      headline.textContent = 'Correct!';
      points.textContent = `+${data.points} points`;
    } else {
      icon.textContent = '✖️';
      icon.className = 'result-icon incorrect';
      headline.textContent = 'Not quite';
      points.textContent = `Correct answer: ${data.correctText}`;
    }
  }

  function renderScoreboard(list) {
    render('tpl-scoreboard');
    const ol = document.getElementById('scoreboard-list');
    list.forEach((p, i) => {
      const li = document.createElement('li');
      if (me && p.id === me.id) li.classList.add('me');
      li.innerHTML = `<span><span class="rank">#${i + 1}</span>${escapeHtml(p.name)}</span><span>${p.score}</span>`;
      ol.appendChild(li);
    });
  }

  function renderEnded(list) {
    render('tpl-ended');
    const ol = document.getElementById('final-list');
    list.forEach((p, i) => {
      const li = document.createElement('li');
      if (me && p.id === me.id) li.classList.add('me');
      li.innerHTML = `<span><span class="rank">#${i + 1}</span>${escapeHtml(p.name)}</span><span>${p.score}</span>`;
      ol.appendChild(li);
    });
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function handleSnapshot(snapshot) {
    if (!snapshot) return showLobby();
    switch (snapshot.phase) {
      case 'question':
        if (snapshot.question) return showQuestion(snapshot.question);
        return showLobby();
      case 'scoreboard':
        return renderScoreboard(snapshot.scoreboard || []);
      case 'ended':
        return renderEnded(snapshot.scoreboard || []);
      default:
        return showLobby();
    }
  }

  // Paint immediately from local state rather than a blank "connecting" gap;
  // the connect handler below corrects this once the server confirms.
  const initiallyStored = loadStored();
  if (initiallyStored && initiallyStored.id && initiallyStored.token) {
    me = initiallyStored;
    showLobby();
  } else {
    showJoin();
  }

  socket.on('connect', () => {
    const stored = loadStored();
    if (stored && stored.id && stored.token) {
      socket.emit('player:rejoin', { playerId: stored.id, token: stored.token }, (res) => {
        if (res.error) { localStorage.removeItem(STORAGE_KEY); return showJoin(); }
        me = { id: res.player.id, name: res.player.name, token: stored.token };
        saveStored(me);
        handleSnapshot(res.snapshot);
      });
    } else {
      showJoin();
    }
  });

  socket.on('question:show', (question) => showQuestion(question));
  socket.on('question:timer', ({ startedAt, durationMs }) => {
    if (currentQuestion) {
      currentQuestion.startedAt = startedAt;
      currentQuestion.durationMs = durationMs;
      if (!hasAnswered) runTimer(startedAt, durationMs);
    }
  });
  socket.on('question:result', (data) => showResult(data));
  socket.on('display:mode', (data) => {
    if (data.mode === 'lobby') showLobby();
    else if (data.mode === 'scoreboard') renderScoreboard(data.scoreboard || []);
    else if (data.mode === 'ended') renderEnded(data.scoreboard || []);
  });
  socket.on('game:reset', () => {
    localStorage.removeItem(STORAGE_KEY);
    me = null;
    showJoin();
  });
})();
