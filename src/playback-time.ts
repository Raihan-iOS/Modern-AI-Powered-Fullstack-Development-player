export type DurationMode = "total" | "remaining"

export function formatTime(value: number) {
  if (!Number.isFinite(value)) return "0:00"
  const safe = Math.max(0, value)
  const h = Math.floor(safe / 3600), m = Math.floor((safe % 3600) / 60), s = Math.floor(safe % 60)
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`
}

export function remainingMediaSeconds(duration: number, current: number) {
  if (!Number.isFinite(duration) || duration <= 0) return 0
  const position = Number.isFinite(current) ? Math.min(Math.max(0, current), duration) : 0
  return Math.max(0, duration - position)
}

export function remainingWallSeconds(duration: number, current: number, rate: number) {
  const media = remainingMediaSeconds(duration, current)
  const speed = Number.isFinite(rate) && rate > 0 ? rate : 1
  return media / speed
}

export function formatRemainingClock(remaining: number) {
  return `-${formatTime(remaining)}`
}

export function formatFinishSpan(wallSeconds: number) {
  if (!Number.isFinite(wallSeconds) || wallSeconds <= 0) return "0 min"
  if (wallSeconds < 60) return `${Math.max(1, Math.ceil(wallSeconds))} sec`
  const totalMinutes = Math.max(1, Math.round(wallSeconds / 60))
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (!hours) return `${totalMinutes} min`
  if (!minutes) return `${hours} hr`
  return `${hours} hr ${minutes} min`
}

export function formatFinishEta(duration: number, current: number, rate: number) {
  const speed = Number.isFinite(rate) && rate > 0 ? rate : 1
  return `Finishes in ${formatFinishSpan(remainingWallSeconds(duration, current, speed))} at ${speed}×`
}

export function durationDisplay(mode: DurationMode, duration: number, current: number) {
  if (!Number.isFinite(duration) || duration <= 0) return "–"
  return mode === "remaining" ? formatRemainingClock(remainingMediaSeconds(duration, current)) : formatTime(duration)
}

export function nextDurationMode(mode: DurationMode): DurationMode {
  return mode === "total" ? "remaining" : "total"
}

export function durationToggleLabel(mode: DurationMode) {
  return mode === "total" ? "Show remaining time" : "Show total duration"
}
