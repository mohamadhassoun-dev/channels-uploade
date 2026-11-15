# PlayoutServer — Windows 10 Setup Guide

## Requirements
- Node.js 22+ (https://nodejs.org)
- pnpm (`npm install -g pnpm`)
- FFmpeg (`C:\ffmpeg\bin\ffmpeg.exe`)

## Installation

```cmd
cd C:\PlayoutServer
pnpm install
pnpm approve-builds
```

## Start the Server

```cmd
pnpm dev
```

Open http://localhost:3000 in your browser.

## Database

The server uses **SQLite** — no MySQL or external database needed.
A file called `playout.db` is created automatically in `C:\PlayoutServer\` on first run.
Channels 1 and 2 (the two DEXIN SPTS outputs) are seeded automatically.

## FFmpeg Path

Make sure `ffmpeg.exe` is accessible at `C:\ffmpeg\bin\ffmpeg.exe` and added to PATH.

## Auto-start on Windows Boot (optional)

Create a file `start-playout.bat` in `C:\PlayoutServer\`:
```bat
@echo off
cd C:\PlayoutServer
pnpm dev
```

Then add it to Windows Task Scheduler or use NSSM to run it as a Windows Service.
