# Deploying CineSync on `harshvardhan0.in`

CineSync is one Node.js process: it serves the built React client and the
Socket.IO signaling server on the same port. Movie bytes never touch the
server — they go browser-to-browser over WebRTC. You need a host that supports
**long-lived Node.js processes and WebSockets**, plus **HTTPS** (browsers only
allow camera/mic on secure origins).

## Current deployment

| Item | Value |
| --- | --- |
| Public URL | <https://cinesync.harshvardhan0.in> |
| Render service | `cinesync` (`srv-dccfr3e8bjmc73ffajn0`, Singapore, free) |
| Render origin | <https://cinesync-1kji.onrender.com> |
| DNS | `CNAME cinesync → cinesync-1kji.onrender.com` |
| Health check | `GET /api/health` |

The apex `harshvardhan0.in` and `www` stay with the existing EC2 site.

> Current DNS: `harshvardhan0.in` points at `35.168.28.108` (a parked AWS IP
> with ports 80/443 closed). That record must be replaced with the host you
> choose below.

---

## Option A — Render (recommended, no server to manage)

Render runs the Node server, terminates TLS, and supports WebSockets. The repo
already contains [`render.yaml`](./render.yaml), so this is a Blueprint deploy.

1. Push the repo to GitHub (see the bottom of this file).
2. Go to <https://dashboard.render.com/blueprints> → **New Blueprint Instance**.
3. Pick the `CineSync` repo. Render reads `render.yaml` and creates:
   - build: `npm ci && npm run build`
   - start: `npm start`
   - health check: `/api/health`
4. Wait for the first deploy, then open the `*.onrender.com` URL. The room UI
   should load and `/api/health` should return `{"ok":true,...}`.
5. In Render → the service → **Settings → Custom Domains**, add the subdomain:
   - `cinesync.harshvardhan0.in`
6. Render shows the DNS record to create. In **Hostinger → Domains →
   harshvardhan0.in → DNS / Nameservers → Manage DNS**, add:

   | Type | Name | Value |
   | --- | --- | --- |
   | `CNAME` | `cinesync` | `<your-service>.onrender.com` |

   Use exactly the value Render displays — it can change. An explicit
   `cinesync` record overrides the parked wildcard, so the apex `@` and `www`
   records (the existing EC2 site) are untouched.
7. Wait for DNS propagation (minutes, sometimes longer). Render issues the TLS
   certificate automatically. `https://cinesync.harshvardhan0.in` is then live.

To serve the apex domain instead, add `harshvardhan0.in` + `www` in Render and
use the apex `A` record Render provides, moving those records away from EC2.

**Free-plan caveats**

- The free instance sleeps after ~15 minutes idle. The first visitor waits for
  a cold start, and because rooms are stored in memory, **a restart ends all
  open rooms**. Use a paid instance for real movie nights.
- Run **one instance**. Rooms/signaling state is in-process, so do not enable
  multiple replicas without adding sticky sessions and shared state.

---

## Option B — VPS (Hostinger VPS, DigitalOcean, EC2, …)

Assumes Ubuntu/Debian and a fresh server with a public IPv4. Run as a
non-root user with `sudo`.

### 1. Install Node 22

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs git
node -v   # v22.x
```

### 2. Create a service user and clone the app

```bash
sudo useradd --system --create-home --shell /usr/sbin/nologin cinesync
sudo mkdir -p /opt/cinesync
sudo chown cinesync:cinesync /opt/cinesync
sudo -u cinesync git clone https://github.com/Harshvardhan1123/CineSync.git /opt/cinesync
cd /opt/cinesync
sudo -u cinesync npm ci
sudo -u cinesync npm run build
```

If you use TURN, build with the ICE config (optional):

```bash
sudo -u cinesync env VITE_ICE_SERVERS='[{"urls":"turn:turn.example.com:3478","username":"user","credential":"pass"}]' npm run build
```

### 3. Run it as a systemd service

```bash
sudo cp deploy/cinesync.service /etc/systemd/system/cinesync.service
sudo systemctl daemon-reload
sudo systemctl enable --now cinesync
curl -s http://127.0.0.1:3001/api/health
```

### 4. Put Caddy in front (automatic HTTPS + WebSocket proxy)

```bash
sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update && sudo apt-get install -y caddy

sudo cp deploy/Caddyfile /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

Caddy obtains and renews certificates for both hostnames automatically.

### 5. DNS

In Hostinger DNS, replace the parked record:

| Type | Name | Value |
| --- | --- | --- |
| `A` | `@` | `<VPS public IPv4>` |
| `A` | `www` | `<VPS public IPv4>` |

Make sure the VPS firewall allows inbound `80` and `443` (and `22` for SSH):

```bash
sudo ufw allow 80,443/tcp
sudo ufw allow 22/tcp
sudo ufw enable
```

Then open `https://harshvardhan0.in`.

### Updating the deployment

```bash
cd /opt/cinesync
sudo -u cinesync git pull
sudo -u cinesync npm ci
sudo -u cinesync npm run build
sudo systemctl restart cinesync
```

---

## Option C — Docker on any host

```bash
git clone https://github.com/Harshvardhan1123/CineSync.git
cd CineSync
docker build -t cinesync .
docker run -d --name cinesync --restart unless-stopped \
  -p 127.0.0.1:3001:3001 cinesync
```

Then reverse-proxy `127.0.0.1:3001` with Caddy/nginx (see `deploy/Caddyfile`)
and point DNS at that host. The container listens on `3001`.

---

## Quick alternative — tunnel from your own PC

For a temporary test (your PC must stay awake):

```bash
npm run build
PORT=3001 npm start
# in another terminal
cloudflared tunnel --url http://localhost:3001
```

Cloudflare prints a temporary `https://*.trycloudflare.com` URL. It supports
camera/mic (HTTPS) and WebSockets, but the URL changes each run. To serve
`harshvardhan0.in` this way permanently, move the domain's nameservers to
Cloudflare and create a named tunnel — the PC still has to stay online.

---

## Notes

- **HTTPS is required** for camera/microphone. `http://localhost` is the only
  exempt origin.
- **STUN/TURN.** Built-in STUN works for most home networks. Symmetric NATs and
  some mobile networks need TURN; set `VITE_ICE_SERVERS` at build time.
- **Scaling.** Keep one process/instance. Room state lives in memory; there is
  no database.
- **Health check.** `GET /api/health` returns `{ ok, rooms, uptime }` — use it
  for the platform health check.
