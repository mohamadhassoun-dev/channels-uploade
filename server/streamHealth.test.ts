import { describe, it, expect } from "vitest";
import {
  evaluateStreamHealth,
  readUdpBacklogBytes,
  BACKLOG_LIMIT_BYTES,
  SPEED_MAX,
  SPEED_MIN,
} from "./streamHealth";

describe("evaluateStreamHealth", () => {
  it("reports nothing when pacing is 1x and the socket is empty", () => {
    expect(evaluateStreamHealth({ speed: 0.92, udpBacklogBytes: 0 })).toEqual([]);
  });

  it("accepts speed inside the tolerance band", () => {
    expect(
      evaluateStreamHealth({ speed: SPEED_MAX, udpBacklogBytes: null })
    ).toEqual([]);
    expect(
      evaluateStreamHealth({ speed: SPEED_MIN, udpBacklogBytes: null })
    ).toEqual([]);
  });

  it("warns when FFmpeg runs faster than realtime", () => {
    const [warning] = evaluateStreamHealth({ speed: 9.25, udpBacklogBytes: 0 });
    expect(warning).toContain("9.3× realtime");
  });

  it("warns when FFmpeg falls below realtime", () => {
    const [warning] = evaluateStreamHealth({ speed: 0.4, udpBacklogBytes: 0 });
    expect(warning).toContain("below realtime");
  });

  it("warns when the UDP send buffer backs up", () => {
    const [warning] = evaluateStreamHealth({
      speed: 1,
      udpBacklogBytes: BACKLOG_LIMIT_BYTES + 1024,
    });
    expect(warning).toContain("UDP socket has 65 KB queued");
  });

  it("stays quiet for the muxrate jitter a healthy stream shows", () => {
    expect(evaluateStreamHealth({ speed: 0.99, udpBacklogBytes: 33152 })).toEqual([]);
  });

  it("skips warnings for measurements it does not have", () => {
    expect(evaluateStreamHealth({ speed: null, udpBacklogBytes: null })).toEqual([]);
  });
});

describe("readUdpBacklogBytes", () => {
  it("returns null for a process that does not exist", () => {
    expect(readUdpBacklogBytes(2 ** 22 + 12345)).toBeNull();
  });
});
