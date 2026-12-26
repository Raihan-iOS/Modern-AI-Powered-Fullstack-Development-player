import { fabricatedStreamVideoId, isCanonicalVideoId, youtubeVideoId } from "./source-url"

export type ClassResource = {
  url: string
  title: string
}

// Lesson pages that ship with a class. Looked up by YouTube id so a saved copy
// still gets the link even when the playlist item itself has no resource field.
const classResources: Record<string, ClassResource> = {
  rYtH0uK4Qks: {
    url: "https://iftesamulohy.github.io/recap-python-batch3/",
    title: "Resource",
  },
  CMMfcE4s_pU: {
    url: "https://iftesamulohy.github.io/recap-python-batch3-part2/",
    title: "Resource",
  },
  uYkc5tgh2so: {
    url: "https://iftesamulohy.github.io/class-08-project/",
    title: "Class Project — নিজের প্রথম AI tool",
  },
}

export function classVideoId(item: {
  url: string
  sourceVideoId?: string
  originalHlsUrl?: string
  originalMediaUrl?: string
}) {
  const fromUrl = youtubeVideoId(item.url)
  if (fromUrl) return fromUrl
  const saved = item.sourceVideoId
  if (!saved || !isCanonicalVideoId(saved)) return null
  const original = item.originalHlsUrl ?? item.originalMediaUrl
  if (original && fabricatedStreamVideoId(original) === saved) return null
  return saved
}

export function classResourceFor(item: {
  url: string
  sourceVideoId?: string
  originalHlsUrl?: string
  originalMediaUrl?: string
} | null | undefined): ClassResource | null {
  if (!item) return null
  const videoId = classVideoId(item)
  return videoId ? classResources[videoId] ?? null : null
}
