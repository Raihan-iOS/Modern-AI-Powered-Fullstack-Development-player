import { describe, expect, it } from "vitest"
import {
  expiredStreamMessage, explicitStreamVideoId, fabricatedStreamVideoId, isEphemeralGoogleStream,
  isGoogleVideoStreamUrl, normalizeSourceItem, youtubeEmbedUrl, youtubePlaybackUrl, youtubeStartSeconds,
  youtubeVideoId, youtubeWatchUrlFromStream,
} from "../../src/source-url"

const id = "GD07TrnIS0c"
const manifest = "https://manifest.googlevideo.com/api/manifest/hls_playlist/id/0123456789abcdef/source/youtube/playlist/index.m3u8"

describe("YouTube link forms", () => {
  const forms = [
    `https://www.youtube.com/watch?v=${id}&list=abc&t=90s`,
    `https://youtu.be/${id}?t=40`,
    `https://www.youtube.com/shorts/${id}`,
    `https://www.youtube.com/live/${id}`,
    `https://www.youtube.com/embed/${id}?start=12`,
    `https://m.youtube.com/watch?v=${id}`,
    `https://music.youtube.com/watch?v=${id}&feature=share`,
    `https://www.youtube-nocookie.com/embed/${id}`,
  ]
  it("reads the same video id from each form and keeps a start time", () => {
    for (const link of forms) expect(youtubeVideoId(link)).toBe(id)
    expect(youtubeStartSeconds(forms[0])).toBe(90)
    expect(youtubePlaybackUrl(forms[0])).toBe(`https://www.youtube.com/watch?v=${id}&t=90s`)
    expect(youtubePlaybackUrl(forms[2])).toBe(`https://www.youtube.com/watch?v=${id}`)
  })
})

describe("googlevideo streams", () => {
  it("does not treat the 16-hex stream id as a YouTube id", () => {
    expect(explicitStreamVideoId(manifest)).toBeNull()
    expect(youtubeWatchUrlFromStream(manifest)).toBeNull()
    expect(isEphemeralGoogleStream(manifest)).toBe(true)
    expect(fabricatedStreamVideoId(manifest)).toMatch(/^[\w-]{11}$/)
  })

  it("uses a real v= or docid when the stream URL actually has one", () => {
    expect(explicitStreamVideoId(`${manifest}?v=${id}`)).toBe(id)
    expect(youtubeWatchUrlFromStream(`${manifest}?docid=${id}`)).toBe(`https://www.youtube.com/watch?v=${id}`)
    expect(explicitStreamVideoId(`https://manifest.googlevideo.com/api/manifest/hls_playlist/video_id/${id}/source/youtube/index.m3u8`)).toBe(id)
  })

  it("repairs a library item whose YouTube id was invented from the stream id", () => {
    const fake = fabricatedStreamVideoId(manifest)
    const repaired = normalizeSourceItem({
      url: `https://www.youtube.com/watch?v=${fake}`,
      kind: "youtube" as const,
      originalHlsUrl: manifest,
      sourceVideoId: fake ?? undefined,
    })
    expect(repaired.kind).toBe("hls")
    expect(repaired.url).toBe(manifest)
    expect(repaired.sourceVideoId).toBeUndefined()
  })

  it("keeps a real YouTube link and stores its id", () => {
    const item = normalizeSourceItem({
      url: `https://music.youtube.com/watch?v=${id}&t=15s`,
      kind: "youtube" as const,
    })
    expect(item).toMatchObject({ url: `https://www.youtube.com/watch?v=${id}&t=15s`, kind: "youtube", sourceVideoId: id })
  })

  it("plays a stream through YouTube when the URL carries a real id", () => {
    const item = normalizeSourceItem({
      url: `${manifest}?v=${id}`,
      kind: "hls" as const,
    })
    expect(item.kind).toBe("youtube")
    expect(item.sourceVideoId).toBe(id)
    expect(item.originalHlsUrl).toBe(`${manifest}?v=${id}`)
  })

  it("plays a YouTube URL in the YouTube player when kind was left as hls", () => {
    const fake = fabricatedStreamVideoId(manifest)
    const item = normalizeSourceItem({
      url: `https://www.youtube.com/watch?v=${id}&t=15s`,
      kind: "hls" as const,
      sourceVideoId: fake ?? undefined,
      originalHlsUrl: manifest,
    })
    expect(item.kind).toBe("youtube")
    expect(item.url).toBe(`https://www.youtube.com/watch?v=${id}&t=15s`)
    expect(item.sourceVideoId).toBe(id)
  })

  it("does not leave a googlevideo URL marked as a YouTube video", () => {
    const fake = fabricatedStreamVideoId(manifest)
    const item = normalizeSourceItem({
      url: manifest,
      kind: "youtube" as const,
      sourceVideoId: fake ?? undefined,
    })
    expect(item.kind).toBe("hls")
    expect(item.url).toBe(manifest)
    expect(item.sourceVideoId).toBeUndefined()
    expect(isGoogleVideoStreamUrl(manifest)).toBe(true)
    expect(isGoogleVideoStreamUrl(`https://rr3---sn-4g5e6nls.googlevideo.com/videoplayback?id=${fake}`)).toBe(true)
    expect(isGoogleVideoStreamUrl(`https://www.youtube.com/watch?v=${id}`)).toBe(false)
    expect(expiredStreamMessage).toBe("This stream link expired. Paste the YouTube link.")
    expect(youtubeEmbedUrl(id, Number.POSITIVE_INFINITY)).not.toContain("start=")
  })
})
