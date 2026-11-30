import { describe, expect, test } from "bun:test";
import { reasoningPartsText } from "../components/agent/parts";
import { formatDuration } from "../components/agent/reasoning-utils";

describe("formatDuration", () => {
  test("keeps short durations in seconds", () => {
    expect(formatDuration(0)).toBe("0s");
    expect(formatDuration(45_000)).toBe("45s");
    expect(formatDuration(59_499)).toBe("59s");
    expect(formatDuration(59_500)).toBe("1m");
  });

  test("formats minutes", () => {
    expect(formatDuration(646_000)).toBe("10m 46s");
    expect(formatDuration(600_000)).toBe("10m");
  });

  test("formats hours", () => {
    expect(formatDuration(3_600_000)).toBe("1h");
    expect(formatDuration(3_900_000)).toBe("1h 5m");
  });

  test("formats days", () => {
    expect(formatDuration(86_400_000)).toBe("1d");
    expect(formatDuration(90_000_000)).toBe("1d 1h");
  });

  test("clamps invalid durations", () => {
    expect(formatDuration(-1_000)).toBe("0s");
    expect(formatDuration(Number.NaN)).toBe("0s");
  });
});

describe("reasoningPartsText", () => {
  test("joins reasoning parts with a blank line", () => {
    expect(
      reasoningPartsText([
        { type: "reasoning", text: "Check the tool log." },
        { type: "text", text: "Ignore this text." },
        { type: "reasoning", text: "Then read the report." },
      ]),
    ).toBe("Check the tool log.\n\nThen read the report.");
  });

  test("returns an empty string without reasoning parts", () => {
    expect(reasoningPartsText([{ type: "text", text: "Done." }])).toBe("");
  });
});
