# PlayoutServer

A local playout server that turns folders of video files into 24/7 H.264/MP3 MPEG-TS streams. Each channel plays its episode playlist through FFmpeg and sends the stream over UDP to a DEXIN IP-to-QAM DVB-C unit, which modulates it onto cable. A React dashboard controls every channel, and the server keeps all configuration in a local SQLite file.

---

## What it does

- **Multiple independent channels.** Each channel has its own media folder, episode playlist, stream output (IP, port, bitrate, resolution), and start/stop state.
- **Playlist playback.** Scan a folder for `.mp4` or `.mxf` files, reorder them, and optionally loop the playlist when the last episode finishes.
- **FFmpeg stream engine.** Each running channel is one FFmpeg process that encodes to H.264 video and MP3 audio, muxes to MPEG-TS (one program per channel, SPTS), and sends it to the configured UDP destination.
- **Network interface selection.** The server lists the host's network interfaces and lets you choose the source NIC/IP. The chosen address is passed to FFmpeg as `-localaddr`.
- **Stream health and logs.** Per-channel state (active/idle/error), a live log viewer for FFmpeg output, and a System Status page with CPU, memory, and per-stream summaries.
- **DEXIN QAM panel.** Stores the DVB-C settings (frequency, symbol rate, modulation, channel mapping) for reference. These are configured on the DEXIN unit itself.
- **FFmpeg command preview.** Shows the exact command a channel will run, which helps with debugging.

---

## Architecture

| Layer | Technology |
|---|---|
| Frontend | React 19, Vite 7, Tailwind CSS 4, shadcn/ui, wouter, recharts |
| API | tRPC 11 over Express 4 (all calls under `/api/trpc`), superjson transport |
| Database | SQLite (`playout.db`) via Drizzle ORM and `@libsql/client` |
| Media | FFmpeg / FFprobe (bundled through `ffmpeg-static` and `ffprobe-static`) |
| Tests | Vitest |

The server and the built client are served by one process (`dist/index.js`). In development, `tsx watch` runs the server directly and Vite serves the client.

### Layout

```
client/src/
  pages/            Channels, ChannelDetail, Outputs, Configuration, Usage, SystemStatus
  components/       PlayoutLayout (sidebar shell), OutputDestination, Sparkline, ui/*
  App.tsx           Routes
server/
  routers.ts        tRPC procedures: channels, episodes, streamConfig, network, nicConfig,
                    folderScan, usage, logs, systemStatus
  db.ts             Database helpers
  dbInit.ts         Schema creation and seeding of channels 1 and 2
  streamEngine.ts   Spawns, tracks, and stops the FFmpeg process per channel
  ffmpeg.ts         Builds the FFmpeg command line
  netTargets.ts     Output address validation and NIC handling
  streamHealth.ts   Channel state and health tracking
  mediaIngest.ts    Scanning and converting media files
  mediaProbe.ts     FFprobe wrapper
  usage.ts          Usage counters
  systemInfo.ts     CPU, memory, and interface stats
  outputTest.ts     Output connectivity test
  uploadRoute.ts    Media upload endpoint
  _core/            Framework plumbing (Express setup, tRPC context, env, Vite bridge)
drizzle/schema.ts   Table definitions
shared/             Shared constants
deploy/             systemd unit files for running as a service
data/               Local secrets directory (not committed)
media/              Local media library (not committed)
```

### Database tables

- `channels`: channel name, folder, loop setting, and state
- `episodes`: the playlist for each channel, with playback order
- `stream_configs`: output IP, port, bitrate, resolution, and codec per channel
- `qam_configs`: DVB-C reference settings and the selected source IP
- `stream_logs`: FFmpeg output and events per channel

On first start, the server creates `playout.db` in the project folder and seeds channels 1 and 2.

---

## Running it

### Requirements

- Node.js 20 or newer (22+ is recommended on Windows)
- pnpm (`npm install -g pnpm`)
- FFmpeg with `libx264` and `libmp3lame`. The bundled `ffmpeg-static` covers the server. A system FFmpeg must be on `PATH` if you run it another way.

Check the encoders:

```bash
ffmpeg -hide_banner -encoders | grep -E 'libx264|libmp3lame'
```

### Install

```bash
pnpm install
```

### Development

```bash
pnpm dev
```

Open `http://localhost:3000`. The port comes from the `PORT` environment variable and defaults to 3000.

### Production

```bash
pnpm build
PORT=3000 NODE_ENV=production node dist/index.js
```

`pnpm build` runs `vite build` for the client and esbuild to bundle the server into `dist/index.js`. Run `pnpm build` again after any client change, because the server serves the files in `dist/public`.

To run as a Linux service, see `deploy/playout.service` (system service) and `deploy/playout.user.service` (user service). For Windows setup and Task Scheduler/NSSM auto-start, see `WINDOWS_SETUP.md`.

### Tests

```bash
pnpm test     # Vitest
pnpm check    # TypeScript type check
```

---

## Configuring a channel

1. Open **Channels** and choose a channel (1 and 2 are seeded).
2. Enter the media folder path **on the server**, then choose **Scan & Add**.
3. Confirm the episode list, and keep **Loop playlist** on if you want continuous playback.
4. On **Configuration**, pick the source NIC. Use auto-detect if you are unsure.
5. In the channel's stream settings, set the output IP and port, codec H.264, resolution (`1080p`, `720p`, or `SD`), and bitrate (5 to 10 Mbps).
6. Save the stream configuration, then start the channel.

Each channel must use its own output IP and port. Two channels sending to the same destination will conflict.

### Output to VLC for testing

Open VLC, choose **Open Network Stream**, and enter the channel's UDP URL:

```text
udp://@<output-ip>:<output-port>
```

The `@` makes VLC listen on that address. The NIC you selected must be on the same network as the VLC machine, or VLC will fail with a socket bind error on an address the machine does not own.

---

## Network notes

- The DEXIN unit should receive one SPTS MPEG-TS stream per UDP destination.
- If the server has several NICs, select the one connected to the DEXIN network on **Configuration** before starting channels. FFmpeg then sends from that address.
- Keep the UDP destination on a routed network the DEXIN unit can reach. Check firewall rules if no packets arrive.
- Stream ports are per channel, so give each channel its own port even when the IP is shared.

---

## Troubleshooting

- **No episodes after scan:** the folder path must exist on the server (not on the browser computer), and files must end in `.mp4` or `.mxf`.
- **Black video:** confirm FFmpeg lists `libx264`, use `1080p`/`720p`/`SD` from the UI, and check the channel's FFmpeg log.
- **No audio:** confirm `libmp3lame` is available and that the generated command contains `-c:a libmp3lame`.
- **No UDP packets:** check the output IP and port, the selected NIC, firewall rules, and that the DEXIN unit is on the same routed network.
- **VLC: "socket bind error: Cannot assign requested address":** the VLC machine does not own that address. Run VLC on a machine on the stream's network, or change the stream address.
- **Port already in use:** change `PORT`, or stop the process that holds it.
- **Login / OAuth warning at startup:** `OAUTH_SERVER_URL` is not set. Set it if you use the built-in sign-in.

---

## Environment variables

| Variable | Purpose |
|---|---|
| `PORT` | HTTP port (default 3000) |
| `NODE_ENV` | `development` or `production` |
| `OAUTH_SERVER_URL` | OAuth server base URL (needed for sign-in) |
| `VITE_APP_ID` | OAuth application ID |
| `JWT_SECRET` | Session cookie signing secret |
| `OWNER_OPEN_ID` | OAuth ID of the owner account |
| `DATABASE_URL` | Optional MySQL connection string. Not needed; the app uses SQLite |

Do not commit `.env` files. The file `data/qam-credentials.key` holds the at-rest encryption key for the modulator login, and it is excluded in `.gitignore`.

---

## Documentation

- `UBUNTU_SETUP.md`: Ubuntu install, two-channel setup, VLC verification, and DEXIN handoff
- `WINDOWS_SETUP.md`: Windows 10 install and auto-start
- `todo.md`: feature checklist
