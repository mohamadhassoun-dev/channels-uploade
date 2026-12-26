# PlayoutServer

A local 24/7 TV playout server that turns folders or browser uploads of video into continuous **MPEG-TS (SPTS)** streams and sends them over **UDP** to an IP-to-QAM DVB-C modulator (for example a DEXIN NDS3332) or to **VLC** for monitoring.

Everything is controlled from a browser dashboard: channels, playlists, uploads, stream settings, network interface selection, output IP/ports, live status, logs, and usage. Configuration is stored locally in SQLite (`playout.db`); no MySQL or external database is required.

---

## Table of contents

1. [What it does](#what-it-does)
2. [How it works — data flow](#how-it-works--data-flow)
3. [Tools and requirements](#tools-and-requirements)
4. [Installation and running on any OS](#installation-and-running-on-any-os)
5. [IP addresses explained — IP in and IP out](#ip-addresses-explained--ip-in-and-ip-out)
6. [How to generate / choose output IPs and ports](#how-to-generate--choose-output-ips-and-ports)
7. [VLC monitoring and testing](#vlc-monitoring-and-testing)
8. [Using the dashboard](#using-the-dashboard)
9. [Media folders, uploads, and conversion](#media-folders-uploads-and-conversion)
10. [Public NAS folder (browser share)](#public-nas-folder-browser-share)
11. [Logo / watermark overlay](#logo--watermark-overlay)
12. [Going live — complete checklist](#going-live--complete-checklist)
13. [Auto-start, services, and recovery](#auto-start-services-and-recovery)
14. [Database and files](#database-and-files)
15. [Environment variables](#environment-variables)
16. [Architecture and project layout](#architecture-and-project-layout)
17. [Development and verification](#development-and-verification)
18. [Troubleshooting](#troubleshooting)
19. [Platform notes and limitations](#platform-notes-and-limitations)

---

## What it does

- **Many independent channels.** Create and manage up to 1,000 channels. Each channel has its own playlist, output IP/port, bitrate, resolution, and start/stop state.
- **Continuous playlist playback.** Scan a server folder or upload videos; reorder episodes; loop the playlist when the last episode ends.
- **Skip / custom play.** From the dashboard you can skip the current running episode and move to the next one, or pick any episode to play immediately.
- **Pause and resume.** Pausing keeps the exact playlist position; Resume continues from there. Start from episode 1 and Restart are also available.
- **Automatic media normalization.** Any container/codec FFmpeg can decode can be uploaded. Files that are not safe for FFmpeg's concat demuxer are converted once to a normalized H.264/AAC MP4 in a `.playout` cache folder.
- **FFmpeg stream engine.** Each active channel runs its own FFmpeg process that:
  - reads the playlist in real time (`-re`),
  - burns in the EdenLink logo overlay,
  - encodes H.264 video (`libx264`, baseline profile) and MP3 audio (`libmp3lame`),
  - muxes MPEG-TS (one program per channel — SPTS),
  - sends it to `udp://<output-ip>:<output-port>` with 1,316-byte TS datagrams (7 × 188 bytes).
- **Network selection and validation.** Pick the built-in PCI network card, or let **Auto-select** choose the card on the modulator's subnet. The source address is passed to FFmpeg as `-localaddr`. Destinations outside every local subnet are rejected so packets do not leave through the wrong card.
- **Modulator discovery.** **Find Modulator** sweeps local networks and lists devices that answer, so you can pick the modulator and assign it to every channel with consecutive ports.
- **Optional second/VLC destination.** Duplicate the same encoded stream to a second UDP address with FFmpeg's `tee` muxer (for example to a multicast group for VLC monitoring).
- **Live health, logs, and usage.** Channel status (LIVE / IDLE / PAUSED / ERROR / STARTING / STOPPING), pacing/network warnings, byte counters, hourly usage history, and FFmpeg logs.
- **Output test.** Send a short 4-second test MPEG-TS stream to the saved destination and see which interface actually carried traffic.

---

## How it works — data flow

```text
                    ┌──────────────────────────────────────────────────────┐
  Operator /        │  Browser dashboard (same PC or LAN)                  │
  browser  ────────▶│  http://<server-ip>:3000                             │
                    │  Channels, uploads, configuration, logs, outputs     │
                    └───────────────┬──────────────────────────────────────┘
                                    │ HTTP (TCP 3000)
                                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ PlayoutServer (Node.js + Express + tRPC)                                │
│                                                                         │
│  SQLite playout.db ── channels, episodes, stream_configs, logs, usage   │
│                                                                         │
│  Media in:                                                              │
│    • POST /api/upload?channelId=N&filename=clip.mkv (raw body)          │
│    • Folder path on the server + Scan & Add                             │
│    • Converted/cached copy in <folder>/.playout/*.playout.mp4           │
│                                                                         │
│  StreamEngine (one FFmpeg per active channel):                          │
│    concat playlist /tmp/playout_ch<id>.txt                              │
│    -re → logo overlay → libx264 + libmp3lame → MPEG-TS                 │
│    -localaddr <server-NIC-IP>                                           │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ UDP (MPEG-TS SPTS)
                                ▼
                 ┌──────────────────────────────────┐
                 │ DEXIN IP-to-QAM DVB-C modulator  │
                 │ or VLC / another UDP receiver    │
                 └───────────────┬──────────────────┘
                                 │ RF (DVB-C cable) — configured on DEXIN itself
                                 ▼
                       TVs / set-top boxes / cable network
```

**Important:** PlayoutServer creates the MPEG-TS stream and sends it over IP/UDP. The RF side — frequency, symbol rate, modulation, QAM channel mapping — is configured on the DEXIN modulator, not by this app. The QAM fields stored in the database are reference values only.

### Playback details

- Episodes are played through FFmpeg's **concat demuxer**. A playlist file is generated in the OS temp folder (`playout_ch<channelId>.txt`).
- With **Loop playlist** enabled, the playlist loops continuously. Without loop, the channel stops after the last episode.
- **Skip current episode** rebuilds playback starting at the next valid episode. If the current episode is the last one, it wraps to episode 1.
- **Play custom episode** starts at the selected episode, plays from there to the end of the playlist, then returns to the normal loop starting at episode 1 (if loop is enabled). If loop is disabled, it stops after the last episode.
- Only files that actually exist on disk are counted as valid episodes when playback starts.
- Pausing stops FFmpeg but saves the position; Resume uses the saved elapsed time to find the right episode and offset.
- Channels that were `active` or `starting` when the server stopped are auto-resumed after restart. On Linux, orphaned FFmpeg processes from a crashed server are cleaned up at startup.

---

## Tools and requirements

### Required

| Tool | Why it is needed | Notes |
|---|---|---|
| **Node.js 20+** | Runs the server and builds the dashboard | Node 22+ recommended, especially on Windows. Check with `node -v`. |
| **pnpm 10+** | Installs dependencies and runs project scripts | `npm install -g pnpm`. The project pins `pnpm@10.4.1` in `packageManager`. |
| **PlayoutServer source** | The application itself | Clone this repository. |
| **Web browser** | Dashboard, channel management, uploads | Chrome, Edge, Firefox, Safari. |
| **Network card (NIC)** | Sends MPEG-TS to the modulator | Use a built-in PCI/onboard Ethernet card. The app deliberately excludes USB network adapters from output selection. |
| **IP-to-QAM modulator** | Receives UDP MPEG-TS and outputs DVB-C RF | DEXIN NDS3332 or compatible; configured separately for RF/QAM settings. |
| **Disk space** | Media files, uploads, converted copies, `playout.db`, logs | Keep media and database on local/stable disks; NAS can be used as upload root if mounted reliably. |

### Bundled through npm (no separate FFmpeg install normally needed)

| Package | What it provides |
|---|---|
| `ffmpeg-static` | A bundled FFmpeg executable with H.264 (`libx264`) and MP3 (`libmp3lame`) support. |
| `ffprobe-static` | A bundled FFprobe executable used to read duration, codecs, resolution, and timebase. |

FFmpeg resolution order in `server/ffmpeg.ts`:

1. `FFMPEG_PATH` / `FFPROBE_PATH` environment variable (explicit override)
2. Bundled `ffmpeg-static` / `ffprobe-static` binary from `node_modules`
3. Well-known install locations (`/usr/bin`, `/usr/local/bin`, `/opt/homebrew/bin`, `/snap/bin`, `C:\ffmpeg\bin\ffmpeg.exe`, `%ProgramFiles%\ffmpeg\bin\ffmpeg.exe`, etc.)
4. Directories in `PATH`

If you prefer system FFmpeg, install it and make sure `ffmpeg` and `ffprobe` are on `PATH`, or set `FFMPEG_PATH` and `FFPROBE_PATH` to the full executable paths. A system FFmpeg should include `libx264` and `libmp3lame`:

```bash
ffmpeg -hide_banner -encoders | grep -E 'libx264|libmp3lame'
```

### Recommended / optional tools

| Tool | Purpose |
|---|---|
| **VLC** | Open `udp://...` streams on a PC to monitor channels without a TV/QAM receiver. |
| **`ip` and `ping`** (Linux) | Used by **Find Modulator** discovery (`ip neigh`) and subnet sweep. `IP_BINARY` can override the `ip` path. |
| **`nmcli` / `ip` / Netplan / NetworkManager** (Linux) | Assign a static IPv4 address to the server NIC. |
| **PowerShell / `ncpa.cpl`** (Windows) | Assign a static IPv4 address and add firewall rules. |
| **systemd** (Linux) | Run PlayoutServer automatically as a user or system service. |
| **Task Scheduler or NSSM** (Windows) | Run PlayoutServer automatically at boot as a task or service. |
| **launchd** (macOS) | Run PlayoutServer automatically on login/boot. |
| **`curl` / `ffprobe`** | Optional command-line diagnostics. |

---

## Installation and running on any OS

### 1. Get the project

```bash
git clone <your-repository-url> channels-uploade
cd channels-uploade
```

(Use the actual GitHub URL of your fork/repository.)

### 2. Install dependencies (all operating systems)

```bash
pnpm install
```

On Windows or pnpm 10, if prompts appear about build scripts, run:

```bash
pnpm approve-builds
```

Allow build scripts for `ffmpeg-static` and `esbuild` so the bundled FFmpeg binary and server bundler work.

### 3. Run in development

```bash
pnpm dev
```

This starts the server (`tsx watch`) and Vite development integration on port `3000`. Open:

```text
http://localhost:3000
```

or from another device on the LAN:

```text
http://<server-lan-ip>:3000
```

### 4. Build and run production

```bash
pnpm build
pnpm start
```

Or explicitly:

```bash
PORT=3000 NODE_ENV=production node dist/index.js
```

On Windows PowerShell:

```powershell
$env:PORT=3000
$env:NODE_ENV="production"
node dist\index.js
```

Or simply:

```powershell
pnpm start
```

`pnpm build` runs `vite build` for the React dashboard into `dist/public` and bundles the server into `dist/index.js`. Run `pnpm build` again after changing client or server code, because production serves the built files from `dist/`.

The server listens on all network interfaces by default, so other PCs on the LAN can open `http://<server-ip>:3000`. The port comes from `PORT` (default `3000`). If the preferred port is busy, the server tries the next available port up to `PORT + 19`; check the console output for the actual URL.

---

### Linux (Ubuntu / Debian recommended)

#### Install runtime packages

```bash
sudo apt update
sudo apt install -y curl git ffmpeg iproute2 iputils-ping
# Install Node.js 20+ (NodeSource example for Node 22 LTS):
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
sudo npm install -g pnpm
```

FFmpeg from apt is optional because `ffmpeg-static` is bundled, but installing it provides a fallback and diagnostic tools.

#### Install and run

```bash
cd /opt/playout_server        # or your chosen install directory
pnpm install
pnpm build
PORT=3000 pnpm start
```

#### Open the firewall

```bash
sudo ufw allow 3000/tcp
# If ufw is enabled:
sudo ufw status
```

The dashboard and uploads use TCP 3000. Outbound UDP stream packets do not need an inbound firewall rule, but your LAN/router must allow the server to send UDP to the modulator/group and port.

#### Run as a systemd service

Example system unit `/etc/systemd/system/playout.service`:

```ini
[Unit]
Description=Playout streaming server (IPTV -> DEXIN QAM)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=playout
Group=playout
WorkingDirectory=/opt/playout_server
ExecStart=/usr/bin/node dist/index.js
Environment=NODE_ENV=production
Environment=PORT=3000
Restart=always
RestartSec=5
# Kill FFmpeg children together with the server; startup also cleans Linux orphans.
KillMode=control-group
TimeoutStopSec=20

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now playout
sudo systemctl status playout
```

Make sure the service user can read media folders and write the upload/conversion folders.

A user service example is in `deploy/playout.user.service`:

```bash
mkdir -p ~/.config/systemd/user
cp deploy/playout.user.service ~/.config/systemd/user/playout.service
# Edit WorkingDirectory and ExecStart to match your actual paths/node binary.
systemctl --user daemon-reload
systemctl --user enable --now playout
loginctl enable-linger "$USER"   # keep user services running after logout/reboot
```

**Note:** the files in `deploy/` contain example paths from the original installation (`/home/playout/channels-uploade` and a specific nvm Node path). Change them to your user, directory, and Node binary before enabling them. The desktop launcher `deploy/run-playout.sh` and `deploy/playout.desktop` are optional desktop examples; adjust their paths for your machine.

#### Static IP on Linux (example)

If the modulator is at `192.168.0.101/24`, the server NIC needs an address in the same subnet, for example `192.168.0.50/24`.

Temporary (until reboot), using `ip`:

```bash
sudo ip addr add 192.168.0.50/24 dev eno1
sudo ip link set eno1 up
```

Check the interface name with `ip -br addr` or `nmcli device status`. With NetworkManager:

```bash
nmcli connection show
# Example (replace connection name and interface):
sudo nmcli connection modify "Wired connection 1" \
  ipv4.method manual \
  ipv4.addresses 192.168.0.50/24 \
  ipv4.never-default yes
sudo nmcli connection up "Wired connection 1"
```

Do not add a default gateway on the modulator-only NIC if your management/WAN uses another NIC. Keep the management interface separate.

---

### Windows 10 / 11

#### Install tools

1. Install **Node.js 22 LTS or newer** from <https://nodejs.org/> (includes npm).
2. Open **PowerShell** or **Command Prompt** and install pnpm:

   ```powershell
   npm install -g pnpm
   ```

3. Verify:

   ```powershell
   node -v
   pnpm -v
   ```

FFmpeg/FFprobe are provided by `ffmpeg-static`/`ffprobe-static`, so a manual `C:\ffmpeg` install is normally not required. If you want a system fallback:

```powershell
winget install Gyan.FFmpeg
```

#### Install and run

```powershell
cd C:\playout
pnpm install
pnpm approve-builds
pnpm dev
```

Open `http://localhost:3000` (or `http://<server-ip>:3000`).

Production:

```powershell
pnpm build
$env:NODE_ENV="production"
$env:PORT="3000"
pnpm start
```

#### Windows Firewall

Allow inbound dashboard/upload traffic on TCP 3000 (PowerShell as Administrator):

```powershell
New-NetFirewallRule -DisplayName "PlayoutServer HTTP 3000" `
  -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow
```

Outbound UDP does not normally need a rule, but if you have strict outbound firewall policies, allow the Node/FFmpeg executable UDP traffic to your modulator subnet/ports.

#### Set a static IP on Windows (example)

Use `ncpa.cpl` → adapter → **Properties** → **Internet Protocol Version 4 (TCP/IPv4)** → **Use the following IP address**:

- IP: `192.168.0.50` (if DEXIN is `192.168.0.101`)
- Subnet mask: `255.255.255.0`
- Gateway: leave blank for a direct modulator link, or use your LAN gateway if required.

PowerShell alternative (run as Administrator; find adapter name with `Get-NetAdapter`):

```powershell
New-NetIPAddress -InterfaceAlias "Ethernet" -IPAddress 192.168.0.50 -PrefixLength 24
```

If you need to replace an existing address, use `Set-NetIPAddress` or remove the old address first. Keep Wi-Fi/other adapters separate from the modulator network.

#### Auto-start on Windows

**Task Scheduler** — create `C:\playout\start-playout.bat`:

```bat
@echo off
cd /d C:\playout
set NODE_ENV=production
set PORT=3000
node dist\index.js >> .prod.log 2>&1
```

Create a Task Scheduler task triggered **At startup** (or **At log on**), run it with highest privileges if needed, set **Start in** `C:\playout`, and enable **Run whether user is logged on or not** if appropriate.

**NSSM (service)** — example (run as Administrator):

```bat
nssm install PlayoutServer "C:\Program Files\nodejs\node.exe" "C:\playout\dist\index.js"
nssm set PlayoutServer AppDirectory C:\playout
nssm set PlayoutServer AppEnvironmentExtra NODE_ENV=production PORT=3000
nssm start PlayoutServer
```

Disable sleep/hibernation on a playout PC (Power Options) and allow Node/FFmpeg through the firewall.

#### Discovery note on Windows

Automatic **Find Modulator** scanning relies on Linux-style neighbor inspection (`ip neigh`). On Windows, network discovery may return no devices or limited results. You can still:

- type the modulator's IP directly in **Find Modulator** → **Output IP**, or
- use **Configuration → Output Destination** or the channel's **Stream** tab to enter the output IP/port manually.

The rest of the application (streaming, uploads, conversion, dashboard) works normally on Windows.

---

### macOS, other Unix systems, WSL, and containers

The app is plain Node.js plus bundled FFmpeg, so the generic commands work on macOS and most Linux/Unix systems:

```bash
pnpm install
pnpm approve-builds   # if pnpm prompts
pnpm dev              # development
# or
pnpm build && PORT=3000 NODE_ENV=production pnpm start
```

- On macOS, Homebrew (`brew install node pnpm`) is the usual way to install Node and pnpm. FFmpeg is bundled via `ffmpeg-static`; system FFmpeg install is optional.
- Open `http://localhost:3000` or `http://<mac-lan-ip>:3000`.
- `launchd` can run `node dist/index.js` with `WorkingDirectory` set to the project folder for auto-start.
- For WSL2, remember that UDP multicast/unicast to a LAN modulator can be affected by WSL's virtual network. For production playout, install natively on Linux/Windows, or configure bridged networking and routing carefully.
- **Containers (Docker/Podman) are not shipped with a Dockerfile**, but the app can run in a generic Node 20+ container if you:
  - expose TCP 3000 for the dashboard/uploads,
  - mount the media/upload folder(s) and a writable working directory for `playout.db`,
  - ensure outbound UDP to the modulator network/ports and multicast (if used) are routed correctly (host networking is often easiest on Linux).
- Network discovery uses the `ip` command (`iproute2`) and `ping` on Linux. On macOS/other systems, discovery may be limited; enter the modulator IP manually.

---

## IP addresses explained — IP in and IP out

There are several different addresses in a playout setup. Do not mix them up.

| Direction / role | Address | Default / example | Purpose |
|---|---|---|---|
| **Inbound dashboard/API** | `http://<server-LAN-IP>:3000` | `http://192.168.100.79:3000` | Browser opens the dashboard, sends control actions, and uploads videos over **HTTP/TCP 3000**. |
| **Server source NIC (“stream out” source)** | Server static IPv4, e.g. `192.168.0.50/24` or `192.168.100.79/24` | Selected in **Configuration**; passed to FFmpeg as `-localaddr` | The network card/IP that sends UDP packets to the modulator. It must be in the same subnet as the destination (for unicast). |
| **Primary output destination (“IP out”)** | `outputIp:outputPort` per channel | `192.168.0.101:1234` (unicast) or `239.100.0.1:1234` (multicast) | Where FFmpeg sends the MPEG-TS SPTS UDP stream. The DEXIN modulator receives this on its IP-to-QAM input, or VLC listens to it. |
| **Optional secondary / VLC destination** | `secondaryIp:secondaryPort` | e.g. `239.100.0.1:1234` or another UDP receiver | When set, the same encoded stream is duplicated with `tee` to both primary and secondary UDP targets. Useful for monitoring while sending to DEXIN. |
| **Media input (“IP in” from files/network)** | HTTP upload or mounted NAS/local folder | Browser upload to `:3000`, or server path `/srv/playout/channel1`, `C:\Media\channel1` | Media enters through the dashboard's upload endpoint or a server-visible folder/NAS mount. Media is not pulled from another IP protocol such as RTSP. |
| **DEXIN RF output** | DVB-C frequency/QAM | Configured on DEXIN device itself | Modulator converts the received UDP SPTS into cable TV channels. PlayoutServer does not send RF. |

### Real-world network plan examples

**Example A — one DEXIN input IP, consecutive ports (simplest unicast plan):**

| Device | IP | Notes |
|---|---|---|
| Server built-in NIC `eno1` / `Ethernet` | `192.168.0.50/24` | Static IP in the same `/24` subnet as DEXIN. Select it in **Configuration**. |
| DEXIN modulator | `192.168.0.101/24` | Configured on the DEXIN unit (static or DHCP reservation). |
| Channel 1 | `192.168.0.101:1234` | DEXIN input port 1234 |
| Channel 2 | `192.168.0.101:1235` | DEXIN input port 1235 |
| Channel N | `192.168.0.101:(1233 + N)` | Example: Channel 10 → `192.168.0.101:1243` |

**Example B — separate DEXIN input IPs per channel (if the modulator has multiple input IPs):**

| Channel | Output |
|---|---|
| Channel 1 | `192.168.0.101:1234` |
| Channel 2 | `192.168.0.102:1234` |
| Channel 3 | `192.168.0.103:1234` |

**Example C — multicast group plan (also convenient for VLC monitoring):**

| Channel | Output destination | VLC URL |
|---|---|---|
| Channel 1 | `239.100.0.1:1234` | `udp://@239.100.0.1:1234` |
| Channel 2 | `239.100.0.2:1235` | `udp://@239.100.0.2:1235` |
| Channel 10 | `239.100.0.10:1243` | `udp://@239.100.0.10:1243` |

In this example the multicast formula is: channel `N` → group `239.100.0.N`, port `1233 + N`. Multicast groups are in `224.0.0.0`–`239.255.255.255` (`224.0.0.0/4`). The DEXIN modulator and any VLC monitor must join the same group and port; ensure IGMP snooping/querier or multicast routing is configured on switches/routers if they are not on the same simple L2 segment.

### How the app validates addresses

- An output destination is saved only if:
  - it is a valid IPv4 address and port `1`–`65535`, and
  - it is a **multicast** address (`224.0.0.0/4`), **or**
  - at least one local non-loopback, non-USB IPv4 interface is on the same subnet as the destination.
- If a unicast destination is outside all local subnets, saving fails with a message listing the server's actual interfaces/subnets. This prevents FFmpeg from happily streaming out the wrong card where the modulator never receives it.
- On Linux, the server additionally checks the kernel route for the selected NIC/source IP and warns/refuses if another interface would actually carry the traffic.
- Each channel's primary destination must be unique (`IP:port` tuple). If channels share one DEXIN IP, give every channel a different port.
- If the output IP is unreachable at the link layer (no ARP response), UDP writes can stall/backpressure. **Test Output** has a watchdog so it returns an error instead of hanging.

### Static IP planning rules

1. Put the server's built-in NIC and the DEXIN modulator on the same subnet (or use multicast with proper routing/IGMP).
2. Do not reuse an address already used by the DEXIN, router, or another device. Pick an unused host address, e.g. `.50` when DEXIN is `.101`.
3. Keep the dashboard/management network separate from the modulator network where possible. If you use one NIC for both, it still needs an address on the modulator's subnet.
4. For a direct cable between the server NIC and DEXIN with no DHCP server, both sides must have **static IPs** in the same subnet. Example: server `169.254.95.50/16` and DEXIN `169.254.95.118/16` (the placeholder often seen in the UI), or server `192.168.0.50/24` and DEXIN `192.168.0.101/24`.
5. The app ignores USB network adapters for stream output. Use the built-in PCI/onboard Ethernet port.

---

## How to generate / choose output IPs and ports

**There is no random IP generator.** The IP addresses come from your planned LAN/multicast scheme; the app helps you discover the modulator and automatically builds the per-channel destination list.

### Method 1 — Find Modulator + Assign to all channels (automatic assignment)

Best when the DEXIN is plugged into the same local network segment as the server:

1. Plug the modulator into the built-in NIC's switch/port and give the server NIC a static IP on that subnet (see above).
2. Open **Configuration**.
3. In **Find Modulator**, press **Scan network**.
   - On Linux, the server pings every host in each local `/24` and reads the kernel neighbor/ARP table; devices that answer are listed with IP, MAC, NIC, and subnet.
   - This can take several seconds depending on network size.
4. Click the DEXIN device in the list (or type its IP in **Output IP**).
5. Set **First port** (default `1234`).
6. Press **Assign to all channels**.

The app saves consecutive ports for every channel in channel-number order:

```text
Channel 1 → <picked IP>:1234
Channel 2 → <picked IP>:1235
Channel 3 → <picked IP>:1236
...
Channel N → <picked IP>:(1233 + N)
```

Ports are written to `stream_configs` and shown on the Channels page and Outputs page. If the DEXIN is configured to listen on a different port scheme, adjust individual channels manually instead.

### Method 2 — Manual per-channel destination

Use this when you know the exact IP/port or automatic discovery is unavailable (for example on Windows):

- **Configuration → Output Destination**: choose the network interface/subnet, enter Output IP and Port, press **Save**, then optionally **Test Output**.
- Or open a channel → **Stream** tab → **Output Destination** row or **Output IP Address** / **Output Port** fields → **Save Stream Config**.

Use unique `IP:port` per channel. Example: all channels to DEXIN `192.168.0.101` with ports `1234`, `1235`, `1236`, …

### Method 3 — Multicast group assignment

1. Pick a multicast range, e.g. `239.100.0.0/24`.
2. Assign channel `N` a group such as `239.100.0.N` and port `1233 + N`.
3. Save each channel's output (multicast destinations are accepted without a matching local subnet).
4. Configure the DEXIN input to join the same group/port, or use VLC: `udp://@239.100.0.1:1234`.
5. Optional: on a channel card, click the pencil next to **VLC:** to set a separate secondary destination (`secondaryIp` / `secondaryPort`). The stream engine uses FFmpeg `tee`, sending the same stream to both primary and secondary destinations.

### How to see and verify the chosen IPs

- **Channels** page: every card shows its `outputIp:outputPort`, protocol/resolution/bitrate, and an editable `VLC: udp://...` line.
- **Configuration** page: **Stream Output Summary** table lists all channels' output IP, port, bitrate, resolution, protocol, and the source IP/NIC carrying them.
- **Outputs** page: shows destination, VLC URL, protocol, **Leaving via** interface/source IP, bytes sent and live rate, and **Sending** status. "Sending" requires FFmpeg to be actively writing bytes and a positive rate.
- **Output test** (`Test Output` on Configuration/Channel Stream tab): sends 4 seconds of test MPEG-TS to the saved destination and reports bytes sent and per-interface traffic on Linux.

---

## VLC monitoring and testing

VLC URL rules used by the dashboard (`client/src/lib/vlcUrl.ts`):

- **Multicast destination:** `udp://@239.100.0.1:1234` — VLC joins the multicast group.
- **Unicast destination:** `udp://@:1234` — VLC binds/listens on every local interface for that UDP port. Running `udp://@192.168.0.101:1234` on a PC that does not own `192.168.0.101` fails with `socket bind error: Cannot assign requested address`.
- For testing on the server itself or a PC on the same LAN, multicast groups are the easiest. For unicast monitoring, either run VLC on the destination host or receive the stream through the same network/NAT path.

Steps in VLC:

1. **Media → Open Network Stream**.
2. Enter the VLC URL from the channel card.
3. Press **Play**.
4. If you see video/audio, the stream is being encoded and delivered. Check the channel's **Logs** tab and **Outputs** page for rate/interface details.

On Linux, verify packets leaving the server with tools such as `tcpdump`/`iftop` if needed, for example capturing UDP on the output port. Check firewall/router rules and multicast/IGMP configuration if VLC on another machine sees nothing.

If you set the optional **secondary VLC destination** (`secondaryIp`/`secondaryPort`), the channel sends to both primary and secondary via `-f tee`. Do not set the secondary to the exact same IP:port as the primary unless you intend duplicate packets; use a distinct monitor destination or multicast group.

---

## Using the dashboard

### Channels page (`/` or `/channels`)

- **Power button** in the header: puts the server on air — resumes paused channels from their saved position and starts idle channels from the top.
- **New Channel**: create a channel with a name and optional number `1`–`1000`; new channels get a default stream config row.
- **Resume All / Pause All / Start All** style bulk actions (see the toolbar buttons):
  - **Resume All** continues every stopped channel from its saved position.
  - **Pause All** stops all live channels while keeping their positions.
- **Search and status filter**: filter by name/number or ALL / ACTIVE / PAUSED / IDLE / ERROR. Pagination displays 24 cards per page (important for large 1,000-channel setups).
- **Each channel card** shows:
  - channel number/name (click pencil to rename),
  - output `IP:port`,
  - editable **VLC** line (pencil next to VLC),
  - live status badge (`LIVE`, `IDLE`, `PAUSED`, `ERROR`, `STARTING`, `STOPPING`),
  - Now Playing / episode name and progress bar,
  - resolution / bitrate / protocol,
  - health warnings for active channels (pacing, network backpressure, interface problems),
  - controls:
    - **Idle/error:** Start (from episode 1), Resume if paused, and **Play custom episode** (list icon).
    - **Active:** Pause (keeps position), **Skip current episode** (skip-forward icon), **Play custom episode**, Restart.
- **Skip current episode** starts the next valid episode immediately. On the last episode it wraps to episode 1.
- **Play custom episode** opens a dialog that loads that channel's episode list only when opened (fast for 1,000 channels). It shows episode number, filename, server file path, duration, and a `PLAYING` badge for the current episode. Click any episode to start the channel from its beginning. If the episode is not the first one, playback runs from there to the end of the playlist, then the normal loop returns to episode 1.
- **Delete channel** (trash icon) stops the stream and deletes the channel, its playlist, stream config, logs, and conversion job. Video files on disk are not deleted.

### Channel detail page (`/channels/<id>`)

- Status card: LIVE/IDLE/ERROR, Now Playing, progress, Start / Resume / Restart / Pause.
- **Episodes / Playlist** tab:
  - episode list with filename, path, duration, reorder up/down, remove,
  - **Logo applied / No logo** badge per episode (whether the global logo file is available for overlay),
  - direct video upload from the browser (`POST /api/upload`),
  - **Scan & Add** / import from folder: enter a server-side folder path and add new video files not already in the playlist,
  - **Convert all** runs background normalization for existing episodes that are not concat-safe; progress is polled and shown per episode/logs.
- **Stream** tab:
  - Output Destination row: pick the reachable network, output IP, port, **Save**, **Test Output**,
  - manual Output IP Address, Output Port, Bitrate (5–10 Mbps), Resolution (`1080p` = 1920×1080, `720p` = 1280×720, `SD` = 720×576), Protocol (`UDP` recommended / `RTP`),
  - saves per-channel stream config.
  - **Note:** the stream engine always builds a `udp://` URL for DEXIN compatibility; the protocol selector is kept in configuration/UI for compatibility. Use UDP.
- **FFmpeg command** tab: preview the generated single-file FFmpeg command for the channel (useful for debugging encoder/network setup).

### Configuration page (`/configuration`)

- **Network Interface (NIC)** card:
  - lists all IPv4 interfaces with name, address, netmask, MAC, PCI/USB badge, recommended/reachable flags, and NO IPv4 hints for ports without addresses,
  - **Select** a built-in non-USB card (USB adapters are disabled/excluded),
  - **Auto-select**: picks the interface on the configured output subnet (Linux also verifies kernel routing),
  - **Refresh**: re-scan interfaces.
- **Find Modulator** card:
  - **Scan network**: sweep local networks and list answering devices,
  - **Clear all outputs**: stops every channel and clears all destinations (confirm dialog) so you can re-assign after plugging in the modulator,
  - pick/enter output IP, first port, **Assign to all channels**.
- **Output Destination** card: per-channel destination rows with network selector, IP, port, Save, Test Output.
- **Stream Output Summary** table: all channels' IP/port/bitrate/resolution/protocol and source IP/NIC.

### Outputs page (`/outputs`)

Table of every channel with destination, VLC URL, protocol label, **Leaving via** (NIC + source IP from live state), bytes sent and live Mbps rate, and Sending/Not sending status. Use this to confirm traffic is actually flowing.

### Logs page (`/logs`)

Per-channel FFmpeg output and server events: start/stop, upload/conversion results, output changes, errors, restart/auto-resume messages, output test results.

### Data Usage page (`/usage`)

Hourly-to-all-time output byte volume per channel (derived from FFmpeg output counters and usage buckets).

### System Status page (`/system`)

Server uptime, CPU/memory, active/error channel counts, source IP/NIC summary, per-stream health and stats, and configured output destinations.

---

## Media folders, uploads, and conversion

### Supported input files

Folder scan/import and upload accept a broad list of video extensions (`server/mediaTypes.ts`):

```text
.mp4 .m4v .mov .mkv .avi .webm .ts .m2ts .mts .mpg .mpeg .mxf .wmv .flv
.ogv .3gp .vob .dv .asf .f4v .rm .rmvb .divx .m2v
```

Anything FFmpeg can decode is a candidate. Upload endpoint checks the extension, probes the file, converts if necessary, then adds it to the channel's episodes.

### Folder scan / import

- Folder paths are **on the server**, not on the browser PC.
- Linux example: `/srv/playout/channel1` or `/mnt/nas/channels/channel1`.
- Windows example: `C:\PlayoutMedia\channel1` or `\\server\share\channel1`.
- Use **Scan & Add** on the channel page. It lists video files, probes durations, skips files already in the playlist (same path), and adds new ones.
- Keep media readable by the user running PlayoutServer (and writeable if conversion `.playout` cache is needed there).

### Browser uploads

The channel Episodes tab has a file picker that sends each file to:

```text
POST /api/upload?channelId=<id>&filename=<encoded filename>
Content-Type: application/octet-stream
```

- The raw body is streamed to a temporary file on disk instead of buffering the entire video in memory; multi-GB uploads are supported as long as disk space and upload timeout/network allow.
- Filenames are sanitized (path separators/control characters removed); existing files are never overwritten (`foo.mp4` → `foo-1.mp4`).
- Upload target folder resolution:
  1. If `PLAYOUT_UPLOAD_DIR` (environment) or `~/.playout-upload-dir` (file containing a directory path) is configured, uploads go to `<root>/channel-<channelNumber>/`. The root must contain a marker file `.playout-upload-ready` (for example `touch /mnt/qnap/.playout-upload-ready`); if the mount is missing/not ready, offline upload returns a clear 503 error instead of silently writing to local disk.
  2. Otherwise, uploads go to the channel's configured `folderPath`.
  3. If the channel has no folder path, uploads fall back to `<project>/media/channel-<channelId>/`, and the channel's folder path is updated to that folder.
- Channel creation automatically creates the per-channel folder when the configured upload root is ready.
- Successful uploads insert an episode and schedule a playlist refresh for active channels; the dashboard then shows the new episode.

### Automatic conversion for concat safety

FFmpeg's concat demuxer expects consistent codecs, raster, and timebases between files on a channel. On upload/import/convert-all:

1. FFprobe reads video/audio codecs, width/height, duration, and timebases.
2. A file is considered **concat-safe** if it has H.264 video, AAC/MP3 audio (or no audio), and matches the channel's first playlist episode's raster/timebases (when a reference exists).
3. If not safe, it is converted to H.264/AAC MP4 and cached as:

   ```text
   <source folder>/.playout/<filename stem>.playout.mp4
   ```

   - H.264 video of the same raster can be copied while container/timebase/audio are normalized (fast).
   - Other codecs/resolutions are re-encoded with libx264 + AAC to match the reference raster, 25 fps, yuv420p.
   - Output is written to a `.part.mp4` temp file and renamed on success so a killed conversion never leaves a broken file that looks complete.
4. For browser uploads, the original upload is removed after successful conversion; folder imports keep source files.

Conversion runs in the background for **Convert all**, with progress shown per episode and in the Logs page. Restart active channels after converting existing episodes so FFmpeg uses the new files.

### Upload folder configuration examples

Linux (environment variable in a service or `.env`):

```bash
PLAYOUT_UPLOAD_DIR=/mnt/qnap/PlayoutUploads
touch /mnt/qnap/PlayoutUploads/.playout-upload-ready
```

or configure once per user with a file in the home directory:

```bash
printf '%s\n' /mnt/qnap/PlayoutUploads > ~/.playout-upload-dir
touch /mnt/qnap/PlayoutUploads/.playout-upload-ready
```

Windows: set `PLAYOUT_UPLOAD_DIR` in the service/task environment (e.g. `D:\PlayoutUploads`), or create `%USERPROFILE%\.playout-upload-dir` containing the folder path, and create the marker file `.playout-upload-ready` in that root folder.

### Public NAS folder (browser share)

The server can expose **one dedicated folder** on the NAS as a password-protected web page so you can open it from another device (phone, laptop, etc.) without exposing the dashboard or the channel folders.

- **NAS folder:** `<upload root>/Public`. In the current QNAP mount (`/home/playout/PlayoutUploads`) this is `/home/playout/PlayoutUploads/Public`.
- **URL (same LAN):** `http://192.168.8.73:3000/public/` (or `http://192.168.100.79:3000/public/` if your device is on the `192.168.100.x` network).
- **Public URL (any Wi-Fi / mobile data):** `https://photographer-portions-marsh-naples.trycloudflare.com/public/` — served through a Cloudflare Quick Tunnel with HTTPS, so no router port forwarding is needed.
- **Login:** username `admin`, password `admin@123` (HTTP Basic auth; the browser prompts on first visit).
- **What you can do:** browse folders, open/play media files inline, download files, upload files (streamed directly to the NAS, including multi-GB files), create subfolders, and delete files or folders (folder deletion is recursive and asks for confirmation in the browser).
- **Isolation:** only the `Public` folder is served; paths outside it, hidden files, and traversal (`..`) are rejected. The NAS readiness marker is still required, so an unmounted share returns **503** instead of writing to local disk.
- **Configuration overrides:** `PLAYOUT_PUBLIC_DIR` (folder to serve), `PLAYOUT_PUBLIC_USER` (default `admin`), and `PLAYOUT_PUBLIC_PASSWORD` (default `admin@123`).
- **Tunnel service:** `deploy/cloudflared-playout.service` runs `cloudflared tunnel --url http://127.0.0.1:3000` as the user service `cloudflared-playout`. The binary lives at `.tools/cloudflared/cloudflared` (downloaded separately, ignored by git). The free Quick Tunnel URL is random and **changes whenever the tunnel service restarts**; read the current one with:

  ```bash
  journalctl --user -u cloudflared-playout --no-pager | grep -Eo 'https://[a-z0-9-]+\.trycloudflare\.com' | tail -1
  ```

  For a permanent custom URL, create a named Cloudflare Tunnel with your own domain/account, or use a VPN. Cloudflare's free plan may limit very large uploads (around 100 MB); browsing and downloads are not affected by that limit.

### Public folder REST API

The same Public folder is available as a JSON API under `/public/api`, using the same HTTP Basic auth (`admin` / `admin@123`). Replace `<base>` with the LAN or public URL (for example `https://photographer-portions-marsh-naples.trycloudflare.com/public`).

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/public/api/files?path=subfolder` | List a folder (empty/omitted `path` = root) |
| `GET` | `/public/api/info?path=file.mp4` | File/folder metadata |
| `GET` | `/public/api/file?path=file.mp4[&download=1]` | Download/open a file (supports HTTP Range) |
| `POST` | `/public/api/upload?path=subfolder&filename=clip.mp4` | Raw stream upload; auto-renames if the name exists |
| `PUT` | `/public/api/file?path=subfolder/file.mp4[&overwrite=0]` | Raw stream write to an exact path |
| `POST` | `/public/api/folder?path=parent&name=NewFolder` | Create a subfolder (parent must exist) |
| `POST` | `/public/api/move?from=a.txt&to=folder/b.txt[&overwrite=0]` | Move or rename |
| `POST` | `/public/api/copy?from=a.txt&to=folder/b.txt[&overwrite=0]` | Copy a file or folder |
| `DELETE` | `/public/api/item?path=folder-or-file` | Delete a file or folder recursively |

```bash
BASE="https://photographer-portions-marsh-naples.trycloudflare.com/public"
AUTH="admin:admin@123"

# List root
curl -u "$AUTH" "$BASE/api/files"

# Create folder, upload a file, download it, then delete it
curl -u "$AUTH" -X POST "$BASE/api/folder?path=&name=clips"
curl -u "$AUTH" -X PUT --data-binary @video.mp4 "$BASE/api/file?path=clips/video.mp4"
curl -u "$AUTH" -OJ "$BASE/api/file?path=clips/video.mp4&download=1"
curl -u "$AUTH" -X DELETE "$BASE/api/item?path=clips"
```

All endpoints require auth and only expose files inside `Public`; path traversal and hidden (dot-prefixed) paths are rejected.

### Public folder MCP server

The server exposes a **Streamable HTTP MCP endpoint** at:

- **URL:** `https://photographer-portions-marsh-naples.trycloudflare.com/public/mcp` (or `http://192.168.8.73:3000/public/mcp` on LAN)
- **Auth header:** `Authorization: Basic YWRtaW46YWRtaW5AMTIz` (base64 of `admin:admin@123`; regenerate if you change the password)
- **Transport:** stateless Streamable HTTP, JSON responses, `POST` only.

Use it as a remote/HTTP MCP server in your client (the exact config key names vary by client; point it at the URL and add the Authorization header). Example generic config:

```json
{
  "mcpServers": {
    "playout-public-nas": {
      "type": "http",
      "url": "https://photographer-portions-marsh-naples.trycloudflare.com/public/mcp",
      "headers": {
        "Authorization": "Basic YWRtaW46YWRtaW5AMTIz"
      }
    }
  }
}
```

Available tools: `list_directory`, `get_item_info`, `read_file`, `write_file`, `create_folder`, `delete_item`, `move_item`, and `copy_item`. `read_file` returns UTF-8 text or base64 for small files (default 1 MB limit, configurable up to 20 MB); use the REST API or WebDAV for large media uploads/downloads. Tool results include relative `publicUrl` and `apiUrl` links.

Test the handshake with curl:

```bash
curl -u "admin:admin@123" -X POST \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' \
  https://photographer-portions-marsh-naples.trycloudflare.com/public/mcp
```

### Mount as a folder with WebDAV

The Public folder is also served over **WebDAV** so laptops and phones can mount it as a network folder:

- **Public URL:** `https://photographer-portions-marsh-naples.trycloudflare.com/public/dav/`
- **LAN URL:** `http://192.168.8.73:3000/public/dav/` (or `http://192.168.100.79:3000/public/dav/`)
- **Username / password:** `admin` / `admin@123`
- **Supported operations:** list (`PROPFIND`), download/stream (`GET`/`HEAD`), upload/overwrite (`PUT`), create folder (`MKCOL`), move/rename (`MOVE`), copy (`COPY`), delete (`DELETE`), and basic `LOCK`/`UNLOCK` for clients such as Windows WebDAV.

**Windows:** open File Explorer → **This PC** → **Map network drive** and enter `https://photographer-portions-marsh-naples.trycloudflare.com/public/dav/`, or run:

```powershell
net use Z: https://photographer-portions-marsh-naples.trycloudflare.com/public/dav/ /user:admin admin@123 /persistent:yes
```

Windows may require the **WebClient** service to be running. Its default 50 MB WebDAV upload limit can be raised in the registry at `HKLM\SYSTEM\CurrentControlSet\Services\WebClient\Parameters\FileSizeLimitInBytes` (set to `0xffffffff`).

**macOS:** in Finder use **Go → Connect to Server** (`Cmd+K`) with `https://photographer-portions-marsh-naples.trycloudflare.com/public/dav/`, or use a WebDAV client such as Cyberduck/Mountain Duck.

**Linux:** in GNOME Files use **Connect to Server** with `davs://photographer-portions-marsh-naples.trycloudflare.com/public/dav/` (KDE: `webdavs://...`), or mount with `davfs2`:

```bash
sudo mount -t davfs https://photographer-portions-marsh-naples.trycloudflare.com/public/dav/ /mnt/playout-public
```

**Android / iPhone:** stock Files apps may not support WebDAV; use a WebDAV-capable file manager such as **Cx File Explorer**, **Solid Explorer**, **Owlfiles**, **Documents by Readdle**, or **FE File Explorer**, add a WebDAV connection, and enter the URL and credentials above.

**Caveats:** WebDAV uses the same password and exposes write/delete operations, so change the default password before relying on it publicly. Cloudflare's free tunnel limits request uploads to roughly 100 MB (large downloads/browsing are unaffected); the LAN URL avoids Cloudflare limits. Windows WebDAV has its own 50 MB default upload limit unless raised as noted. Hidden (dot-prefixed) files/folders are intentionally not exposed.

### Chat with Buffy (browser terminal)

The Public page now has a **Chat with Buffy** button (top toolbar and floating bottom-right) that opens a browser terminal at:

- **Public URL:** `https://photographer-portions-marsh-naples.trycloudflare.com/public/buffy-terminal/`
- **LAN URL:** `http://192.168.8.73:3000/public/buffy-terminal/`
- **Auth:** the same Public page HTTP Basic login (`admin` / `admin@123` by default).

This is **not an external AI API**. It runs the installed **Freebuff CLI** directly on the server in a `ttyd` terminal, using the server's existing Freebuff login and model. You type to Buffy in your browser instead of using a terminal on the desktop.

- **Pasting images and files:** paste a screenshot/image directly into the terminal, drag and drop files, or click **Attach image / file** in the top-right corner. The file is uploaded to `references/chat-uploads/` on the server and its path is inserted into the Freebuff prompt; add your text and press Enter. Freebuff can then read the image/file and your text in the same chat. Limit: 25 MB per file. Normal text paste works as usual.

- The terminal service is `ttyd-buffy.service` (user systemd service). It listens only on `127.0.0.1:7681`; the Express server authenticates `/public/buffy-terminal/` and proxies the page, assets, and WebSocket through the same Cloudflare tunnel.
- ttyd binary: `.tools/ttyd/ttyd` (ignored by git).
- Install/restart:

  ```bash
  cp deploy/ttyd-buffy.service ~/.config/systemd/user/ttyd-buffy.service
  systemctl --user daemon-reload
  systemctl --user enable --now ttyd-buffy
  systemctl --user restart ttyd-buffy playout
  ```

- Check logs: `journalctl --user -u ttyd-buffy -f`.

**Session note:** Multiple browser clients can connect to ttyd, but each connection starts its own Freebuff CLI instance. If a second session reports `Freebuff session over`, close the desktop Freebuff terminal and reconnect the website terminal.

**Security note:** this terminal runs Freebuff with access to the project and server commands, so it is only as safe as the Public page password. Change the default `admin@123` password (`PLAYOUT_PUBLIC_PASSWORD` in `.env`) and do not share the login with untrusted users.

---

## Logo / watermark overlay

- The default logo is **`server/assets/edenlink-logo.png`** (committed with the project).
- Every channel stream burns the logo into the top-left area using FFmpeg `overlay`:
  - logo width ≈ 11% of the output width (minimum 48 px),
  - margin ≈ 1.5% of output width, shifted slightly right,
  - decoded once and repeated with `eof_action=repeat:repeatlast=1`, which avoids expensive input looping and keeps CPU usage low across long playlists/1,000 channels.
- Override the logo path with `PLAYOUT_LOGO_PATH=/full/path/to/logo.png` (useful for a custom watermark). Resolution order: env `PLAYOUT_LOGO_PATH`, `<project>/server/assets/edenlink-logo.png`, assets next to the bundled server/`dist`.
- If no logo file exists, the overlay is skipped automatically and episode rows show **No logo**. When present, episode rows show **Logo applied**.
- The logo is applied to all channels on playback; the badge reflects whether the global overlay file is available, not whether the channel is currently live.
- To disable the logo entirely, remove/rename the logo file (and unset `PLAYOUT_LOGO_PATH`). To change it, replace `server/assets/edenlink-logo.png` or set `PLAYOUT_LOGO_PATH`.

---

## Going live — complete checklist

### 1. Install and start the server

- Install Node 20+, pnpm, and clone the project.
- Run `pnpm install` (and `pnpm approve-builds` if prompted).
- Development: `pnpm dev`. Production: `pnpm build` then `pnpm start`.
- Open `http://localhost:3000` or `http://<server-ip>:3000`. Verify the dashboard loads.

### 2. Prepare the network

- Connect the server's built-in NIC to the same switch/subnet as the DEXIN modulator (or configure multicast routing/IGMP).
- Assign the server NIC a static IPv4 address on that subnet (Linux/Windows examples above).
- Connect to the dashboard from the same PC or LAN and log in if you later add authentication in front of it (there is no built-in user login in this version; restrict port 3000 with firewall/VPN).

### 3. Configure the source NIC

- Open **Configuration → Network Interface**.
- Click **Auto-select**, or click the built-in (PCI, non-USB) card that has an address on the modulator's subnet.
- Confirm the banner shows the selected NIC name and source IP; FFmpeg will use `-localaddr <source IP>`.

### 4. Discover / enter the modulator and assign destinations

- Open **Configuration → Find Modulator**.
- Press **Scan network** (Linux best; on Windows enter the IP manually if nothing is listed).
- Select the DEXIN device / enter its IP, set **First port** (default `1234`), and press **Assign to all channels**.
- Alternatively, use **Output Destination** per channel: choose the network, enter Output IP and Port, **Save**, then **Test Output** to send a 4-second test stream.
- Verify every channel has a unique `IP:port`. Use multicast `239.x.x.x` if you want easy VLC monitoring or multiple receivers.
- Confirm the DEXIN modulator is configured to receive the same UDP IP/ports/groups; configure its RF/QAM frequency/symbol rate/modulation/service mapping on the DEXIN device.

### 5. Create/choose channels and add media

- Open **Channels**. Create channels with **New Channel** as needed (up to 1,000).
- Open a channel → **Episodes** tab:
  - Upload videos with the file picker, or
  - Enter the server-side folder path and use **Scan & Add**, or
  - Add/reorder episodes manually.
- Watch conversion progress if files need normalization; confirm durations and filenames appear.
- Ensure **Loop playlist when all episodes finish** is enabled if you want 24/7 continuous playback.
- Optionally use dashboard **Skip current** and **Play custom episode** to test switching.

### 6. Configure stream quality and save

- Channel **Stream** tab (or Configuration Output Destination):
  - bitrate 5–10 Mbps (recommended; MPEG-TS muxrate is set slightly above video+audio),
  - resolution `1080p`, `720p`, or `SD`,
  - protocol `UDP` (engine always outputs UDP),
  - output IP/port,
  - press **Save Stream Config**.

### 7. Start playback and verify

- On the Channels page, press **Start** on a channel or the top **Power** button to start/resume all channels.
- Status should become **LIVE** with current episode/progress updating.
- Open **Outputs**: verify destination, source NIC/IP under **Leaving via**, bytes sent increasing, live rate, and **Sending** badge.
- Open **Configuration → Stream Output Summary** to confirm NIC/source and outputs.
- Test with VLC using the channel's VLC URL, or verify the signal on the DEXIN/modulator and TVs.
- Use **Logs** and channel health warnings if anything is not flowing.

### 8. Make it persistent

- Set up auto-start as described in [Auto-start, services, and recovery](#auto-start-services-and-recovery).
- Ensure the server does not sleep, the desktop session does not kill it (use a system service where possible), and media/NAS paths are mounted automatically on boot.
- Confirm after a reboot that channels auto-resume (channels stored as active/starting are resumed by the stream engine).

---

## Auto-start, services, and recovery

### Linux

- System service example in `deploy/playout.service` or `/etc/systemd/system/playout.service`; user service example in `deploy/playout.user.service`.
- Replace example paths (`/home/playout/channels-uploade`, nvm Node path, user `playout`) with your paths and Node binary (`which node`).
- `systemctl --user` services need lingering enabled (`loginctl enable-linger "$USER"`) to survive logout.
- Desktop launcher example: `deploy/playout.desktop` runs `deploy/run-playout.sh`, which starts the user service or falls back to `node dist/index.js` and opens `http://localhost:3000/`. Adjust hardcoded paths for your machine before installing the desktop file into `~/.local/share/applications/` or `~/Desktop/`.

### Windows

- Task Scheduler startup task or NSSM service using `start-playout.bat` / `node dist\index.js` examples above.
- Ensure the working directory is the project folder so `playout.db`, `.playout.lock`, server assets, and relative upload fallback resolve correctly.
- Allow Node through Windows Defender Firewall on the network profile used.
- Disable sleep/hibernate for 24/7 playout.

### Recovery behavior

- A lock file `.playout.lock` prevents two PlayoutServer instances from sharing one `playout.db`/spawning duplicate FFmpeg processes. A stale lock whose PID is not alive is replaced automatically.
- On startup, channel states are loaded from SQLite; channels marked `active` or `starting` are auto-resumed.
- On Linux, startup scans `/proc` for orphaned FFmpeg processes belonging to playlists (`playout_ch...`) and kills them, and removes old `/tmp/playout_ch*.txt` playlist files.
- If the server is stopped gracefully, active channels resume on next start. Use Pause/Pause All if you want channels to remain stopped after a restart (pause keeps position; idle channels start from top when started).

---

## Database and files

- **`playout.db`** (SQLite, created in the process working directory) stores:
  - `channels` — channel number/name, folder path, loop setting, status/current episode/progress,
  - `episodes` — playlist entries, filename, file path, sort order, duration,
  - `stream_configs` — output IP/port, secondary/VLC IP/port, bitrate, resolution, codec, protocol,
  - `qam_config` — selected source NIC/IP, reference QAM parameters, optional modulator credentials,
  - `qam_channel_map`, `app_meta`, `conversion_jobs`, `usage_hourly`, `stream_logs`, `users` (template table).
- First start creates/migrates tables automatically and seeds **one default channel** (`Channel 1`, output `192.168.0.101:1234`) on a fresh database. Existing databases keep their channels; no default channels are added later.
- **Do not commit** `playout.db*`, `media/`, `node_modules/`, logs, `data/qam-credentials.key`, or local `.playout` caches — they are runtime/local files (see `.gitignore`).
- Back up `playout.db` when the service is stopped (SQLite WAL files too if present: `playout.db-wal`, `playout.db-shm`). The database can grow with stream logs and usage data; plan disk space accordingly.
- Local runtime artifacts:
  - `.playout.lock` — single-instance PID lock,
  - `.prod.log` / `.dev.log` / `.launcher.log` — local logs,
  - `/tmp/playout_ch<channelId>.txt` — generated concat playlist files (recreated per run),
  - `<media folder>/.playout/*.playout.mp4` — converted playable cache files.

---

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port for dashboard, tRPC API, uploads. Server tries next free port up to `PORT + 19` if busy. |
| `NODE_ENV` | development when using `pnpm dev`; set `production` for built server | In development, Vite middleware serves client; in production, `dist/public` static files are served. |
| `PLAYOUT_UPLOAD_DIR` | unset | Root folder for browser uploads (NAS mount). Overrides `~/.playout-upload-dir`. Requires `.playout-upload-ready` marker inside root. Uploads go to `<root>/channel-<channelNumber>/`. |
| `PLAYOUT_LOGO_PATH` | unset | Optional full path to custom watermark PNG. If unset, uses `server/assets/edenlink-logo.png` when present. |
| `FFMPEG_PATH` | unset | Optional full path to custom `ffmpeg` executable; overrides bundled/static lookup. |
| `FFPROBE_PATH` | unset | Optional full path to custom `ffprobe` executable. |
| `IP_BINARY` | `/usr/sbin/ip` then `ip` | Optional path to `ip` command used by modulator discovery neighbor lookup on Linux. |
| `OAUTH_SERVER_URL`, `VITE_APP_ID`, `JWT_SECRET`, `OWNER_OPEN_ID` | unset | Legacy template sign-in variables. Not needed for normal local dashboard use; only set if you use the built-in OAuth login path. |
| `DATABASE_URL` | unset | Optional legacy MySQL connection string. Not needed; the app uses SQLite. |

You can put variables in a project-root `.env` file (loaded with `dotenv`) or set them in systemd/Task Scheduler/NSSM. Never commit `.env` or secret files.

---

## Architecture and project layout

| Layer | Technology |
|---|---|
| Frontend | React 19, Vite 7, Tailwind CSS 4, shadcn/ui, lucide-react, wouter, Recharts, tRPC React Query |
| API | tRPC 11 over Express 4 (`/api/trpc`), superjson transport; raw upload endpoint `POST /api/upload` |
| Database | SQLite (`playout.db`) via Drizzle ORM and `@libsql/client` |
| Media | FFmpeg / FFprobe bundled through `ffmpeg-static` and `ffprobe-static`; system FFmpeg fallback |
| Runtime | Single Node.js process serves API + built dashboard; one FFmpeg child per active channel |
| Tests | Vitest + TypeScript typecheck (`pnpm check`) |

```text
client/src/
  pages/            Channels, ChannelDetail, Configuration, Outputs, Logs, Usage, SystemStatus
  components/       PlayoutLayout, OutputDestination, ModulatorFinder, Sparkline, ui/*
  lib/              vlcUrl.ts (multicast vs unicast VLC URLs), trpc client
  App.tsx           Routes
server/
  _core/index.ts    Express setup, upload route, static/Vite serving, port selection, instance lock
  routers.ts        tRPC procedures: channels (including skipEpisode/playEpisode), episodes,
                    streamConfig, network, nicConfig, folderScan, usage, logs, systemStatus
  db.ts             Database connection/helpers
  dbInit.ts         SQLite schema creation/migrations and fresh-DB channel seed
  streamEngine.ts   Spawns/tracks/stops FFmpeg per channel, concat playlists, logo overlay,
                    pause/resume/skip/custom episode, health, auto-resume, Linux orphan cleanup
  ffmpeg.ts         FFmpeg/FFprobe binary resolution and missing-binary messages
  netTargets.ts     IPv4 subnet helpers, local NIC enumeration, USB exclusion, route checks
  outputDiscovery.ts Modulator discovery (local /24 ping + ARP neighbor scan on Linux)
  outputTest.ts     4-second MPEG-TS output self-test with interface traffic checks
  streamHealth.ts   Channel state/health helper types and warnings
  mediaIngest.ts    Media probing, concat-safety checks, transcoding/cache, sanitization
  mediaProbe.ts     FFprobe wrapper (codecs, dimensions, timebase, duration)
  mediaTypes.ts     Accepted video extensions
  uploadRoute.ts    Raw-body browser upload handler
  uploadPaths.ts    NAS upload root/marker/per-channel folder helpers
  usage.ts          Hourly usage buckets
  systemInfo.ts     CPU, memory, interface stats
drizzle/schema.ts   Drizzle table definitions
shared/             Shared constants
deploy/             Example systemd units, desktop launcher/icon
server/assets/      edenlink-logo.png (default stream watermark)
data/               Local secrets (gitignored; qam-credentials.key)
media/              Local fallback media (gitignored)
dist/               Production build output (server bundle + client assets)
README.md           This complete guide
UBUNTU_SETUP.md     Linux quick setup reference
WINDOWS_SETUP.md    Windows quick setup reference
```

### tRPC procedure reference (quick)

- `channels.list/get/create/update/delete/start/stop/restart/skipEpisode/playEpisode/resume/resumeAll/startAll/stopAll/liveStates`
- `episodes.list/add/remove/reorder/addBatch/importFromFolder/convertAll/conversionStatus/clearAll`
- `streamConfig.get/update/testOutput/clearAll/listAll/getFfmpegCommand`
- `network.listInterfaces/discover/autoSelect/selectInterface`
- `folderScan.list`, `nicConfig.getConfig`, `logs.*`, `usage.*`, `systemStatus.summary`

For direct API calls (e.g. debugging), tRPC batch pattern:

```bash
curl -sS -X POST 'http://127.0.0.1:3000/api/trpc/channels.skipEpisode?batch=1' \
  -H 'Content-Type: application/json' \
  -d '{"0":{"json":{"id":24}}}'
```

---

## Development and verification

```bash
pnpm install
pnpm dev          # development server + dashboard
pnpm check        # TypeScript type check (tsc --noEmit)
pnpm test         # Vitest suites
pnpm build        # vite build + esbuild server bundle
pnpm start        # production node dist/index.js
```

- After any client or server change, run `pnpm build` for production and restart the service.
- On a server restart, wait a few seconds before checking FFmpeg processes/streams; active channels auto-resume with ~400 ms spacing between channels.
- Keep `playout.db` and media out of git; use `git status` carefully if your checkout contains local runtime files.

---

## Troubleshooting

| Problem | Checks / fix |
|---|---|
| **Dashboard won't open** | Confirm `pnpm dev`/`pnpm start` is running and check the console for the actual port (it may increment if 3000 is busy). Use `http://localhost:3000` locally, `http://<server-ip>:3000` from LAN, and open TCP 3000 in the firewall. |
| **“Another playout server is already running” / lock error** | Only one server can use a given project/database. Stop the other process or remove a stale `.playout.lock` only after confirming its PID is dead. |
| **Port already in use** | Change `PORT`, or stop the process holding 3000. The app tries `PORT` through `PORT+19`. |
| **No episodes after Scan & Add** | Folder path must exist on the **server**, not the browser PC; files must have an accepted video extension; check permissions/read access. |
| **Upload fails** | For configured NAS root: ensure mount is present and `.playout-upload-ready` exists in the root; ensure write permissions; check channel exists; check disk space. If not using NAS root, ensure channel folder path is writable. Error JSON explains the target path. |
| **Upload conversion fails / “no video stream found”** | File may be audio-only/corrupt or unsupported by bundled FFmpeg. Try a standard MP4/MKV, check Logs, verify FFmpeg/FFprobe are resolved (`FFMPEG_PATH`/`FFPROBE_PATH`). |
| **Black video / decoder rejects stream** | Confirm `libx264` support; choose 1080p/720p/SD matching source; inspect channel Logs; ensure H.264 baseline stream and correct level (1080p uses level 4.0). |
| **No audio** | Confirm `libmp3lame` exists in resolved FFmpeg; source actually has audio; check FFmpeg command preview/logs for `-c:a libmp3lame`. |
| **No UDP packets / Outputs not “Sending”** | Check output IP/port, source NIC selected under Configuration, destination is on same subnet (or multicast), DEXIN is powered/cabled, firewall/router allows UDP, and Output Test result. On Linux verify kernel route/source binding. |
| **Saving output IP rejected “not reachable from this server”** | The unicast destination is outside every local non-USB interface subnet. Give the server NIC an address in that subnet, or use a multicast group (`224.0.0.0/4`), or fix the DEXIN IP to match your LAN plan. |
| **VLC: “Cannot assign requested address / socket bind error”** | You used `udp://@<unicast-ip>:port` on a machine that does not own that IP. For unicast use `udp://@:port`; for multicast use `udp://@<group>:port` on a machine joining that group. |
| **VLC receives nothing / packet truncated** | Ensure same subnet/multicast group and port; check firewall/IGMP snooping; the engine sends 1,316-byte TS datagrams (`?pkt_size=1316`) which is VLC/DVB friendly. Check rate/bytes on Outputs page. |
| **DEXIN sees no input / TV no signal** | Verify DEXIN is configured to receive the same UDP IP:port or multicast group; check its network settings/input mapping, and configure RF frequency/symbol rate/modulation/QAM service mapping on the DEXIN itself. Use VLC to prove the server end first. |
| **Logo not showing** | Check `server/assets/edenlink-logo.png` exists or `PLAYOUT_LOGO_PATH` is valid; episode badge should say `Logo applied`. Restart channel after changing logo file. Check permissions/readability. |
| **Find Modulator lists nothing** | On Linux ensure `iproute2`/`ip` and `ping` are installed and modulator is on a local subnet; check link/cable/IP subnet. On Windows/macOS auto-discovery is limited — enter the modulator IP manually. Use `IP_BINARY` if `ip` is in a nonstandard path. |
| **USB network adapter cannot be selected** | Output must use built-in PCI/onboard NIC by design; use that card's port and static IP. |
| **Skip/custom episode behavior unexpected** | Skip advances to next valid file and wraps at last episode. Play custom starts at selected episode and plays to end of playlist, then normal loop returns to episode 1. Only files present on disk are valid. If loop is disabled, playback stops after the end. |
| **Service stops after logout/reboot** | Use system/systemd service or NSSM/Task Scheduler, enable lingering for user service, disable sleep. Check service user permissions and paths. |
| **High CPU / overload** | 5–10 Mbps 1080p encoding is CPU-heavy; monitor System Status, limit channels/bitrate/resolution, ensure the server has adequate CPU/disk, and keep transcodes from running concurrently with many live 1080p streams. Logo overlay is single-decode/low-CPU. |
| **`OAUTH_SERVER_URL` warning at startup** | Only relevant if using the legacy OAuth login. Not needed for normal LAN dashboard usage; ignore or configure OAuth env vars. |
| **`playout.db` grew large** | Logs/usage accumulate; monitor disk, back up/compact when stopped. Avoid unindexed heavy log queries while live; plan maintenance window. |

---

## Platform notes and limitations

- **DEXIN QAM/RF control is external.** The app writes config reference fields and sends UDP MPEG-TS; it does not log into DEXIN to change frequency/QAM modulation. Configure the modulator's inputs and RF output on the device/web UI.
- **Stream transport is always UDP in the FFmpeg builder**, even if the UI protocol selector is set to RTP; this is intentional for DEXIN compatibility. Use UDP.
- **One SPTS program per channel.** Do not send two channels to the same UDP IP:port; use unique ports or unique IPs/groups.
- **No built-in user authentication** on dashboard/tRPC/upload endpoints in this version. It is designed for a trusted LAN. Restrict TCP 3000 with firewall rules, a VPN, or a reverse proxy with authentication before exposing it beyond your LAN.
- **Modulator discovery is Linux-centric** because it uses `ping` and `ip neigh`. Other OSes can still stream and manually set destinations.
- **USB NICs are excluded** from output selection; use the built-in card.
- **Windows/Linux/macOS supported through Node.js**; bundled FFmpeg binaries cover common platforms, with system FFmpeg/`FFMPEG_PATH` fallback. Container deployment is possible but requires routing UDP/multicast correctly.
- **Runtime data is local** (`playout.db`, media, logs, node_modules) and should never be committed; see `.gitignore`.
- **Example deployment files** under `deploy/` contain paths from a specific host; review and edit them before use.
