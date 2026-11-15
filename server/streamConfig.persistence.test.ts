import { describe, expect, it, vi, beforeEach } from "vitest";
import type { TrpcContext } from "./_core/context";

const testDb = vi.hoisted(() => {
  const configs = new Map<number, Record<string, unknown>>();
  let lookupCount = 0;

  return {
    configs,
    reset() {
      configs.clear();
      lookupCount = 0;
    },
    db: {
      select() {
        return {
          from() {
            return {
              where() {
                return {
                  limit: async () => {
                    const channelId = ++lookupCount;
                    const config = configs.get(channelId);
                    return config ? [config] : [];
                  },
                };
              },
            };
          },
        };
      },
      insert() {
        return {
          values: async (value: Record<string, unknown>) => {
            configs.set(value.channelId as number, {
              id: value.channelId,
              ...value,
            });
          },
        };
      },
    },
  };
});

vi.mock("./db", () => ({
  getDb: vi.fn(() => testDb.db),
}));

vi.mock("./streamEngine", () => ({
  streamEngine: {
    addLog: vi.fn().mockResolvedValue(undefined),
  },
}));

import { appRouter } from "./routers";

function createCtx(): TrpcContext {
  return {
    user: null,
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: { clearCookie: vi.fn() } as unknown as TrpcContext["res"],
  };
}

describe("stream configuration persistence", () => {
  beforeEach(() => testDb.reset());

  it("keeps distinct IP and port values for two channels", async () => {
    const caller = appRouter.createCaller(createCtx());

    await caller.streamConfig.update({
      channelId: 1,
      outputIp: "192.168.0.101",
      outputPort: 1234,
      bitrateMbps: 5,
      resolution: "1080p",
      protocol: "udp",
    });
    await caller.streamConfig.update({
      channelId: 2,
      outputIp: "192.168.0.102",
      outputPort: 1235,
      bitrateMbps: 8,
      resolution: "720p",
      protocol: "udp",
    });

    expect(testDb.configs.get(1)).toMatchObject({
      channelId: 1,
      outputIp: "192.168.0.101",
      outputPort: 1234,
    });
    expect(testDb.configs.get(2)).toMatchObject({
      channelId: 2,
      outputIp: "192.168.0.102",
      outputPort: 1235,
    });
  });
});
