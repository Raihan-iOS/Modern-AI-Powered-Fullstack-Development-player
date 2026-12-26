import { describe, expect, it } from "vitest"
import {
  durationDisplay,
  durationToggleLabel,
  formatFinishEta,
  formatFinishSpan,
  formatRemainingClock,
  formatTime,
  nextDurationMode,
  remainingMediaSeconds,
  remainingWallSeconds,
} from "../../src/playback-time"

describe("playback time math", () => {
  it("formats clock values the same way the player already does", () => {
    expect(formatTime(0)).toBe("0:00")
    expect(formatTime(75)).toBe("1:15")
    expect(formatTime(3661)).toBe("1:01:01")
    expect(formatTime(Number.NaN)).toBe("0:00")
  })

  it("computes remaining media time from duration and position", () => {
    expect(remainingMediaSeconds(600, 150)).toBe(450)
    expect(remainingMediaSeconds(600, 600)).toBe(0)
    expect(remainingMediaSeconds(600, 900)).toBe(0)
    expect(remainingMediaSeconds(0, 10)).toBe(0)
  })

  it("divides remaining media time by playback speed", () => {
    expect(remainingWallSeconds(600, 0, 1)).toBe(600)
    expect(remainingWallSeconds(600, 0, 2)).toBe(300)
    expect(remainingWallSeconds(600, 120, 1.5)).toBe(320)
    expect(remainingWallSeconds(600, 0, 0)).toBe(600)
  })

  it("shows the speed-adjusted finish time in minutes and hours", () => {
    expect(formatFinishSpan(45)).toBe("45 sec")
    expect(formatFinishSpan(90)).toBe("2 min")
    expect(formatFinishSpan(42 * 60)).toBe("42 min")
    expect(formatFinishSpan(60 * 60)).toBe("1 hr")
    expect(formatFinishSpan(72 * 60)).toBe("1 hr 12 min")
    expect(formatFinishEta(3600, 0, 2)).toBe("Finishes in 30 min at 2×")
    expect(formatFinishEta(7200, 0, 1.5)).toBe("Finishes in 1 hr 20 min at 1.5×")
    expect(formatFinishEta(600, 150, 1)).toBe("Finishes in 8 min at 1×")
  })
})

describe("duration toggle", () => {
  it("switches between total duration and remaining time", () => {
    expect(nextDurationMode("total")).toBe("remaining")
    expect(nextDurationMode("remaining")).toBe("total")
    expect(durationToggleLabel("total")).toBe("Show remaining time")
    expect(durationToggleLabel("remaining")).toBe("Show total duration")
  })

  it("renders total duration or YouTube-style remaining time", () => {
    expect(durationDisplay("total", 3661, 61)).toBe("1:01:01")
    expect(durationDisplay("remaining", 3661, 61)).toBe("-1:00:00")
    expect(formatRemainingClock(75)).toBe("-1:15")
    expect(durationDisplay("total", 0, 0)).toBe("–")
    expect(durationDisplay("remaining", 120, 200)).toBe("-0:00")
  })
})
