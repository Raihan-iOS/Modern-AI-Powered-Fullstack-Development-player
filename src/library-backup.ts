import type { PlaylistFolder, PlaylistItem } from "./PlaylistDrawer"
import { isCanonicalVideoId, parseSourceUrl } from "./source-url"
import { folderPath } from "./playlist-folders"

type Library = { playlist: PlaylistItem[]; folders: PlaylistFolder[]; activeId: string | null; progress: Record<string, number> }

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function validId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)
}

export function readLibraryBackup(text: string): Library {
  const value: unknown = JSON.parse(text)
  if (!record(value) || value.format !== "arc-library" || value.version !== 1 || !Array.isArray(value.playlist) || !Array.isArray(value.folders)) {
    throw new Error("Choose a valid Arc playlist backup.")
  }
  const ids = new Set<string>()
  const folders = value.folders.map((folder: unknown): PlaylistFolder => {
    if (!record(folder) || !validId(folder.id) || typeof folder.name !== "string" || !folder.name.trim() || ids.has(folder.id)) throw new Error("The backup contains an invalid folder.")
    if (folder.parentId !== undefined && !validId(folder.parentId)) throw new Error("The backup contains an invalid parent folder.")
    ids.add(folder.id)
    return { id: folder.id, name: folder.name.slice(0, 120), parentId: folder.parentId }
  })
  if (folders.some(folder => folder.parentId && folderPath(folders, folder.id)[0]?.parentId)) {
    throw new Error("The backup contains a circular or missing folder reference.")
  }
  const videoIds = new Set<string>()
  const playlist = value.playlist.map((item: unknown): PlaylistItem => {
    if (!record(item) || !validId(item.id) || videoIds.has(item.id) || typeof item.url !== "string" || !parseSourceUrl(item.url)
      || typeof item.title !== "string" || (item.kind !== "youtube" && item.kind !== "hls" && item.kind !== "native")) {
      throw new Error("The backup contains an invalid video.")
    }
    videoIds.add(item.id)
    const analysis = item.analysis
    return {
      id: item.id, url: parseSourceUrl(item.url)!, title: item.title.slice(0, 300), kind: item.kind,
      addedAt: typeof item.addedAt === "number" && Number.isFinite(item.addedAt) ? item.addedAt : 0,
      folderId: typeof item.folderId === "string" && ids.has(item.folderId) ? item.folderId : undefined,
      originalHlsUrl: typeof item.originalHlsUrl === "string" ? parseSourceUrl(item.originalHlsUrl) ?? undefined : undefined,
      originalMediaUrl: typeof item.originalMediaUrl === "string" ? parseSourceUrl(item.originalMediaUrl) ?? undefined : undefined,
      sourceVideoId: typeof item.sourceVideoId === "string" && isCanonicalVideoId(item.sourceVideoId) ? item.sourceVideoId : undefined,
      analysis: record(analysis) && typeof analysis.text === "string" && typeof analysis.createdAt === "number" && Number.isFinite(analysis.createdAt)
        && (analysis.basis === "video" || analysis.basis === "captions" || analysis.basis === "clip" || analysis.basis === "file")
        ? { text: analysis.text.slice(0, 40000), createdAt: analysis.createdAt, basis: analysis.basis } : undefined,
    }
  })
  const progress: Record<string, number> = {}
  if (record(value.progress)) {
    for (const id of videoIds) {
      const seconds = value.progress[id]
      if (typeof seconds === "number" && Number.isFinite(seconds) && seconds >= 0) progress[id] = seconds
    }
  }
  return { playlist, folders, progress, activeId: typeof value.activeId === "string" && videoIds.has(value.activeId) ? value.activeId : null }
}

export function downloadLibrary(library: Library) {
  const data = JSON.stringify({ format: "arc-library", version: 1, ...library }, null, 2)
  const url = URL.createObjectURL(new Blob([data], { type: "application/json" }))
  const link = document.createElement("a")
  link.href = url
  link.download = "arc-library.json"
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
