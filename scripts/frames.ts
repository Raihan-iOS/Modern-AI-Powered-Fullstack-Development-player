export const LOW_IMAGE_TOKENS = 280
export const DEFAULT_INTERVAL_SECONDS = 15
export const FRAME_BATCH_SIZE = 8
export const HASH_DISTANCE = 8
export const HASH_BYTES = 72
export const SCENE_THRESHOLD = 0.3
export const SCENE_MIN_GAP_SECONDS = 2
export const SCENE_FRAME_CAP = 400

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

export function sampleFilter(interval: number) {
  return `fps=1/${interval},scale=960:-2,showinfo`
}

export function sceneFilter(threshold = SCENE_THRESHOLD) {
  return `select='gt(scene,${threshold})',scale=960:-2,showinfo`
}

export function thinSceneFrames<T extends { t: number }>(
  frames: T[],
  minGap = SCENE_MIN_GAP_SECONDS,
  cap = SCENE_FRAME_CAP,
) {
  const ordered = [...frames].sort((a, b) => a.t - b.t)
  const gapped: T[] = []
  for (const frame of ordered) {
    const previous = gapped[gapped.length - 1]
    if (!previous || frame.t - previous.t >= minGap) gapped.push(frame)
  }
  if (gapped.length <= cap) return { frames: gapped, dropped: frames.length - gapped.length, capped: false }
  if (cap <= 1) return { frames: gapped.slice(0, Math.max(cap, 0)), dropped: frames.length - Math.max(cap, 0), capped: true }
  const picked: T[] = []
  const seen = new Set<number>()
  for (let index = 0; index < cap; index++) {
    const at = Math.round(index * (gapped.length - 1) / (cap - 1))
    if (seen.has(at)) continue
    seen.add(at)
    picked.push(gapped[at])
  }
  return { frames: picked, dropped: frames.length - picked.length, capped: true }
}

export function concatImageList(paths: string[]) {
  const lines = ["ffconcat version 1.0"]
  for (const path of paths) {
    const normalized = path.replace(/\\/g, "/").replace(/'/g, "'\\''")
    lines.push(`file '${normalized}'`)
    lines.push("duration 0.04")
  }
  return `${lines.join("\n")}\n`
}

export function hashesFromGrayRaw(raw: Uint8Array, count: number) {
  if (raw.length < count * HASH_BYTES) {
    throw new Error(`Expected ${count} grayscale hashes, got ${Math.floor(raw.length / HASH_BYTES)}.`)
  }
  return Array.from({ length: count }, (_, index) => dHashFromGray(raw.subarray(index * HASH_BYTES, (index + 1) * HASH_BYTES)))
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
