# PlayoutServer — Ubuntu / Linux Quick Setup

For the complete guide (features, IP addressing, dashboard, Windows/macOS, troubleshooting), read [`README.md`](README.md). This file is the short Linux setup reference.

## Requirements

- Ubuntu 22.04+ (or another modern Linux distribution)
- Node.js 20+ (22 LTS recommended)
- pnpm 10+
- FFmpeg with `libx264` and `libmp3lame` — normally supplied by the bundled `ffmpeg-static`/`ffprobe-static` npm packages; system FFmpeg is optional fallback/diagnostic
- A built-in (PCI/onboard) Ethernet NIC on the same subnet as the IP-to-QAM modulator (DEXIN NDS3332 or compatible)
- `iproute2` and `iputils-ping` for **Find Modulator** discovery

## Install

```bash
sudo apt update
sudo apt install -y curl git ffmpeg iproute2 iputils-ping
# Example: install Node.js 22 LTS from NodeSource
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
sudo npm install -g pnpm

cd /opt/playout_server     # or your chosen folder
pnpm install
```

FFmpeg is bundled via `ffmpeg-static`; installing apt FFmpeg is optional. If using system FFmpeg, verify encoders:

```bash
ffmpeg -hide_banner -encoders | grep -E 'libx264|libmp3lame'
```

## Run

Development:

```bash
pnpm dev
```

Production:

```bash
pnpm build
PORT=3000 NODE_ENV=production pnpm start
# or: PORT=3000 NODE_ENV=production node dist/index.js
```

Open `http://localhost:3000` or `http://<server-ip>:3000`.

The first start creates `playout.db` in the project folder and seeds **Channel 1** (output `192.168.0.101:1234`). Existing databases keep their channels. No MySQL/external database is needed.

Open the HTTP port if using ufw:

```bash
sudo ufw allow 3000/tcp
```

## Network and output IPs

1. Connect the built-in NIC to the modulator's network.
2. Give the server NIC a static IPv4 address on that subnet. Example with DEXIN at `192.168.0.101/24`:

   ```bash
   # Temporary until reboot:
   sudo ip addr add 192.168.0.50/24 dev eno1
   sudo ip link set eno1 up
   ```

   Or configure permanently with NetworkManager/Netplan. Keep management/WAN networking separate on another interface if possible.

3. In the dashboard, open **Configuration**:
   - **Network Interface**: press **Auto-select** or select the built-in NIC on the modulator subnet. It is passed to FFmpeg as `-localaddr <server-ip>`.
   - **Find Modulator**: press **Scan network** (sweeps local `/24` networks using ping + ARP neighbors), pick the DEXIN IP, set **First port** (default `1234`), and press **Assign to all channels**. This creates destinations like:

     ```text
     Channel 1 -> 192.168.0.101:1234
     Channel 2 -> 192.168.0.101:1235
     ...
     ```

   - Or save each channel's output manually under **Output Destination** and press **Test Output**.

Multicast alternative: assign channel `N` to a group such as `239.100.0.N` with port `1233 + N`; DEXIN and VLC must join the same group/port. See `README.md` for full IP planning and subnet rules.

## Configure channels

1. Open **Channels**. Create channels with **New Channel** as needed (up to 1,000).
2. Open a channel → **Episodes** tab:
   - Upload files directly from the browser, or
   - Enter a server-side media folder (e.g. `/srv/playout/channel1`) and press **Scan & Add**.
3. Ensure the folder is readable (and writeable if conversion cache is needed):

   ```bash
   sudo mkdir -p /srv/playout/channel1 /srv/playout/channel2
   sudo chown -R "$USER":"$USER" /srv/playout
   ```

4. Keep **Loop playlist** enabled for continuous 24/7 playout.
5. On the **Stream** tab choose bitrate (5–10 Mbps), resolution (`1080p`, `720p`, `SD`), protocol `UDP`, output IP/port, and save.
6. Start the channel (or press the top power button to start/resume all). On the dashboard:
   - **Skip current** advances to the next episode (wraps at the end),
   - **Play custom episode** starts at any chosen episode (plays to end, then normal loop returns to episode 1).

The EdenLink logo in `server/assets/edenlink-logo.png` is overlaid on every stream automatically (low-CPU single-decode overlay). Override with `PLAYOUT_LOGO_PATH`; remove/rename to disable.

## Optional upload folder (NAS/mounted share)

Set a root folder for browser uploads and create the readiness marker:

```bash
export PLAYOUT_UPLOAD_DIR=/mnt/qnap/PlayoutUploads
touch /mnt/qnap/PlayoutUploads/.playout-upload-ready
```

Or write the path once to `~/.playout-upload-dir`. Uploads go to `<root>/channel-<channelNumber>/`. If the marker is missing/mount is not ready, uploads return a clear error instead of writing to local disk.

## VLC verification

On the server or a PC on the stream network, open **Media → Open Network Stream** in VLC:

- Multicast destination:

  ```text
  udp://@239.100.0.1:1234
  ```

- Unicast destination — listen on all interfaces (run on a machine that can receive the stream):

  ```text
  udp://@:1234
  ```

Do not use `udp://@192.168.0.101:1234` on a non-owner PC for unicast; VLC will fail with a socket bind error. Use the VLC URL shown on each channel card.

## DEXIN handoff

Output is MPEG-TS SPTS per channel over UDP: H.264 baseline video + MP3 audio, H.264/MPEG-TS with 1,316-byte TS datagrams, muxrate slightly above configured bitrate. Configure the DEXIN modulator to consume the UDP IP/port or multicast group, then configure DEXIN-side RF frequency, symbol rate, modulation, and DVB-C service/channel mapping. The app does not control DEXIN RF settings.

## Run as a service

`deploy/playout.service` (system) and `deploy/playout.user.service` (user) are examples. Edit `User`, `WorkingDirectory`, and `ExecStart` (absolute Node path, e.g. `which node`) for your install before copying/enabling:

```bash
sudo cp deploy/playout.service /etc/systemd/system/playout.service
# edit paths/user first!
sudo systemctl daemon-reload
sudo systemctl enable --now playout
sudo systemctl status playout
```

User service:

```bash
mkdir -p ~/.config/systemd/user
cp deploy/playout.user.service ~/.config/systemd/user/playout.service
# edit paths/node binary first!
systemctl --user daemon-reload
systemctl --user enable --now playout
loginctl enable-linger "$USER"
```

See [`README.md`](README.md) for auto-start, platform notes, security, logs, and troubleshooting.
