import type { PlaylistFolder, PlaylistItem } from "./PlaylistDrawer"
import defaultLibrary from "./data/defaultLibrary.json"
import { readLibraryBackup } from "./library-backup"
import { parseSourceUrl, youtubeVideoId } from "./source-url"

export type BundledSeen = { itemIds: string[]; folderIds: string[]; sources: string[] }

type SavedLibrary = {
  playlist?: PlaylistItem[]
  folders?: PlaylistFolder[]
  activeId?: string | null
  bundledSeen?: unknown
}

export type SeededLibrary = {
  playlist: PlaylistItem[]
  folders: PlaylistFolder[]
  activeId: string | null
  bundledSeen: BundledSeen
}

const emptySeen = (): BundledSeen => ({ itemIds: [], folderIds: [], sources: [] })

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function strings(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []
}

export function bundledSeenFrom(value: unknown): BundledSeen | null {
  if (!record(value)) return null
  return { itemIds: strings(value.itemIds), folderIds: strings(value.folderIds), sources: strings(value.sources) }
}

function sourceKey(url: string) {
  const videoId = youtubeVideoId(url)
  if (videoId) return `yt:${videoId}`
  const parsed = parseSourceUrl(url)
  if (!parsed) return null
  try {
    const normalized = new URL(parsed)
    normalized.hash = ""
    if (normalized.pathname.length > 1) normalized.pathname = normalized.pathname.replace(/\/+$/, "")
    return `url:${normalized.toString()}`
  } catch {
    return null
  }
}

function bundled() {
  try { return readLibraryBackup(JSON.stringify(defaultLibrary)) }
  catch { return null }
}

function remember(bundle: NonNullable<ReturnType<typeof bundled>>, previous: BundledSeen): BundledSeen {
  const itemIds = new Set(previous.itemIds)
  const folderIds = new Set(previous.folderIds)
  const sources = new Set(previous.sources)
  for (const item of bundle.playlist) {
    itemIds.add(item.id)
    const key = sourceKey(item.url)
    if (key) sources.add(key)
  }
  for (const folder of bundle.folders) folderIds.add(folder.id)
  return { itemIds: [...itemIds], folderIds: [...folderIds], sources: [...sources] }
}

function mergeFolders(saved: PlaylistFolder[], bundle: PlaylistFolder[], seen: BundledSeen) {
  const present = new Set(saved.map(folder => folder.id))
  const seenIds = new Set(seen.folderIds)
  const added: PlaylistFolder[] = []
  for (const folder of bundle) {
    if (present.has(folder.id) || seenIds.has(folder.id)) continue
    present.add(folder.id)
    added.push(folder)
  }
  return [
    ...saved,
    ...added.map(folder => folder.parentId && !present.has(folder.parentId) ? { ...folder, parentId: undefined } : folder),
  ]
}

function mergePlaylist(saved: PlaylistItem[], bundle: PlaylistItem[], seen: BundledSeen) {
  const ids = new Set(saved.map(item => item.id))
  const urls = new Set(saved.map(item => item.url))
  const sources = new Set(saved.map(item => sourceKey(item.url)).filter((key): key is string => Boolean(key)))
  const seenIds = new Set(seen.itemIds)
  const seenSources = new Set(seen.sources)
  const added: PlaylistItem[] = []
  for (const item of bundle) {
    const key = sourceKey(item.url)
    if (ids.has(item.id) || urls.has(item.url) || (key !== null && sources.has(key))) continue
    if (seenIds.has(item.id) || (key !== null && seenSources.has(key))) continue
    ids.add(item.id)
    urls.add(item.url)
    if (key) sources.add(key)
    added.push(item)
  }
  return [...saved, ...added]
}

// First visit uses the bundled classes. A saved library keeps the user's
// entries and gains bundled classes they have not already got or removed.
export function mergeBundledLibrary(saved: SavedLibrary | null): SeededLibrary {
  const bundle = bundled()
  const playlist = Array.isArray(saved?.playlist) ? saved.playlist : []
  const folders = Array.isArray(saved?.folders) ? saved.folders : []
  const activeId = typeof saved?.activeId === "string" ? saved.activeId : null
  if (!bundle) return { playlist, folders, activeId, bundledSeen: bundledSeenFrom(saved?.bundledSeen) ?? emptySeen() }
  if (!saved) {
    return { playlist: bundle.playlist, folders: bundle.folders, activeId: bundle.activeId, bundledSeen: remember(bundle, emptySeen()) }
  }
  const seen = bundledSeenFrom(saved.bundledSeen) ?? emptySeen()
  return {
    playlist: mergePlaylist(playlist, bundle.playlist, seen),
    folders: mergeFolders(folders, bundle.folders, seen),
    activeId,
    bundledSeen: remember(bundle, seen),
  }
}
