# Playout Server TODO

## Database & Backend
- [x] Database schema: channels, episodes, stream_configs, qam_configs, stream_logs tables
- [x] DB query helpers in server/db.ts
- [x] tRPC routers: channels, episodes, streams, qam, logs, system
- [x] FFmpeg stream engine (spawn/manage ffmpeg processes per channel)
- [x] Persistent config storage (DB-backed, survives restarts)
- [x] Stream state management (active/idle/error per channel)
- [x] Episode playlist loop logic

## Frontend Pages
- [x] Dark theme global CSS with premium color palette
- [x] PlayoutLayout with sidebar (Channels, Configuration, Logs, System Status)
- [x] Channels overview page: 10 channel cards with status, current episode, progress bar
- [x] Per-channel detail page: episode management, stream config, controls
- [x] Episode management: folder path, file list (MP4/MXF), playback order, loop toggle
- [x] Stream configuration: output IP, port, bitrate, resolution per channel
- [x] Start/stop/restart controls per channel
- [x] Global start-all / stop-all from dashboard
- [x] DEXIN QAM configuration panel (frequency, symbol rate, modulation, channel mapping)
- [x] Stream log viewer per channel (FFmpeg output, errors, reconnection events)
- [x] System Status page (server health, all streams summary, resource usage)
- [x] Current playing episode display (name, elapsed time, progress bar)
- [x] FFmpeg command generator per channel

## Quality
- [x] Vitest tests for channel and stream procedures (17 tests passing)
- [x] Responsive layout
- [x] Smooth animations and micro-interactions
- [x] Empty states and error states

## Network Interface (NIC) Selection
- [x] Backend: API endpoint to list all network interfaces with name, IP, MAC, and status
- [x] Backend: Store selected NIC in QAM config (sourceIp field)
- [x] Backend: Apply selected NIC as source IP in FFmpeg command (-localaddr flag)
- [x] Frontend: NIC selector card on Configuration page with auto-detect button
- [x] Frontend: Show NIC name, IP address, MAC, and status (up/down) in selector
- [x] Frontend: Persist selected NIC and reflect it in stream output summary

## QAM Removal (DEXIN is external standalone unit)
- [x] Remove DEXIN QAM config panel from Configuration page
- [x] Remove QAM slot mapping table from Configuration page
- [x] Remove DEXIN footer from sidebar (114 MHz · 6875 kS/s · QAM256)
- [x] Remove qam router and qam-related procedures from routers.ts
- [x] Keep stream output summary and NIC selector (still needed)

## Folder Scan / Bulk Episode Import
- [x] Backend: folderScan.list procedure — scan a folder path and return all MP4/MXF files
- [x] Backend: episodes.bulkImport procedure — import all scanned files as episodes for a channel (skip duplicates)
- [x] Frontend: "Scan Folder" section in ChannelDetail episode management
- [x] Frontend: Folder path input + Scan & Add button (append mode) + Replace button (fresh import)
- [x] Frontend: "Scan & Add" appends new files, "Replace" clears and reimports all
- [x] Frontend: Toast shows count of files added and skipped after operation

## Folder Scan Append Mode
- [x] Backend: episodes.importFromFolder — scan folder, skip files already in playlist (by filePath), append only new ones
- [x] Frontend: Scan button uses append mode — shows "X new files added, Y already existed" toast
- [x] Frontend: Add "Replace Playlist" button as separate option for when user wants to start fresh

## SQLite Migration (standalone Windows, no MySQL needed)
- [x] Replace mysql2 with @libsql/client in package.json
- [x] Update drizzle.config.ts to use SQLite dialect
- [x] Rewrite drizzle/schema.ts using SQLite column types
- [x] Rewrite server/db.ts to use SQLite driver
- [x] Generate and apply SQLite migration SQL
- [x] Update server/routers.ts to remove MySQL-specific syntax
- [x] Add auto-seed of 10 channels on first run
- [x] Create .env.example for Windows local setup
- [x] Test all 26 tests pass with SQLite

## Real FFmpeg Process Spawning
- [x] Replace simulated startChannel with real child_process.spawn(ffmpeg)
- [x] Build FFmpeg concat/loop playlist command for all episodes
- [x] Capture FFmpeg stdout/stderr and write to stream logs
- [x] Handle FFmpeg exit: auto-restart on loop, mark error on failure
- [x] Track real PID in channel state
- [x] On stopChannel, kill the FFmpeg process
- [x] Apply sourceIp (-localaddr) from NIC config
- [x] Update default output IPs to 192.168.0.101-110 range

## Seamless Episode Transitions & Error Handling
- [x] Seamless episode transitions via FFmpeg concat playlist (-f concat -safe 0 -stream_loop -1)
- [x] Fatal vs recoverable error classification (code 127/126/SIGSEGV → error, code 1 → retry up to 3x)
- [x] Max 3 restart attempts before setting channel to error status
- [x] setChannelError() called for all fatal exits (not just spawn errors)
- [x] Cleanup concat playlist temp file on stopChannel
- [x] 31 new streamEngine unit tests covering concat mode, error classification, state management
- [x] Total: 57 tests passing (31 streamEngine + 25 playout + 1 auth)


## Two-channel SPTS playout expansion
- [x] Confirm current channel model and existing channel/episode configuration flow.
- [x] Verify two independent channels can use different folders/playlists and loop seamlessly in the stream-engine design/tests.
- [x] Verify per-channel IP address and UDP port persistence and validation, including strict IPv4 octet checks.
- [x] Verify per-channel H.264 output controls: 1080p, 720p, SD, and 5–10 Mbps.
- [x] Verify SPTS MPEG-TS output is suitable for DEXIN IP-to-QAM DVB-C input.
- [x] Verify dashboard shows channel status, current episode, and controls for episodes/configuration.
- [x] Run tests and browser/API smoke checks; document the local Ubuntu/FFmpeg/VLC verification steps.
- [x] Documented user-side final check: import real media into Channels 1 and 2, test both UDP streams in VLC, then connect them to the DEXIN inputs. Actual hardware playback remains an on-site validation step.
