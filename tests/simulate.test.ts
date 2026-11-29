import { describe, expect, it } from "vitest";
import { runSimulation } from "@/lib/agent/simulate";

describe("demo simulation", () => {
  it("labels every event as simulated and walks the demo story", () => {
    const ev = runSimulation({ rateFloor: null, marketRate: 1440 });
    expect(ev.every((e) => e.simulated === true)).toBe(true);
    const outcomes = ev.map((e) => e.outcome);
    expect(outcomes).toContain("paid");
    expect(outcomes).toContain("refused");
    expect(outcomes).toContain("convert_partial");
    expect(outcomes).toContain("rejected");
    expect(ev.at(-1)!.outcome).toBe("stop");
  });
  it("waits instead of swapping below the floor", () => {
    const ev = runSimulation({ rateFloor: 2000, marketRate: 1440 });
    expect(ev.find((e) => e.title === "Quote evaluated")!.outcome).toBe("wait");
    expect(ev.some((e) => e.title === "Swap executed")).toBe(false);
  });
});
