import { describe, expect, it } from "vitest";
import {
  inSameSubnet,
  resolveOutputTarget,
  subnetLabel,
  targetForOutputs,
  type LocalTarget,
} from "./netTargets";

const cards: LocalTarget[] = [
  { name: "eno1", address: "192.168.8.79", netmask: "255.255.255.0", subnet: "192.168.8.0/24" },
  { name: "eno3", address: "10.0.0.5", netmask: "255.255.255.0", subnet: "10.0.0.0/24" },
  { name: "enx0a94ef5a9529", address: "169.254.95.120", netmask: "255.255.255.0", subnet: "169.254.95.0/24" },
];

describe("targetForOutputs", () => {
  it("selects the card on the output subnet, not the first card", () => {
    expect(targetForOutputs(["169.254.95.118"], cards)?.name).toBe("enx0a94ef5a9529");
  });

  it("uses the first destination that any card can reach", () => {
    expect(targetForOutputs(["203.0.113.9", "10.0.0.20"], cards)?.name).toBe("eno3");
  });

  it("returns undefined when no card is on the destination network", () => {
    expect(targetForOutputs(["172.16.5.4"], cards)).toBeUndefined();
  });

  it("ignores empty destinations", () => {
    expect(targetForOutputs(["", "  ", "192.168.8.10"], cards)?.name).toBe("eno1");
  });

  it("keeps the saved card pinned when it sits on the output network", () => {
    const dual: LocalTarget[] = [
      ...cards,
      { name: "wlan0", address: "169.254.95.77", netmask: "255.255.255.0", subnet: "169.254.95.0/24" },
    ];
    const result = resolveOutputTarget("169.254.95.118", "169.254.95.120", dual);
    expect(result.pinned).toBe(true);
    expect(result.target?.name).toBe("enx0a94ef5a9529");
  });

  it("falls back to the card on the output network when the saved one is elsewhere", () => {
    const result = resolveOutputTarget("169.254.95.118", "192.168.8.79", cards);
    expect(result.pinned).toBe(false);
    expect(result.target?.name).toBe("enx0a94ef5a9529");
  });

  it("keeps /24 boundaries honest", () => {
    expect(inSameSubnet("169.254.95.118", "169.254.95.120", "255.255.255.0")).toBe(true);
    expect(inSameSubnet("169.254.96.118", "169.254.95.120", "255.255.255.0")).toBe(false);
    expect(subnetLabel("169.254.95.120", "255.255.255.0")).toBe("169.254.95.0/24");
  });
});
