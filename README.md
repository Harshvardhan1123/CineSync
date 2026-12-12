# CineSync

> Watch movies together, in perfect sync — peer-to-peer, no uploads, no re-encoding.

**Live app: <https://cinesync.harshvardhan0.in>**

Watch a movie from your own hard drive with friends, in perfect sync. The host opens a room and picks a local file; everyone else preloads it directly from the host over WebRTC, then watches in lockstep with a video call, chat, reactions, and playback requests beside the movie.

- **Host-led playback** — only the host can play, pause, or seek. Everyone else follows frame-accurately. The host can drive it from the bar or the keyboard: `Space` toggles play/pause, `←`/`→` jump five seconds back/forward.
- **Hand over the crown** — the host can transfer room ownership to any online member who has finished caching, straight from the nav bar.
- **Original quality, no waiting** — the file streams peer-to-peer, not uploaded or re-encoded. Playback starts after the opening packets arrive; the rest keeps caching in the background while you watch.
- **Manual resync** — if one device drifts or gets stuck, its Sync button snaps that player back to the host's live position.
- **Subtitles & audio tracks** — pick the tracks baked into the uploaded file from the player menu. CineSync reads them directly (MP4/MOV via `mp4box`, MKV/WebM via `matroska-subtitles`, audio via `mediabunny`), so embedded subtitles and alternate audio languages work even where browsers expose only one audio track. Local `.vtt`/`.srt` files still load on any device.
- **Built-in party call** — a mesh WebRTC video call with your own tile smaller than the others.
- **Chat, reactions, requests** — everyone can message, float emoji over the movie, and ask the host to pause or play.
- **Reconnect friendly** — a dropped tab can rejoin the same seat without re-downloading the movie.

## Quick start

Requires Node 18+ (Node 22 recommended). Camera/mic need `localhost` or HTTPS.

```bash
npm install
npm run dev
```

Open <http://localhost:5173>. This starts:

- Vite on `5173` (the client, with a proxy for `/socket.io`)
- the signaling server on `3001`

Create a room, copy the invite link, and have a friend open it on another device. For the best experience use Chrome or Edge and headphones (so the call audio does not echo the movie).

## Production

```bash
npm run build
PORT=3001 npm start
```

`npm start` serves the built client and the signaling server together on one port. Put it behind HTTPS — browsers only expose camera/mic on secure origins (or `localhost`).

### Environment

| Variable | Where | Purpose |
| --- | --- | --- |
| `PORT` | server | HTTP/signaling port (default `3001`) |
| `VITE_ICE_SERVERS` | client build | JSON array of `RTCIceServer` objects. STUN defaults are built in; add a TURN server for restrictive networks. |

Example `.env` (read by Vite at build/start time):

```bash
VITE_ICE_SERVERS=[{"urls":"stun:stun.l.google.com:19302"},{"urls":"turn:turn.example.com:3478","username":"user","credential":"pass"}]
```

For LAN or internet testing, a tunnel with HTTPS is the quickest path (Cloudflare Tunnel, ngrok, Caddy, etc.). Reverse-proxy WebSocket upgrades for `/socket.io`.

## Deployment

CineSync is live at **[cinesync.harshvardhan0.in](https://cinesync.harshvardhan0.in)**.

| | |
| --- | --- |
| App | <https://cinesync.harshvardhan0.in> |
| Hosting | Render — Node web service (Singapore, free plan) |
| Signaling origin | <https://cinesync-1kji.onrender.com> |
| DNS | `CNAME cinesync → cinesync-1kji.onrender.com` |
| Health check | `GET /api/health` |

The apex `harshvardhan0.in` and `www` serve a separate site, so CineSync lives on the `cinesync` subdomain. It is one Node process: the built client and the Socket.IO signaling server share the same port, and movie bytes never touch the server.

Full instructions for Render, a VPS with Caddy, or Docker are in [`DEPLOY.md`](./DEPLOY.md); the repo includes a Render blueprint (`render.yaml`), a multi-stage `Dockerfile`, and systemd/Caddy examples.

## Tech stack

- **Client:** React 18 + TypeScript + Vite + Tailwind CSS
- **Server:** Node.js + Express + Socket.IO (rooms, chat, playback requests, signaling)
- **Media:** WebRTC mesh calls; WebRTC data channels for the peer-to-peer movie transfer
- **Streaming:** Origin Private File System cache + a byte-range service worker for play-while-caching

## How it works

1. **Room + signaling.** The Node server tracks rooms, members, the movie metadata, playback state, chat, and playback requests. It never sees the movie bytes. Clients estimate the server clock and use it to convert playback timestamps.
2. **Preload + play-while-caching.** The host opens a reliable, ordered WebRTC data channel to each peer. Files move in 64 KB chunks with backpressure and an ACK window. The host broadcasts `{ filename, size, mime, duration, transferId }`; each peer writes the bytes into the Origin Private File System (OPFS) through a worker that keeps a sync-access handle open, so the cache is readable while it is still growing. A service worker serves `/__cinesync_stream__/<transferId>` with HTTP byte ranges from that growing file. If the movie is an MP4 whose `moov` metadata sits at the end (not "faststart"), the host sends a 16 MB tail window first into a sidecar cache file, so the browser can parse the movie immediately instead of waiting for the whole download. RAM is the fallback when OPFS is unavailable.
3. **Stream-ready gate.** The room shows per-peer cache progress. As soon as a peer has the opening slice (8 MB–64 MB or 4% of the file, whichever is smaller), it reports `streamReady` and the host can press play; the transfer continues in the background until the OPFS cache holds every byte. While the download is still running, the service worker serves ranges from the early tail sidecar; once the sequential cache reaches a range it serves that from the main file instead. Playback keeps using that byte-range URL even at 100%, because it avoids loading a multi-gigabyte movie into renderer blob memory. If the worker cannot serve the stream, the peer waits for the full download and plays a blob from OPFS instead — and a media error can switch back to the blob as a last resort. The host cannot start until every online member has the complete file; the play button stays locked and shows the live cache percentage.
4. **Sync.** The host publishes `{ playing, position, at }` where `at` is server time. Peers compute the expected position, hard-seek if they drift more than about a second, and otherwise nudge `playbackRate` between 0.94× and 1.06×. The **Sync** button force-seeks a member to the host's current clock (and makes the host re-broadcast its position).
5. **Call.** Every pair of participants has an audio/video RTCPeerConnection (mesh). The host also initiates every connection so the file data channel always exists. Host↔peer offers are host-initiated; other pairs use a deterministic key ordering to avoid offer glare.
6. **Reconnect.** The browser tab keeps a stable client key in `sessionStorage`. The server holds a disconnected seat for 25 seconds. Rejoining with the same key preserves the seat; peers that already cached the movie announce it and skip the download.
7. **Tracks.** The player menu reads the actual container instead of relying on browser track APIs: audio languages are listed with `mediabunny` and remuxed to a stream-copied file when you switch; MP4/MOV subtitle samples are extracted with `mp4box` and MKV/WebM subtitles with `matroska-subtitles`, then converted to WebVTT in the browser. Local WebVTT/SRT sidecars still load on any device (SRT is converted in-browser). Track selection is local to each device, so nobody else's subtitles change.
8. **Host hand-over.** The host can give the crown to any online member who has the complete cache. The server updates `room.hostKey`, every client re-reads its role, and the new host serves the file from its own cached copy for anyone who joins later.

## Project layout

```
server/index.js            Socket.IO signaling, rooms, chat, requests, static serving
src/hooks/useWatchParty.ts Session state machine: peers, media, preload, sync, actions
src/lib/transfer.ts        Host chunk sender + OPFS receiver and play-while-caching
src/lib/opfsWriter.ts      OPFS sync-access-handle worker for the growing cache
src/lib/streamCache.ts     Service-worker registration + streaming URL helper
public/cinesync-sw.js      Byte-range streaming service worker
src/lib/mediaTracks.ts     Embedded audio/subtitle inspection, extraction and remuxing
src/lib/socket.ts          Socket singleton, clock sync, ack helper
src/components/            Landing and room UI (stage, call, chat, controls, tracks)
public/vendor/             matroska-subtitles parser (MIT) for MKV/WebM subtitles
```

## Notes and limits

- **Host stays online.** The host is the source of the movie. If the host leaves, the room closes. After a host reload the browser may release the local file handle; re-select the file to keep seeding.
- **Up to 8 people per room.** Mesh calls and host upload fan-out grow with each peer, so keep rooms small for HD.
- **File support** depends on the browser. MP4 (H.264/AAC) and WebM (VP9/Opus) are the safe choices; many browsers cannot decode MKV/HEVC.
- **Cache storage.** OPFS data lives under `cinesync-cache/`. Clear site data to reclaim space. A peer keeps the cached blob for the current movie only.
- **Play-while-caching** needs OPFS support *and* a service worker that can read OPFS (Chromium-based browsers). CineSync force-updates the worker and probes that ability at startup. If either is unavailable, the peer waits for the full download and then plays the complete cached file, so members still start at 100% instead of hanging on the preparing screen. Large movies stay on the byte-range stream so they never hit `ERR_BLOB_OUT_OF_MEMORY`.
- **MP4 metadata.** Non-"faststart" MP4 files keep `moov` at the end; CineSync prefetches a tail window so they still start early. The normal sequential pass then fills the whole file, and the final OPFS cache is byte-for-byte the original movie. The player keeps using the stream URL while watching; the service worker switches from the tail sidecar to the complete main cache as soon as it catches up.
- **Subtitles** — embedded MP4/MOV (`tx3g`, `wvtt`) and MKV (`S_TEXT/UTF8`, SSA/ASS) tracks are extracted on demand and rendered as WebVTT; `.srt` sidecars are converted automatically. Very exotic formats (for example TTML/`stpp`) fall back to the sidecar loader. Sidecar choices are per-device.
- **Audio tracks** — switching works by demuxing the chosen language to a stream-copied file in-browser (an alternate-audio MP4/WebM is built from the cached movie). This needs a Chromium-based browser with WebCodecs and roughly the movie's size in free memory, so very large files (over ~1.5 GB) keep the default audio track.
- **Host hand-over** requires the receiving member to have fully cached the movie; the menu greys out anyone who is still downloading.
- **Privacy.** Movie bytes and call media go directly between browsers. The server only relays signaling, room state, chat, reactions, and playback requests.
- **TURN.** STUN alone fails on some symmetric NATs. Supply TURN through `VITE_ICE_SERVERS` for reliable connections across networks.
