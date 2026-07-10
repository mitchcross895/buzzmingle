(() => {
  const app = document.getElementById('app');
  let socket = null;
  let questionsCache = [];
  let currentQuestion = null; // { id, text, choices, durationMs, startedAt }
  let npTimerRaf = null;

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function renderTemplate(templateId) {
    const tpl = document.getElementById(templateId);
    app.innerHTML = '';
    app.appendChild(tpl.content.cloneNode(true));
  }

  // ---------- Login ----------

  function showLogin() {
    renderTemplate('tpl-login');
    document.getElementById('login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const password = document.getElementById('password-input').value;
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      if (res.ok) return initDashboard();
      document.getElementById('login-error').textContent = 'Incorrect password.';
    });
  }

  // ---------- Dashboard bootstrap ----------

  async function initDashboard() {
    renderTemplate('tpl-dashboard');
    wireHeader();
    wireTabs();
    wireQuestionForm();
    wireSettings();

    socket = io();
    socket.on('connect', () => {
      socket.emit('admin:hello', {}, (res) => {
        if (res.error) { showLogin(); return; }
        questionsCache = res.questions;
        renderQuestionQueue();
        renderQuestionBank();
        updatePlayerCount(res.players.length);
        updatePhasePill(res.snapshot.phase);
        updateDefaultDuration(res.defaultDurationSeconds);
        if (res.snapshot.phase === 'question' && res.snapshot.question) {
          currentQuestion = res.snapshot.question;
          renderNowPlayingActive(currentQuestion);
        }
      });
    });

    socket.on('phase:update', ({ phase }) => updatePhasePill(phase));
    socket.on('players:update', ({ count }) => updatePlayerCount(count));
    socket.on('settings:update', ({ defaultDurationSeconds }) => updateDefaultDuration(defaultDurationSeconds));

    socket.on('question:started', (data) => {
      currentQuestion = data;
      updatePhasePill('question');
      renderNowPlayingActive(currentQuestion);
      highlightActiveRow(data.id);
    });

    socket.on('question:timer', ({ startedAt, durationMs }) => {
      if (currentQuestion) {
        currentQuestion.startedAt = startedAt;
        currentQuestion.durationMs = durationMs;
      }
      runNowPlayingTimer(startedAt, durationMs);
    });

    socket.on('answers:progress', ({ answeredCount, totalPlayers }) => {
      const el = document.getElementById('np-progress');
      if (el) el.textContent = `${answeredCount} of ${totalPlayers} answered`;
    });

    socket.on('question:revealed', (reveal) => {
      updatePhasePill('reveal');
      renderNowPlayingReveal(reveal);
      highlightActiveRow(null);
    });
  }

  function wireHeader() {
    document.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.action;
        if (action === 'show-qr') socket.emit('admin:showQR');
        else if (action === 'show-lobby') socket.emit('admin:showLobby');
        else if (action === 'show-scoreboard') socket.emit('admin:showScoreboard');
        else if (action === 'end-game') {
          if (confirm('End the game and show final results?')) socket.emit('admin:endGame');
        } else if (action === 'reset-game') {
          if (confirm('This clears ALL players and scores. Start a brand new game?')) socket.emit('admin:resetGame');
        } else if (action === 'logout') {
          fetch('/api/admin/logout', { method: 'POST' }).then(() => location.reload());
        }
      });
    });
  }

  function wireTabs() {
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
        document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
      });
    });
  }

  function updatePhasePill(phase) {
    const el = document.getElementById('phase-pill');
    if (el) el.textContent = `phase: ${phase}`;
  }
  function updatePlayerCount(count) {
    const el = document.getElementById('player-count-pill');
    if (el) el.textContent = `${count} players`;
  }
  function updateDefaultDuration(seconds) {
    const el = document.getElementById('default-duration-value');
    if (el) el.textContent = `${seconds}s`;
  }

  // ---------- Run Game tab ----------

  function renderQuestionQueue() {
    const list = document.getElementById('question-list');
    if (!list) return;
    list.innerHTML = '';
    questionsCache.forEach((q) => {
      const row = document.createElement('div');
      row.className = 'question-row';
      row.dataset.id = q.id;
      row.innerHTML = `
        ${q.imagePath ? `<img class="qthumb" src="${q.imagePath}">` : ''}
        <span class="qtext">${escapeHtml(q.text)}</span>
        <span class="pill">${q.durationSeconds}s</span>
        <button class="start-btn small">Start</button>
      `;
      row.querySelector('.start-btn').addEventListener('click', () => startQuestion(q.id, q.durationSeconds));
      list.appendChild(row);
    });
  }

  function highlightActiveRow(id) {
    document.querySelectorAll('.question-row').forEach((row) => {
      row.classList.toggle('active', row.dataset.id === id);
    });
    document.querySelectorAll('.start-btn').forEach((btn) => { btn.disabled = !!id; });
  }

  function startQuestion(questionId, durationSeconds) {
    socket.emit('admin:startQuestion', { questionId, durationSeconds }, (res) => {
      if (!res.ok) return alert(res.error || 'Could not start question');
    });
  }

  function stopNowPlayingTimer() {
    if (npTimerRaf) cancelAnimationFrame(npTimerRaf);
    npTimerRaf = null;
  }

  function renderNowPlayingActive(question) {
    stopNowPlayingTimer();
    const body = document.getElementById('now-playing-body');
    body.innerHTML = `
      <div class="np-question-text">${escapeHtml(question.text)}</div>
      <div class="np-timer-row">
        <div class="np-timer-bar"><div class="np-timer-fill" id="np-timer-fill"></div></div>
      </div>
      <p class="np-progress" id="np-progress">0 of 0 answered</p>
      <div class="np-controls">
        <button class="secondary" data-delta="-5">-5s</button>
        <button class="secondary" data-delta="5">+5s</button>
        <button class="danger" id="np-end-now">End Now</button>
      </div>
    `;
    body.querySelectorAll('[data-delta]').forEach((btn) => {
      btn.addEventListener('click', () => socket.emit('admin:adjustTimer', { deltaSeconds: Number(btn.dataset.delta) }));
    });
    document.getElementById('np-end-now').addEventListener('click', () => socket.emit('admin:endQuestionNow'));
    runNowPlayingTimer(question.startedAt, question.durationMs);
  }

  function runNowPlayingTimer(startedAt, durationMs) {
    stopNowPlayingTimer();
    function tick() {
      const fill = document.getElementById('np-timer-fill');
      if (!fill) return;
      const elapsed = Date.now() - startedAt;
      const remaining = Math.max(0, durationMs - elapsed);
      fill.style.width = Math.max(0, Math.min(100, (remaining / durationMs) * 100)) + '%';
      if (remaining > 0) npTimerRaf = requestAnimationFrame(tick);
    }
    tick();
  }

  function renderNowPlayingReveal(reveal) {
    stopNowPlayingTimer();
    const body = document.getElementById('now-playing-body');
    const maxCount = Math.max(1, ...reveal.distribution);
    const distHtml = reveal.choices.map((choice, i) => {
      const count = reveal.distribution[i] || 0;
      return `
        <div class="dist-row-admin ${i === reveal.correctIndex ? 'correct' : ''}">
          <div class="label">${escapeHtml(choice)}</div>
          <div class="track"><div class="fill" style="width:${(count / maxCount) * 100}%"></div></div>
          <div>${count}</div>
        </div>`;
    }).join('');

    const currentIndex = questionsCache.findIndex((q) => q.id === reveal.questionId);
    const nextQuestion = currentIndex >= 0 ? questionsCache[currentIndex + 1] : null;

    body.innerHTML = `
      <p class="subtitle">Correct answer: <strong>${escapeHtml(reveal.correctText)}</strong> (${reveal.totalAnswered}/${reveal.totalPlayers} answered)</p>
      ${distHtml}
      <div class="np-controls">
        <button class="secondary" id="np-show-scoreboard">Show Scoreboard</button>
        ${nextQuestion ? '<button id="np-next-question">Next Question</button>' : ''}
      </div>
    `;
    document.getElementById('np-show-scoreboard').addEventListener('click', () => socket.emit('admin:showScoreboard'));
    const nextBtn = document.getElementById('np-next-question');
    if (nextBtn) nextBtn.addEventListener('click', () => startQuestion(nextQuestion.id, nextQuestion.durationSeconds));
  }

  // ---------- Questions tab ----------

  function addChoiceRow(value = '', checked = false) {
    const container = document.getElementById('choices-inputs');
    const row = document.createElement('div');
    row.className = 'choice-input-row';
    row.innerHTML = `
      <input type="radio" name="correct-choice" ${checked ? 'checked' : ''} />
      <input type="text" class="choice-text" value="${escapeHtml(value)}" placeholder="Answer option" required />
      <button type="button" class="ghost small remove-choice">✕</button>
    `;
    row.querySelector('.remove-choice').addEventListener('click', () => {
      if (container.children.length > 2) row.remove();
    });
    container.appendChild(row);
  }

  function resetQuestionForm() {
    document.getElementById('question-form').reset();
    document.getElementById('question-id').value = '';
    document.getElementById('question-form-title').textContent = 'Add a question';
    document.getElementById('cancel-edit-btn').hidden = true;
    document.getElementById('question-image-preview').hidden = true;
    document.getElementById('choices-inputs').innerHTML = '';
    addChoiceRow('', true);
    addChoiceRow('', false);
  }

  function wireQuestionForm() {
    resetQuestionForm();
    document.getElementById('add-choice-btn').addEventListener('click', () => {
      const container = document.getElementById('choices-inputs');
      if (container.children.length < 4) addChoiceRow('', false);
    });
    document.getElementById('cancel-edit-btn').addEventListener('click', resetQuestionForm);

    document.getElementById('question-image-input').addEventListener('change', (e) => {
      const file = e.target.files[0];
      const preview = document.getElementById('question-image-preview');
      if (file) {
        preview.src = URL.createObjectURL(file);
        preview.hidden = false;
      }
    });

    document.getElementById('question-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errorEl = document.getElementById('question-form-error');
      errorEl.textContent = '';

      const choiceRows = [...document.querySelectorAll('.choice-input-row')];
      const choices = choiceRows.map((r) => r.querySelector('.choice-text').value.trim());
      const correctIndex = choiceRows.findIndex((r) => r.querySelector('input[type="radio"]').checked);

      if (choices.some((c) => !c) || correctIndex === -1) {
        errorEl.textContent = 'Fill in every choice and mark the correct one.';
        return;
      }

      const id = document.getElementById('question-id').value;
      const formData = new FormData();
      formData.append('text', document.getElementById('question-text-input').value.trim());
      formData.append('choices', JSON.stringify(choices));
      formData.append('correctIndex', String(correctIndex));
      formData.append('durationSeconds', document.getElementById('question-duration-input').value);
      const imageFile = document.getElementById('question-image-input').files[0];
      if (imageFile) formData.append('image', imageFile);

      const url = id ? `/api/admin/questions/${id}` : '/api/admin/questions';
      const res = await fetch(url, { method: id ? 'PUT' : 'POST', body: formData });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        errorEl.textContent = body.error || 'Could not save question.';
        return;
      }
      await refreshQuestions();
      resetQuestionForm();
    });
  }

  function editQuestion(q) {
    document.getElementById('question-id').value = q.id;
    document.getElementById('question-form-title').textContent = 'Edit question';
    document.getElementById('cancel-edit-btn').hidden = false;
    document.getElementById('question-text-input').value = q.text;
    document.getElementById('question-duration-input').value = q.durationSeconds;
    document.getElementById('choices-inputs').innerHTML = '';
    q.choices.forEach((choice, i) => addChoiceRow(choice, i === q.correctIndex));
    const preview = document.getElementById('question-image-preview');
    if (q.imagePath) { preview.src = q.imagePath; preview.hidden = false; } else preview.hidden = true;
    document.querySelector('[data-tab="questions"]').click();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function deleteQuestion(id) {
    if (!confirm('Delete this question from the bank?')) return;
    await fetch(`/api/admin/questions/${id}`, { method: 'DELETE' });
    await refreshQuestions();
  }

  async function moveQuestion(id, direction) {
    const index = questionsCache.findIndex((q) => q.id === id);
    const swapWith = index + direction;
    if (swapWith < 0 || swapWith >= questionsCache.length) return;
    const order = questionsCache.map((q) => q.id);
    [order[index], order[swapWith]] = [order[swapWith], order[index]];
    await fetch('/api/admin/questions/reorder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order }),
    });
    await refreshQuestions();
  }

  async function refreshQuestions() {
    const res = await fetch('/api/admin/questions');
    questionsCache = await res.json();
    renderQuestionQueue();
    renderQuestionBank();
  }

  function renderQuestionBank() {
    const list = document.getElementById('question-bank-list');
    if (!list) return;
    list.innerHTML = '';
    questionsCache.forEach((q, i) => {
      const row = document.createElement('div');
      row.className = 'bank-row';
      row.innerHTML = `
        ${q.imagePath ? `<img class="qthumb" src="${q.imagePath}">` : ''}
        <span class="qtext">${escapeHtml(q.text)}</span>
        <span class="pill">${q.durationSeconds}s</span>
        <button class="ghost small" data-up>↑</button>
        <button class="ghost small" data-down>↓</button>
        <button class="secondary small" data-edit>Edit</button>
        <button class="danger small" data-delete>Delete</button>
      `;
      row.querySelector('[data-up]').addEventListener('click', () => moveQuestion(q.id, -1));
      row.querySelector('[data-down]').addEventListener('click', () => moveQuestion(q.id, 1));
      row.querySelector('[data-edit]').addEventListener('click', () => editQuestion(q));
      row.querySelector('[data-delete]').addEventListener('click', () => deleteQuestion(q.id));
      list.appendChild(row);
    });
  }

  // ---------- Settings tab ----------

  function wireSettings() {
    document.querySelectorAll('.timer-stepper [data-delta]').forEach((btn) => {
      btn.addEventListener('click', () => {
        socket.emit('admin:setDefaultDuration', { seconds: Number(btn.dataset.delta) + currentDefaultSeconds() });
      });
    });
  }
  function currentDefaultSeconds() {
    const el = document.getElementById('default-duration-value');
    return el ? parseInt(el.textContent, 10) || 20 : 20;
  }

  // ---------- Boot ----------

  // Paint the login form immediately rather than a blank gap while the
  // session check is in flight; it's replaced by the dashboard if already logged in.
  showLogin();

  fetch('/api/admin/me').then((r) => r.json()).then(({ isAdmin }) => {
    if (isAdmin) initDashboard();
  });
})();
