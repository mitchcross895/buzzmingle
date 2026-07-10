(() => {
  const app = document.getElementById('app');
  const socket = io();
  let timerRaf = null;

  // Paint the QR screen immediately rather than a blank "connecting" state;
  // display:hello will correct this once the socket handshake completes.
  showQR();

  function render(templateId) {
    const tpl = document.getElementById(templateId);
    app.innerHTML = '';
    app.className = 'center-screen';
    app.appendChild(tpl.content.cloneNode(true));
  }

  function stopTimer() {
    if (timerRaf) cancelAnimationFrame(timerRaf);
    timerRaf = null;
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function renderScoreList(el, list) {
    list.forEach((p, i) => {
      const li = document.createElement('li');
      li.innerHTML = `<span><span class="rank">#${i + 1}</span>${escapeHtml(p.name)}</span><span>${p.score}</span>`;
      el.appendChild(li);
    });
  }

  function showQR() {
    stopTimer();
    render('tpl-qr');
    fetch('/api/join-info').then((r) => r.json()).then(({ joinUrl }) => {
      document.getElementById('join-url').textContent = joinUrl.replace(/^https?:\/\//, '');
    });
    document.getElementById('qr-image').src = `/api/qr.png?t=${Date.now()}`;
  }

  function showLobby() { stopTimer(); render('tpl-lobby'); }

  function showQuestion(question) {
    stopTimer();
    render('tpl-question');
    if (question.imagePath) {
      const img = document.getElementById('question-image');
      img.src = question.imagePath;
      img.hidden = false;
    }
    document.getElementById('question-text').textContent = question.text;
    const choicesEl = document.getElementById('choices');
    question.choices.forEach((choice) => {
      const div = document.createElement('div');
      div.className = 'choice-tile';
      div.textContent = choice;
      choicesEl.appendChild(div);
    });
    updateProgress(0, null);
    runTimer(question.startedAt, question.durationMs);
  }

  function runTimer(startedAt, durationMs) {
    stopTimer();
    function tick() {
      const fill = document.getElementById('timer-fill');
      if (!fill) return;
      const elapsed = Date.now() - startedAt;
      const remaining = Math.max(0, durationMs - elapsed);
      const pct = Math.max(0, Math.min(100, (remaining / durationMs) * 100));
      fill.style.width = pct + '%';
      fill.classList.toggle('urgent', pct < 25);
      if (remaining > 0) timerRaf = requestAnimationFrame(tick);
    }
    tick();
  }

  function updateProgress(answered, total) {
    const el = document.getElementById('progress-text');
    if (el) el.textContent = total === null ? '' : `${answered} of ${total} answered`;
  }

  function showReveal(reveal) {
    stopTimer();
    render('tpl-reveal');
    document.getElementById('reveal-answer').textContent = `Correct answer: ${reveal.correctText}`;
    const dist = document.getElementById('distribution');
    const maxCount = Math.max(1, ...reveal.distribution);
    reveal.choices.forEach((choice, i) => {
      const count = reveal.distribution[i] || 0;
      const row = document.createElement('div');
      row.className = 'dist-row' + (i === reveal.correctIndex ? ' correct' : '');
      row.innerHTML = `
        <div class="dist-label">${escapeHtml(choice)}</div>
        <div class="dist-bar-track"><div class="dist-bar-fill" style="width:${(count / maxCount) * 100}%">${count}</div></div>
      `;
      dist.appendChild(row);
    });
    renderScoreList(document.getElementById('mini-scoreboard-list'), reveal.scoreboard.slice(0, 5));
  }

  function showScoreboard(list) {
    stopTimer();
    render('tpl-scoreboard');
    renderScoreList(document.getElementById('scoreboard-list'), list);
  }

  function showEnded(list) {
    stopTimer();
    render('tpl-ended');
    renderScoreList(document.getElementById('final-list'), list);
  }

  function applyMode(data) {
    switch (data.mode) {
      case 'qr': return showQR();
      case 'lobby': return showLobby();
      case 'question': return showQuestion(data.question);
      case 'reveal': return showReveal(data.reveal);
      case 'scoreboard': return showScoreboard(data.scoreboard);
      case 'ended': return showEnded(data.scoreboard);
    }
  }

  socket.on('connect', () => {
    socket.emit('display:hello', {}, (res) => {
      const snap = res.snapshot;
      if (!snap) return showQR();
      if (snap.phase === 'question' && snap.question) return showQuestion(snap.question);
      if (snap.phase === 'scoreboard') return showScoreboard(snap.scoreboard || []);
      if (snap.phase === 'ended') return showEnded(snap.scoreboard || []);
      if (snap.phase === 'lobby') return showLobby();
      return showQR();
    });
  });

  socket.on('display:mode', applyMode);
  socket.on('question:timer', ({ startedAt, durationMs }) => runTimer(startedAt, durationMs));
  socket.on('players:count', ({ count }) => {
    const el = document.getElementById('joined-count');
    if (el) el.textContent = count;
  });
  socket.on('answers:progress', ({ answeredCount, totalPlayers }) => updateProgress(answeredCount, totalPlayers));
  socket.on('game:reset', () => showQR());
})();
