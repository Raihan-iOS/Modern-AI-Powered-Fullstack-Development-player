import { spawnSync } from "node:child_process"
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import {
  concatImageList,
  dHashFromGray,
  hashesFromGrayRaw,
  parsePtsTimes,
  sampleFilter,
  sceneFilter,
  thinSceneFrames,
} from "../../scripts/frames"

function ffmpegAvailable() {
  return spawnSync("ffmpeg", ["-version"], { encoding: "utf8" }).status === 0
}

describe("scene frame extraction helpers", () => {
  it("builds a quoted scene select filter and a sample fps filter", () => {
    expect(sceneFilter()).toBe("select='gt(scene,0.3)',scale=960:-2,showinfo")
    expect(sampleFilter(15)).toBe("fps=1/15,scale=960:-2,showinfo")
  })

  it("drops scene frames that are closer than the minimum gap", () => {
    const thinned = thinSceneFrames([
      { t: 0 },
      { t: 1 },
      { t: 2 },
      { t: 3 },
      { t: 10 },
    ], 2, 400)
    expect(thinned.frames.map(frame => frame.t)).toEqual([0, 2, 10])
    expect(thinned.capped).toBe(false)
    expect(thinned.dropped).toBe(2)
  })

  it("hard-caps scene frames across the class and reports the drop", () => {
    const frames = Array.from({ length: 12 }, (_, index) => ({ t: index * 3 }))
    const thinned = thinSceneFrames(frames, 2, 4)
    expect(thinned.frames).toHaveLength(4)
    expect(thinned.frames[0]?.t).toBe(0)
    expect(thinned.frames[thinned.frames.length - 1]?.t).toBe(33)
    expect(thinned.capped).toBe(true)
    expect(thinned.dropped).toBe(8)
  })

  it("writes an ffmpeg concat list with Windows-safe paths", () => {
    expect(concatImageList(["C:\\tmp\\scene_000001.jpg", "/tmp/o'reilly.jpg"])).toBe(
      "ffconcat version 1.0\nfile 'C:/tmp/scene_000001.jpg'\nduration 0.04\nfile '/tmp/o'\\''reilly.jpg'\nduration 0.04\n",
    )
  })

  it("splits a concatenated grayscale buffer into dHashes", () => {
    const first = new Uint8Array(72).fill(10)
    const second = Uint8Array.from({ length: 72 }, (_, index) => index)
    const raw = new Uint8Array(144)
    raw.set(first, 0)
    raw.set(second, 72)
    expect(hashesFromGrayRaw(raw, 2)).toEqual([dHashFromGray(first), dHashFromGray(second)])
    expect(() => hashesFromGrayRaw(first, 2)).toThrow(/Expected 2 grayscale hashes/)
  })
})

describe.skipIf(!ffmpegAvailable())("ffmpeg scene extraction", () => {
  it("writes one jpeg per scene cut when variable frame rate is enabled", async () => {
    const directory = await mkdtemp(join(tmpdir(), "arc-scene-"))
    try {
      const video = join(directory, "video.mp4")
      const made = spawnSync("ffmpeg", [
        "-hide_banner", "-y",
        "-f", "lavfi", "-i", "color=c=red:s=320x240:d=2:r=30",
        "-f", "lavfi", "-i", "color=c=blue:s=320x240:d=2:r=30",
        "-f", "lavfi", "-i", "color=c=green:s=320x240:d=2:r=30",
        "-filter_complex", "[0][1][2]concat=n=3:v=1:a=0",
        "-pix_fmt", "yuv420p", video,
      ], { encoding: "utf8" })
      expect(made.status).toBe(0)

      const cfr = spawnSync("ffmpeg", [
        "-hide_banner", "-y", "-i", video, "-vf", sceneFilter(), "-q:v", "5", join(directory, "cfr_%06d.jpg"),
      ], { encoding: "utf8" })
      expect(cfr.status).toBe(0)
      const cfrFiles = (await readdir(directory)).filter(name => name.startsWith("cfr_"))
      const cfrTimes = parsePtsTimes(cfr.stderr)
      expect(cfrTimes.length).toBeGreaterThan(0)
      expect(cfrFiles.length).toBeGreaterThan(cfrTimes.length)

      const vfr = spawnSync("ffmpeg", [
        "-hide_banner", "-y", "-i", video, "-fps_mode", "vfr", "-vf", sceneFilter(), "-q:v", "5", join(directory, "vfr_%06d.jpg"),
      ], { encoding: "utf8" })
      expect(vfr.status).toBe(0)
      const vfrFiles = (await readdir(directory)).filter(name => name.startsWith("vfr_")).sort()
      const vfrTimes = parsePtsTimes(vfr.stderr)
      expect(vfrFiles.length).toBe(vfrTimes.length)
      expect(vfrFiles.length).toBeLessThan(10)

      const listPath = join(directory, "hash-frames.txt")
      await writeFile(listPath, concatImageList(vfrFiles.map(name => join(directory, name))))
      const hashed = spawnSync("ffmpeg", [
        "-hide_banner", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", listPath,
        "-vf", "scale=9:8,format=gray", "-fps_mode", "vfr", "-f", "rawvideo", "pipe:1",
      ])
      expect(hashed.status).toBe(0)
      expect(hashesFromGrayRaw(hashed.stdout, vfrFiles.length)).toHaveLength(vfrFiles.length)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})
