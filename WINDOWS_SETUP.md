# PlayoutServer — Windows 10/11 Quick Setup

For the complete guide (features, IP addressing, dashboard, Linux/macOS, troubleshooting), read [`README.md`](README.md). This file is the short Windows setup reference.

## Requirements

- Windows 10 or 11 (64-bit)
- Node.js 22 LTS or newer — <https://nodejs.org/>
- pnpm (`npm install -g pnpm`)
- Optional: system FFmpeg for fallback/diagnostics. FFmpeg and FFprobe are normally bundled by `ffmpeg-static`/`ffprobe-static`; no manual `C:\ffmpeg` path is required.
- Built-in Ethernet NIC connected to the modulator's network (USB network adapters are excluded by the app)
- IP-to-QAM modulator (DEXIN NDS3332 or compatible), configured separately for RF/QAM output
- VLC (optional) for testing UDP streams

## Install and run

Open **PowerShell**:

```powershell
cd C:\playout
pnpm install
pnpm approve-builds    # allow ffmpeg-static / esbuild build scripts if prompted
pnpm dev
```

Open `http://localhost:3000` in a browser. From another PC on the LAN, use `http://<server-ip>:3000`.

Production:

```powershell
pnpm build
$env:NODE_ENV="production"
$env:PORT="3000"
pnpm start
# or: node dist\index.js
```

The first start creates `playout.db` in the project folder and seeds **Channel 1** (default output `192.168.0.101:1234`). Existing databases keep their channels. No MySQL/external database is required.

## Firewall

Run PowerShell as Administrator to allow dashboard/uploads on TCP 3000:

```powershell
New-NetFirewallRule -DisplayName "PlayoutServer HTTP 3000" `
  -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow
```

Allow Node/FFmpeg outbound UDP to your modulator subnet if your firewall has strict outbound rules. Use the **Private** network profile for the playout LAN.

## Network and output IPs

1. Connect the built-in Ethernet NIC to the same switch/subnet as the DEXIN modulator.
2. Assign a static IPv4 address on that NIC. Example with DEXIN at `192.168.0.101/24`, server NIC at `192.168.0.50/24`:

   Open `ncpa.cpl` → adapter → **Properties** → **Internet Protocol Version 4 (TCP/IPv4)** → **Use the following IP address**:
   - IP address: `192.168.0.50`
   - Subnet mask: `255.255.255.0`
   - Default gateway: blank for a direct modulator link, or your LAN gateway if required

   PowerShell alternative (Administrator; check adapter name with `Get-NetAdapter`):

   ```powershell
   New-NetIPAddress -InterfaceAlias "Ethernet" -IPAddress 192.168.0.50 -PrefixLength 24
   ```

3. Open the dashboard → **Configuration**:
   - **Network Interface**: press **Auto-select** or select the built-in Ethernet card (non-USB). It is passed to FFmpeg as `-localaddr <server-ip>`.
   - **Find Modulator**: automatic sweep is Linux-centric and may list no devices on Windows. If needed, type the modulator IP into **Output IP** manually, set **First port** (default `1234`), and press **Assign to all channels**:

     ```text
     Channel 1 -> 192.168.0.101:1234
     Channel 2 -> 192.168.0.101:1235
     ...
     ```

   - Or configure each channel under **Output Destination** (network, IP, port, Save) and press **Test Output** to send a 4-second test stream.

For multicast testing/monitoring use a group in `224.0.0.0`–`239.255.255.255`, e.g. `239.100.0.N:1233+N`, with DEXIN and VLC joining the same group/port. See `README.md` for full IP planning.

## Configure channels and media

1. **Channels** → **New Channel** to add channels (up to 1,000).
2. Open a channel → **Episodes**:
   - Upload videos directly from the browser (raw streamed upload; large files supported subject to disk/network), or
   - Enter a server-side folder such as `C:\PlayoutMedia\channel1` or `\\server\share\channel1` and press **Scan & Add**.
3. Keep **Loop playlist** enabled for continuous playout.
4. **Stream** tab: set bitrate (5–10 Mbps), resolution (`1080p`, `720p`, `SD`), protocol `UDP`, output IP/port, then **Save Stream Config**.
5. Start the channel or use the top power button to start/resume all channels.
   - **Skip current** advances to the next episode (wraps at the end).
   - **Play custom episode** starts at any selected episode (plays to the end, then normal loop returns to episode 1).

The EdenLink logo from `server\assets\edenlink-logo.png` is overlaid on every stream (low-CPU single-decode overlay). Override with `PLAYOUT_LOGO_PATH`, or remove/rename the file to disable; episode rows show **Logo applied / No logo**.

## Optional upload folder (NAS/share)

Set an environment variable for the service/process:

```powershell
$env:PLAYOUT_UPLOAD_DIR="D:\PlayoutUploads"
```

Or create `%USERPROFILE%\.playout-upload-dir` containing the folder path. Create the readiness marker `.playout-upload-ready` inside that root folder. Uploads go to `channel-<channelNumber>` subfolders; if the marker/mount is missing, uploads return a clear error instead of writing locally. If no root is configured, uploads go to the channel folder or `media\channel-<id>`.

## VLC verification

Open VLC → **Media → Open Network Stream**:

- Multicast: `udp://@239.100.0.1:1234`
- Unicast: use the URL shown on the channel card, usually `udp://@:1234` (listen on all interfaces). Do not bind VLC to the remote unicast IP on a machine that doesn't own it.

If VLC shows video/audio, the server, encoder, and UDP path are working. For DEXIN issues, confirm the modulator is configured to receive the same UDP destination/group and port, and configure its RF frequency/modulation/service mapping on the DEXIN itself.

## Auto-start on Windows

Create `C:\playout\start-playout.bat`:

```bat
@echo off
cd /d C:\playout
set NODE_ENV=production
set PORT=3000
node dist\index.js >> .prod.log 2>&1
```

Add it to **Task Scheduler** with trigger **At startup** (or **At log on**), start-in `C:\playout`, and choose **Run whether user is logged on or not** if needed.

Or use **NSSM** as a Windows service (Administrator):

```bat
nssm install PlayoutServer "C:\Program Files\nodejs\node.exe" "C:\playout\dist\index.js"
nssm set PlayoutServer AppDirectory C:\playout
nssm set PlayoutServer AppEnvironmentExtra NODE_ENV=production PORT=3000
nssm start PlayoutServer
```

Disable sleep/hibernation on a 24/7 playout PC, and ensure media folders and network are available at boot.

## Troubleshooting quick checks

- **Dashboard unavailable:** check console/port (server tries next free port up to `PORT+19`), firewall TCP 3000, and that only one PlayoutServer instance runs against the database (`.playout.lock`).
- **FFmpeg missing:** run `pnpm approve-builds` and `pnpm install`, or install system FFmpeg (`winget install Gyan.FFmpeg`) and set `FFMPEG_PATH`/`FFPROBE_PATH`.
- **No UDP packets / DEXIN receives nothing:** output IP must be on the same subnet as the built-in NIC (or multicast with proper routing/IGMP); check Test Output, firewall, DEXIN input settings.
- **No episodes after scan:** folder is on the Windows server (not the browser PC); check path/permissions and video extension.
- **Upload fails:** ensure channel folder is writable; for configured upload root, ensure `.playout-upload-ready` exists and share is mounted.

See [`README.md`](README.md) for full details, IP planning, supported formats, conversion, logging, and platform notes.
