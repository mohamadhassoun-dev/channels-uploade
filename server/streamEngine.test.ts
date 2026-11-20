/**
 * Unit tests for StreamEngine
 *
 * Tests cover:
 * 1. buildFfmpegArgs — concat playlist mode vs single-file mode
 * 2. isFatalExit — error classification (fatal vs recoverable)
 * 3. buildFfmpegCommand — human-readable command generation
 * 4. getState / getAllStates — in-memory state management
 */

import { describe, expect, it, vi, beforeEach } from "vitest";

// Mock the database so StreamEngine can be instantiated without a real DB
vi.mock("./db", () => ({
  getDb: vi.fn().mockReturnValue(null),
  upsertUser: vi.fn(),
  getUserByOpenId: vi.fn(),
}));

// Import the real StreamEngine class (not the singleton) for isolated testing
import { resolveEpisodeIndex, streamEngine } from "./streamEngine";

// ─── buildFfmpegArgs ──────────────────────────────────────────────────────────

describe("buildFfmpegArgs — single file mode (useConcat=false)", () => {
  it("uses -re -i for single-file mode and -f mpegts as output format", () => {
    const args = streamEngine.buildFfmpegArgs(
      "C:/Videos/ep1.mp4",
      "192.168.0.101",
      1234,
      5,
      "1080p",
      "udp",
      undefined,
      false
    );
    expect(args).toContain("-re");
    expect(args).toContain("-i");
    // -f concat should NOT be present in single-file mode
    expect(args).not.toContain("concat");
    // -f mpegts should be present as output format
    const fIdx = args.lastIndexOf("-f");
    expect(args[fIdx + 1]).toBe("mpegts");
  });

  it("outputs udp:// URL", () => {
    const args = streamEngine.buildFfmpegArgs(
      "ep.mp4", "192.168.0.101", 1234, 5, "1080p", "udp"
    );
    expect(args[args.length - 1]).toBe("udp://192.168.0.101:1234");
  });

  it("outputs udp:// even when protocol is rtp (DEXIN compatibility)", () => {
    const args = streamEngine.buildFfmpegArgs(
      "ep.mp4", "192.168.0.101", 1234, 5, "1080p", "rtp"
    );
    expect(args[args.length - 1]).toBe("udp://192.168.0.101:1234");
  });

  it("includes -localaddr when sourceIp is provided", () => {
    const args = streamEngine.buildFfmpegArgs(
      "ep.mp4", "192.168.0.101", 1234, 5, "1080p", "udp", "192.168.0.100"
    );
    const idx = args.indexOf("-localaddr");
    expect(idx).toBeGreaterThan(-1);
    expect(args[idx + 1]).toBe("192.168.0.100");
  });

  it("does not include -localaddr when sourceIp is empty string", () => {
    const args = streamEngine.buildFfmpegArgs(
      "ep.mp4", "192.168.0.101", 1234, 5, "1080p", "udp", ""
    );
    expect(args).not.toContain("-localaddr");
  });

  it("uses libx264 video codec with baseline profile", () => {
    const args = streamEngine.buildFfmpegArgs(
      "ep.mp4", "192.168.0.101", 1234, 5, "1080p", "udp"
    );
    expect(args).toContain("-c:v");
    expect(args).toContain("libx264");
    expect(args).toContain("-profile:v");
    expect(args).toContain("baseline");
  });

  it("uses an H.264 level valid for each supported resolution", () => {
    const levelFor = (resolution: "1080p" | "720p" | "SD") => {
      const args = streamEngine.buildFfmpegArgs(
        "ep.mp4", "192.168.0.101", 1234, 5, resolution, "udp"
      );
      return args[args.indexOf("-level:v") + 1];
    };

    expect(levelFor("1080p")).toBe("4.0");
    expect(levelFor("720p")).toBe("3.1");
    expect(levelFor("SD")).toBe("3.0");
  });

  it("uses mpegts format", () => {
    const args = streamEngine.buildFfmpegArgs(
      "ep.mp4", "192.168.0.101", 1234, 8, "720p", "udp"
    );
    expect(args).toContain("-f");
    expect(args).toContain("mpegts");
  });

  it("uses nobuffer flag for low latency", () => {
    const args = streamEngine.buildFfmpegArgs(
      "ep.mp4", "192.168.0.101", 1234, 3, "SD", "udp"
    );
    expect(args).toContain("-fflags");
    expect(args).toContain("nobuffer");
  });

  it("includes input file path", () => {
    const args = streamEngine.buildFfmpegArgs(
      "ep.mp4", "192.168.0.101", 1234, 8, "1080p", "udp"
    );
    expect(args).toContain("-i");
    expect(args).toContain("ep.mp4");
  });



  it("uses mp3 audio codec at 48000 Hz", () => {
    const args = streamEngine.buildFfmpegArgs(
      "ep.mp4", "192.168.0.101", 1234, 5, "1080p", "udp"
    );
    expect(args).toContain("-c:a");
    expect(args).toContain("libmp3lame");
    expect(args).toContain("-ar");
    expect(args).toContain("48000");
  });
});

describe("buildFfmpegArgs — concat playlist mode (useConcat=true)", () => {
  it("uses -f concat -safe 0 -stream_loop -1 for concat mode", () => {
    const args = streamEngine.buildFfmpegArgs(
      "/tmp/playout_ch1.txt",
      "192.168.0.101",
      1234,
      5,
      "1080p",
      "udp",
      undefined,
      true
    );
    // -re keeps the concat input at real time so output stays near -muxrate
    expect(args[0]).toBe("-re");
    expect(args[args.indexOf("-f") + 1]).toBe("concat");
    expect(args).toContain("-safe");
    expect(args[args.indexOf("-safe") + 1]).toBe("0");
    expect(args).toContain("-stream_loop");
    expect(args[args.indexOf("-stream_loop") + 1]).toBe("-1");
    expect(args).toContain("-i");
    expect(args[args.indexOf("-i") + 1]).toBe("/tmp/playout_ch1.txt");
  });

  it("paces concat mode with -re before the input", () => {
    const args = streamEngine.buildFfmpegArgs(
      "/tmp/playlist.txt",
      "192.168.0.101",
      1234,
      5,
      "1080p",
      "udp",
      undefined,
      true
    );
    expect(args).toContain("-re");
    expect(args.indexOf("-re")).toBeLessThan(args.indexOf("-i"));
  });

  it("still outputs udp:// URL in concat mode", () => {
    const args = streamEngine.buildFfmpegArgs(
      "/tmp/playlist.txt",
      "192.168.0.102",
      1234,
      5,
      "720p",
      "udp",
      undefined,
      true
    );
    expect(args[args.length - 1]).toBe("udp://192.168.0.102:1234");
  });

  it("includes -localaddr in concat mode when sourceIp is provided", () => {
    const args = streamEngine.buildFfmpegArgs(
      "/tmp/playlist.txt",
      "192.168.0.101",
      1234,
      5,
      "1080p",
      "udp",
      "192.168.0.100",
      true
    );
    const idx = args.indexOf("-localaddr");
    expect(idx).toBeGreaterThan(-1);
    expect(args[idx + 1]).toBe("192.168.0.100");
  });
});

// ─── isFatalExit ──────────────────────────────────────────────────────────────

describe("isFatalExit — error classification", () => {
  it("returns true for exit code 127 (command not found)", () => {
    expect(streamEngine.isFatalExit(127, null)).toBe(true);
  });

  it("returns true for exit code 126 (permission denied)", () => {
    expect(streamEngine.isFatalExit(126, null)).toBe(true);
  });

  it("returns true for SIGSEGV signal", () => {
    expect(streamEngine.isFatalExit(null, "SIGSEGV")).toBe(true);
  });

  it("returns true for SIGBUS signal", () => {
    expect(streamEngine.isFatalExit(null, "SIGBUS")).toBe(true);
  });

  it("returns true for SIGABRT signal", () => {
    expect(streamEngine.isFatalExit(null, "SIGABRT")).toBe(true);
  });

  it("returns false for exit code 1 (generic/recoverable error)", () => {
    expect(streamEngine.isFatalExit(1, null)).toBe(false);
  });

  it("returns false for exit code 0 (success)", () => {
    expect(streamEngine.isFatalExit(0, null)).toBe(false);
  });

  it("returns false for null exit code with no signal (external kill)", () => {
    expect(streamEngine.isFatalExit(null, null)).toBe(false);
  });

  it("returns false for SIGTERM (intentional stop, handled separately)", () => {
    expect(streamEngine.isFatalExit(null, "SIGTERM")).toBe(false);
  });

  it("returns false for SIGKILL (intentional stop, handled separately)", () => {
    expect(streamEngine.isFatalExit(null, "SIGKILL")).toBe(false);
  });
});

// ─── buildFfmpegCommand ───────────────────────────────────────────────────────

describe("buildFfmpegCommand — human-readable output", () => {
  it("returns a string starting with 'ffmpeg'", () => {
    const cmd = streamEngine.buildFfmpegCommand(
      "C:/Videos/ep1.mp4", "192.168.0.101", 1234, 5, "1080p", "udp"
    );
    expect(typeof cmd).toBe("string");
    expect(cmd.startsWith("ffmpeg")).toBe(true);
  });

  it("contains the output URL", () => {
    const cmd = streamEngine.buildFfmpegCommand(
      "ep.mp4", "192.168.0.101", 1234, 5, "1080p", "udp"
    );
    expect(cmd).toContain("udp://192.168.0.101:1234");
  });

  it("does not include -f concat (uses single-file mode for preview)", () => {
    const cmd = streamEngine.buildFfmpegCommand(
      "ep.mp4", "192.168.0.101", 1234, 5, "1080p", "udp"
    );
    expect(cmd).not.toContain("-f concat");
  });

  it("includes -localaddr when sourceIp is provided", () => {
    const cmd = streamEngine.buildFfmpegCommand(
      "ep.mp4", "192.168.0.101", 1234, 5, "1080p", "udp", "192.168.0.100"
    );
    expect(cmd).toContain("-localaddr 192.168.0.100");
  });
});

// ─── State management ─────────────────────────────────────────────────────────

describe("StreamEngine state management", () => {
  it("getState returns undefined for unknown channelId", () => {
    expect(streamEngine.getState(99999)).toBeUndefined();
  });

  it("getAllStates returns an array", () => {
    const states = streamEngine.getAllStates();
    expect(Array.isArray(states)).toBe(true);
  });
});

// ─── Now playing resolution ──────────────────────────────────────────────────

describe("resolveEpisodeIndex — current episode across the playlist", () => {
  const eps = [
    { durationSeconds: 100 },
    { durationSeconds: 50 },
    { durationSeconds: 30 },
  ];

  it("returns the first episode at the start", () => {
    expect(resolveEpisodeIndex(eps, 0)).toBe(0);
    expect(resolveEpisodeIndex(eps, 99)).toBe(0);
  });

  it("advances at each episode boundary", () => {
    expect(resolveEpisodeIndex(eps, 100)).toBe(1);
    expect(resolveEpisodeIndex(eps, 149)).toBe(1);
    expect(resolveEpisodeIndex(eps, 150)).toBe(2);
  });

  it("clamps past the end of the playlist (the timer wraps elapsed time)", () => {
    expect(resolveEpisodeIndex(eps, 179)).toBe(2);
    expect(resolveEpisodeIndex(eps, 180)).toBe(2);
    expect(resolveEpisodeIndex(eps, 181)).toBe(2);
  });

  it("skips episodes with unknown duration", () => {
    const partial = [{ durationSeconds: 0 }, { durationSeconds: 60 }];
    expect(resolveEpisodeIndex(partial, 0)).toBe(1);
    expect(resolveEpisodeIndex(partial, 30)).toBe(1);
  });
});

describe("buildFfmpegArgs — loop disabled", () => {
  it("omits -stream_loop when looping is turned off", () => {
    const args = streamEngine.buildFfmpegArgs(
      "/tmp/playlist.txt",
      "192.168.0.101",
      1234,
      5,
      "1080p",
      "udp",
      undefined,
      true,
      false
    );
    expect(args).toContain("concat");
    expect(args).not.toContain("-stream_loop");
  });
});
