export const LOW_IMAGE_TOKENS = 280
export const DEFAULT_INTERVAL_SECONDS = 15
export const FRAME_BATCH_SIZE = 8
export const HASH_DISTANCE = 8

export function dHashFromGray(pixels: Uint8Array, width = 9, height = 8) {
  if (pixels.length < width * height) throw new Error("The frame is too small to hash.")
  let bits = ""
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width - 1; x++) bits += pixels[y * width + x] < pixels[y * width + x + 1] ? "1" : "0"
  }
  let hex = ""
  for (let index = 0; index < bits.length; index += 4) hex += Number.parseInt(bits.slice(index, index + 4), 2).toString(16)
  return hex
}

export function hammingHex(left: string, right: string) {
  let count = 0
  const length = Math.min(left.length, right.length)
  for (let index = 0; index < length; index++) {
    let xor = Number.parseInt(left[index], 16) ^ Number.parseInt(right[index], 16)
    while (xor) {
      count += xor & 1
      xor >>= 1
    }
  }
  return count + Math.abs(left.length - right.length) * 4
}

export function keepChanged<T extends { t: number; hash: string }>(frames: T[], maxDistance = HASH_DISTANCE) {
  const ordered = [...frames].sort((a, b) => a.t - b.t)
  const kept: T[] = []
  for (const frame of ordered) {
    const previous = kept[kept.length - 1]
    if (!previous || hammingHex(previous.hash, frame.hash) > maxDistance) kept.push(frame)
  }
  return kept
}

export function estimateTokens(frameCount: number, transcriptChars: number) {
  const images = frameCount * LOW_IMAGE_TOKENS
  const text = Math.ceil(transcriptChars / 4)
  return { images, text, total: images + text }
}

export function parsePtsTimes(log: string) {
  const times: number[] = []
  for (const match of log.matchAll(/pts_time:([0-9.]+)/g)) {
    const value = Number(match[1])
    if (Number.isFinite(value)) times.push(Math.floor(value))
  }
  return times
}

export type Snippet = { title: string; code: string; output?: string; t: number }

export function mergeSnippets(groups: Snippet[][]) {
  const seen = new Set<string>()
  const kept: Snippet[] = []
  for (const snippet of groups.flat().sort((a, b) => a.t - b.t)) {
    const key = snippet.code.replace(/\s+/g, "")
    if (!key || seen.has(key)) continue
    seen.add(key)
    kept.push(snippet)
  }
  return kept
}

export function dryRunReport(input: { videoId: string; sampled: number; scene: number; kept: number; transcriptChars: number }) {
  const estimate = estimateTokens(input.kept, input.transcriptChars)
  return [
    `Class ${input.videoId}`,
    `sampled frames: ${input.sampled}`,
    `scene frames: ${input.scene}`,
    `kept after perceptual hash: ${input.kept}`,
    `estimated tokens: images ${estimate.images} (${input.kept} x ${LOW_IMAGE_TOKENS} at low resolution) + transcript ${estimate.text} = ${estimate.total}`,
    "dry-run: no Gemini call",
  ].join("\n")
}
