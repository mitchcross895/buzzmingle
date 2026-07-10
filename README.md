# BuzzMingle

Live, phone-based trivia for Morningside Midweek Mingles. Players scan a QR
code, join with their name, and race to answer questions on their own phone —
faster correct answers score more points. One host laptop drives a big-screen
display and an admin console; everything else runs in attendees' browsers.

Built entirely on open-source tech: Node.js, Express, Socket.IO, SQLite
(via better-sqlite3). No build step, no framework lock-in, no paid services.

## How it works

There are three screens:

- **`/display`** — put this on the projector/TV. Shows the join QR code,
  the live question with a countdown, answer breakdowns, and the leaderboard.
- **`/admin`** — the host's control panel (password protected). Show the QR
  code, start/stop questions, adjust the timer on the fly, manage the
  question bank (text or photo + multiple choice), and see live scores.
- **`/play`** — what players open on their phones after scanning the QR
  code. Join with a name, answer questions against the clock, see personal
  results and the leaderboard.

Scoring: each question has a timer (default 20s, adjustable per-question and
live). A correct answer scores between 100 and 1000 points depending on how
quickly it was submitted; wrong or missed answers score 0.

## Quick start (local testing)

Requires Node.js 18+.

```bash
npm install
cp .env.example .env      # edit ADMIN_PASSWORD at minimum
npm run seed              # loads sample questions so there's something to run
npm start
```

Then open:
- Display: http://localhost:3000/display
- Admin: http://localhost:3000/admin (password from `.env`)
- Player join: http://localhost:3000/play (or scan the QR shown on `/display`)

On your phone, both your phone and the server need to be reachable on the
same network — set `PUBLIC_URL` in `.env` to your machine's LAN IP
(e.g. `http://192.168.1.20:3000`) so the QR code points somewhere your
phone can actually reach, and restart the server.

## Running the trivia night

1. Open `/admin`, log in, and open `/display` on the projector — it starts
   on the QR code screen.
2. Players scan the code, open `/play`, and enter their name.
3. In the **Questions** tab, review/edit the seeded questions or add your
   own (text and/or a photo, 2–4 answer choices, mark the correct one).
4. In **Run Game**, click **Start** on a question. The display and every
   phone show the question and countdown simultaneously.
5. While a question is live you can **+5s / -5s** the timer, or **End Now**
   to close answers early.
6. Once it ends (timer runs out or you end it), everyone sees results:
   the answer breakdown appears on the display, players see whether they
   were right, and the leaderboard updates.
7. Click **Next Question** to continue, or **Scoreboard** any time to show
   standings. **End Game** shows final results; **Reset** wipes players
   and scores to start a new game (keeps your question bank).
8. **Export scoreboard CSV** in Settings if you want a copy of final results.

## Deploying to your Ubuntu server (Apache)

This assumes a standard Ubuntu server with Apache already running and you
have shell access.

### 1. Install Node.js and get the code

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs

git clone <this-repo-url> buzzmingle
cd buzzmingle
npm install --omit=dev
cp .env.example .env
nano .env   # set ADMIN_PASSWORD, SESSION_SECRET, and PUBLIC_URL (https://your-domain)
npm run seed
```

### 2. Run it as a systemd service

Create `/etc/systemd/system/buzzmingle.service`:

```ini
[Unit]
Description=BuzzMingle trivia server
After=network.target

[Service]
Type=simple
User=www-data
WorkingDirectory=/path/to/buzzmingle
EnvironmentFile=/path/to/buzzmingle/.env
ExecStart=/usr/bin/node server/index.js
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
```

```bash
sudo chown -R www-data:www-data /path/to/buzzmingle
sudo systemctl daemon-reload
sudo systemctl enable --now buzzmingle
sudo systemctl status buzzmingle
```

### 3. Reverse-proxy it through Apache

Node listens on `localhost:3000` only; Apache fronts it on port 80/443 and
handles the WebSocket upgrade that Socket.IO needs.

```bash
sudo a2enmod proxy proxy_http proxy_wstunnel
```

Add a vhost (e.g. `/etc/apache2/sites-available/buzzmingle.conf`):

```apacheconf
<VirtualHost *:80>
    ServerName trivia.yourdomain.com

    ProxyPreserveHost On

    # Socket.IO's WebSocket upgrade
    ProxyPass /socket.io/ ws://127.0.0.1:3000/socket.io/
    ProxyPassReverse /socket.io/ ws://127.0.0.1:3000/socket.io/

    # Everything else
    ProxyPass / http://127.0.0.1:3000/
    ProxyPassReverse / http://127.0.0.1:3000/
</VirtualHost>
```

```bash
sudo a2ensite buzzmingle
sudo systemctl reload apache2
```

Put it behind HTTPS (e.g. `sudo certbot --apache -d trivia.yourdomain.com`)
before the event — phone camera QR scanners and some browser APIs behave
better on https, and it protects the admin password in transit.

### 4. Before the event

- Set `PUBLIC_URL` in `.env` to the real public URL, restart the service
  (`sudo systemctl restart buzzmingle`), and confirm the QR code on
  `/display` points to it.
- Load your real question set through `/admin` → Questions (or re-run
  `npm run seed` on a fresh database for the sample set).
- Do a phone test end-to-end on the venue's Wi-Fi before guests arrive.

## Data & recovery

Everything (question bank, players, scores, answer log) lives in a single
SQLite file at `data/buzzmingle.db`. If the server process restarts mid-event,
it reloads game state on boot and keeps existing scores — nothing is lost
except a question that was actively mid-countdown, which will be closed
out automatically using whatever answers came in before the restart.

## Tech stack

- Node.js + Express — HTTP server, REST API for the question bank
- Socket.IO — real-time push for questions, timers, and live scores
- better-sqlite3 — embedded storage, no separate database service to run
- qrcode — generates the join QR code server-side
- multer — handles photo uploads for photo questions
- Vanilla HTML/CSS/JS on the frontend — no build step, easy to host as-is

## License

MIT — see [LICENSE](LICENSE).
