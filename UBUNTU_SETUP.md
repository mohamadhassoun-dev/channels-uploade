# PlayoutServer — Ubuntu Setup and Two-Channel Verification

## Requirements

- Ubuntu 22.04 or newer
- Node.js 20 or newer
- pnpm
- FFmpeg with `libx264` and `libmp3lame`
- A network interface connected to the same network as the DEXIN IP-to-QAM DVB-C unit

Install the runtime packages:

```bash
sudo apt update
sudo apt install -y ffmpeg nodejs npm
sudo npm install -g pnpm
```

Confirm the required encoders are available:

```bash
ffmpeg -hide_banner -encoders | grep -E 'libx264|libmp3lame'
```

## Install and start

```bash
cd /opt/playout_server
pnpm install
pnpm dev
```

Open `http://<ubuntu-server-ip>:3000`. The first start creates the local `playout.db` SQLite database and seeds the two independent DEXIN channels (channels 1 and 2). The app does not need MySQL or an external database.

## Configure two independent channels

Use Channel 1 and Channel 2 as the initial DEXIN inputs. Each channel is independent:

| Channel | Suggested output | Suggested folder |
|---|---|---|
| 1 | `udp://192.168.0.101:1234` | `/srv/playout/channel1` |
| 2 | `udp://192.168.0.102:1234` | `/srv/playout/channel2` |

Create the folders and ensure the service user can read the media:

```bash
sudo mkdir -p /srv/playout/channel1 /srv/playout/channel2
sudo chown -R "$USER":"$USER" /srv/playout
```

In the web interface, open each channel separately. Enter its folder path, choose **Scan & Add**, and confirm that the episode list is populated. Keep **Loop playlist when all episodes finish** enabled. Set the stream output to H.264, select `1080p`, `720p`, or `SD`, and choose a bitrate from 5 to 10 Mbps. Save the stream configuration before starting the channel.

Do not reuse the same output IP and port for both channels. The DEXIN input should receive one SPTS MPEG-TS stream per destination tuple.

## VLC verification

On a machine that can receive the multicast/unicast traffic, open the matching UDP URL in VLC:

```text
udp://@192.168.0.101:1234
udp://@192.168.0.102:1234
```

If the Ubuntu server has multiple NICs, select the NIC/source IP in **Configuration** before starting the channels. Confirm that both channels show `ACTIVE`, the current episode changes, and the FFmpeg logs do not show encoder, muxer, or network errors.

## DEXIN handoff

The output is MPEG-TS with one encoded video/audio program per channel (SPTS), H.264 video, and MP3 audio. Configure the DEXIN IP-to-QAM DVB-C input to consume the two UDP destinations above, then assign each received stream to its desired DVB-C service/channel. Frequency, symbol rate, modulation, and RF mapping remain DEXIN-side settings.

## Troubleshooting

- **No episodes:** confirm the folder path is on the Ubuntu server, not on the browser computer, and that files end in `.mp4` or `.mxf`.
- **Black video:** check that FFmpeg lists `libx264`, use `1080p`/`720p`/`SD` from the UI, and inspect the channel FFmpeg log.
- **No audio:** confirm `libmp3lame` is present and that the generated command contains `-c:a libmp3lame`.
- **No UDP packets:** verify the output IP/port, firewall rules, selected NIC, and that the DEXIN input is on the same routed network.
- **Port already in use:** assign a different UDP port per channel and save the configuration before restarting the channel.
