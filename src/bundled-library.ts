import type { PlaylistFolder, PlaylistItem } from "./PlaylistDrawer"
import defaultLibrary from "./data/defaultLibrary.json"
import { readLibraryBackup } from "./library-backup"
import {
  explicitStreamVideoId, isGoogleVideoStreamUrl, normalizeSourceItem,
  parseSourceUrl, youtubePlaybackUrl, youtubeVideoId,
} from "./source-url"

export type BundledSeen = { itemIds: string[]; folderIds: string[]; sources: string[] }

type SavedLibrary = {
  playlist?: PlaylistItem[]
  folders?: PlaylistFolder[]
  activeId?: string | null
  bundledSeen?: unknown
  progress?: unknown
  migrations?: unknown
}

export type SeededLibrary = {
  playlist: PlaylistItem[]
  folders: PlaylistFolder[]
  activeId: string | null
  bundledSeen: BundledSeen
  progress: Record<string, number>
  migrations: string[]
}

// Re-adds Class 04 and Class 05 once for libraries that lost them while bundledSeen blocked a re-add.
export const classRestoreMigration = "restore-class-04-05"
const restoredClassVideoIds = ["GD07TrnIS0c", "2_00reqLDkg"]
const courseFolderId = "99239886-32fe-434d-86d9-f9dd18d6ef80"
const leadingCourseMark = /^[\u00b7\u2022\u2219\u30fb]\s+/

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

function migrationsFrom(value: unknown) {
  return Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === "string"))] : []
}

function hasYouTubeVideo(playlist: PlaylistItem[], videoId: string) {
  return playlist.some(item => youtubeVideoId(item.url) === videoId)
}

function addMissingFolders(saved: PlaylistFolder[], bundle: PlaylistFolder[], folderIds: string[]) {
  const present = new Set(saved.map(folder => folder.id))
  const wanted = new Set(folderIds)
  const added: PlaylistFolder[] = []
  for (const folder of bundle) {
    if (!wanted.has(folder.id) || present.has(folder.id)) continue
    present.add(folder.id)
    added.push(folder.parentId && !present.has(folder.parentId) ? { ...folder, parentId: undefined } : folder)
  }
  return [...saved, ...added]
}

// One load brings Class 04 and Class 05 back if they were dropped while bundledSeen still listed them.
// A later delete stays deleted. Restore course videos is what brings removed classes back after that.
function restoreMissingClasses(
  playlist: PlaylistItem[],
  folders: PlaylistFolder[],
  bundle: NonNullable<ReturnType<typeof bundled>>,
  migrations: string[],
) {
  if (migrations.includes(classRestoreMigration)) return { playlist, folders, migrations }
  const nextMigrations = [...migrations, classRestoreMigration]
  let next = playlist
  const neededFolders: string[] = []
  for (const videoId of restoredClassVideoIds) {
    if (hasYouTubeVideo(next, videoId)) continue
    const item = bundle.playlist.find(entry => youtubeVideoId(entry.url) === videoId)
    if (!item) continue
    next = [...next, normalizeSourceItem(item)]
    if (item.folderId) neededFolders.push(item.folderId)
  }
  return { playlist: next, folders: addMissingFolders(folders, bundle.folders, neededFolders), migrations: nextMigrations }
}

function withoutBundledSeen(seen: BundledSeen, bundle: NonNullable<ReturnType<typeof bundled>>): BundledSeen {
  const itemIds = new Set(bundle.playlist.map(item => item.id))
  const sources = new Set(bundle.playlist.map(item => sourceKey(item.url)).filter((key): key is string => Boolean(key)))
  const folderIds = new Set(bundle.folders.map(folder => folder.id))
  return {
    itemIds: seen.itemIds.filter(id => !itemIds.has(id)),
    sources: seen.sources.filter(source => !sources.has(source)),
    folderIds: seen.folderIds.filter(id => !folderIds.has(id)),
  }
}

function copyProgress(value: unknown): Record<string, number> {
  if (!record(value)) return {}
  const progress: Record<string, number> = {}
  for (const [id, seconds] of Object.entries(value)) {
    if (typeof seconds === "number" && Number.isFinite(seconds) && seconds >= 0) progress[id] = seconds
  }
  return progress
}

function titleKey(title: string) {
  return title
    .normalize("NFKC")
    .replace(/[\u00b7\u2022\u2219\u30fb]/g, " ")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ")
}

function classNumber(title: string) {
  const match = /\bclass\s+0*(\d+)\b/i.exec(title)
  return match ? String(Number(match[1])) : null
}

function streamUrls(item: PlaylistItem) {
  return [item.url, item.originalHlsUrl, item.originalMediaUrl].filter((url): url is string => Boolean(url && isGoogleVideoStreamUrl(url)))
}

function bundledYouTube(bundle: PlaylistItem[]) {
  return bundle.flatMap(item => {
    const id = youtubeVideoId(item.url)
    return id ? [{ item, id }] : []
  })
}

// A saved googlevideo manifest or videoplayback URL is the same class as a bundled
// YouTube video when the title matches, or when the stream URL carries that video's id.
function findBundledMatch(item: PlaylistItem, bundle: PlaylistItem[]): PlaylistItem | null {
  const streams = streamUrls(item)
  if (!streams.length) return null
  const videos = bundledYouTube(bundle)
  let sawExplicit = false
  for (const url of streams) {
    const id = explicitStreamVideoId(url)
    if (!id) continue
    sawExplicit = true
    const match = videos.find(entry => entry.id === id)
    if (match) return match.item
  }
  if (sawExplicit) return null
  const key = titleKey(item.title)
  if (key) {
    const titled = videos.filter(entry => titleKey(entry.item.title) === key)
    if (titled.length === 1) return titled[0].item
  }
  const number = classNumber(item.title)
  if (!number) return null
  const numbered = videos.filter(entry => classNumber(entry.item.title) === number)
  return numbered.length === 1 ? numbered[0].item : null
}

function adoptBundledYouTube(item: PlaylistItem, bundled: PlaylistItem): PlaylistItem {
  const id = youtubeVideoId(bundled.url)
  if (!id) return item
  return normalizeSourceItem({
    ...item,
    url: youtubePlaybackUrl(bundled.url) ?? bundled.url,
    kind: "youtube",
    sourceVideoId: id,
    title: item.title.trim() ? item.title : bundled.title,
    folderId: item.folderId ?? bundled.folderId,
    originalHlsUrl: item.originalHlsUrl && isGoogleVideoStreamUrl(item.originalHlsUrl) ? undefined : item.originalHlsUrl,
    originalMediaUrl: item.originalMediaUrl && isGoogleVideoStreamUrl(item.originalMediaUrl) ? undefined : item.originalMediaUrl,
  })
}

function keepScore(item: PlaylistItem, progress: Record<string, number>) {
  return (item.analysis ? 4 : 0) + (typeof progress[item.id] === "number" ? 2 : 0) + (item.folderId ? 1 : 0)
}

function combineYouTube(a: PlaylistItem, b: PlaylistItem, progress: Record<string, number>): PlaylistItem {
  const primary = keepScore(b, progress) > keepScore(a, progress) ? b : a
  const secondary = primary === a ? b : a
  const url = youtubeVideoId(primary.url) ? primary.url : secondary.url
  const merged: PlaylistItem = {
    ...primary,
    url,
    kind: "youtube",
    sourceVideoId: youtubeVideoId(url) ?? primary.sourceVideoId ?? secondary.sourceVideoId,
    title: primary.title.trim() ? primary.title : secondary.title,
    folderId: primary.folderId ?? secondary.folderId,
    analysis: primary.analysis ?? secondary.analysis,
    originalHlsUrl: primary.originalHlsUrl ?? secondary.originalHlsUrl,
    originalMediaUrl: primary.originalMediaUrl ?? secondary.originalMediaUrl,
  }
  const values = [progress[a.id], progress[b.id]].filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0)
  if (values.length) progress[merged.id] = Math.max(...values)
  if (merged.id !== a.id) delete progress[a.id]
  if (merged.id !== b.id) delete progress[b.id]
  return merged
}

function collapseYouTubeDuplicates(items: PlaylistItem[], progress: Record<string, number>, activeId: string | null) {
  const indexByVideo = new Map<string, number>()
  const playlist: PlaylistItem[] = []
  for (const item of items) {
    const videoId = item.kind === "youtube" ? youtubeVideoId(item.url) : null
    if (!videoId) {
      playlist.push(item)
      continue
    }
    const existingIndex = indexByVideo.get(videoId)
    if (existingIndex === undefined) {
      indexByVideo.set(videoId, playlist.length)
      playlist.push(item)
      continue
    }
    const previous = playlist[existingIndex]
    const kept = combineYouTube(previous, item, progress)
    playlist[existingIndex] = kept
    const droppedId = kept.id === previous.id ? item.id : previous.id
    if (activeId === droppedId) activeId = kept.id
  }
  return { playlist, activeId }
}

function healSavedStreams(saved: PlaylistItem[], bundle: PlaylistItem[]) {
  return saved.map(item => {
    const normalized = normalizeSourceItem(item)
    const match = findBundledMatch(item, bundle) ?? findBundledMatch(normalized, bundle)
    return match ? adoptBundledYouTube(normalized, match) : normalized
  })
}

function canonicalCourseTitle(title: string) {
  return title.replace(leadingCourseMark, "").trim()
}

function courseOrderIndex(item: PlaylistItem, course: PlaylistItem[]) {
  const id = youtubeVideoId(item.url)
  if (id) {
    const index = course.findIndex(entry => youtubeVideoId(entry.url) === id)
    if (index >= 0) return index
  }
  const number = classNumber(item.title)
  if (!number) return null
  const matches = course.flatMap((entry, index) => classNumber(entry.title) === number ? [index] : [])
  if (matches.length !== 1) return null
  const title = titleKey(item.title)
  const bundledTitle = titleKey(course[matches[0]].title)
  const bare = title === `class ${number}` || title === `class ${number.padStart(2, "0")}`
  return title === bundledTitle || bare ? matches[0] : null
}

function tidyCourseTitle(item: PlaylistItem, course: PlaylistItem[]) {
  const id = youtubeVideoId(item.url)
  const match = id ? course.find(entry => youtubeVideoId(entry.url) === id) : undefined
  if (!match) return item
  const canonical = canonicalCourseTitle(match.title)
  if (titleKey(canonicalCourseTitle(item.title)) !== titleKey(canonical)) return item
  return item.title === canonical ? item : { ...item, title: canonical }
}

// Course classes follow defaultLibrary order (Class 01, 02, … including later classes).
// Other videos in that folder keep their relative order after the classes.
export function arrangeCourseFolder(playlist: PlaylistItem[], bundlePlaylist: PlaylistItem[] = bundled()?.playlist ?? []): PlaylistItem[] {
  const course = bundlePlaylist.filter(item => item.folderId === courseFolderId)
  if (!course.length) return playlist
  const tidied = playlist.map(item => tidyCourseTitle(item, course))
  const slots: number[] = []
  tidied.forEach((item, index) => { if (item.folderId === courseFolderId) slots.push(index) })
  if (slots.length < 2) return tidied
  const ordered = slots.map(index => ({ item: tidied[index], index })).sort((a, b) => {
    const ai = courseOrderIndex(a.item, course)
    const bi = courseOrderIndex(b.item, course)
    if (ai !== null && bi !== null) return ai - bi || a.index - b.index
    if (ai !== null) return -1
    if (bi !== null) return 1
    return a.index - b.index
  })
  const next = [...tidied]
  slots.forEach((slot, index) => { next[slot] = ordered[index].item })
  return next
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
  const progress = copyProgress(saved?.progress)
  const migrations = migrationsFrom(saved?.migrations)
  if (!bundle) {
    return {
      playlist: playlist.map(item => normalizeSourceItem(item)),
      folders,
      activeId,
      bundledSeen: bundledSeenFrom(saved?.bundledSeen) ?? emptySeen(),
      progress,
      migrations,
    }
  }
  if (!saved) {
    return {
      playlist: arrangeCourseFolder(bundle.playlist.map(item => normalizeSourceItem(item)), bundle.playlist),
      folders: bundle.folders,
      activeId: bundle.activeId,
      bundledSeen: remember(bundle, emptySeen()),
      progress: {},
      migrations: migrationsFrom([classRestoreMigration]),
    }
  }
  const seen = bundledSeenFrom(saved.bundledSeen) ?? emptySeen()
  const healed = healSavedStreams(playlist, bundle.playlist)
  const collapsed = collapseYouTubeDuplicates(healed, progress, activeId)
  const restored = restoreMissingClasses(collapsed.playlist, folders, bundle, migrations)
  return {
    playlist: arrangeCourseFolder(mergePlaylist(restored.playlist, bundle.playlist, seen).map(item => normalizeSourceItem(item)), bundle.playlist),
    folders: mergeFolders(restored.folders, bundle.folders, seen),
    activeId: collapsed.activeId,
    bundledSeen: remember(bundle, seen),
    progress,
    migrations: restored.migrations,
  }
}

// Puts removed course videos back. bundledSeen no longer treats them as deleted.
// A YouTube video the user already added by hand is left as the only copy.
export function restoreBundledLibrary(current: {
  playlist: PlaylistItem[]
  folders: PlaylistFolder[]
  activeId: string | null
  bundledSeen: BundledSeen
  progress?: Record<string, number>
  migrations?: string[]
}): SeededLibrary {
  const bundle = bundled()
  const progress = copyProgress(current.progress)
  const migrations = migrationsFrom(current.migrations)
  if (!bundle) {
    return {
      playlist: current.playlist.map(item => normalizeSourceItem(item)),
      folders: current.folders,
      activeId: current.activeId,
      bundledSeen: current.bundledSeen,
      progress,
      migrations,
    }
  }
  const seen = withoutBundledSeen(current.bundledSeen, bundle)
  const healed = healSavedStreams(current.playlist, bundle.playlist)
  const collapsed = collapseYouTubeDuplicates(healed, progress, current.activeId)
  return {
    playlist: arrangeCourseFolder(mergePlaylist(collapsed.playlist, bundle.playlist, seen).map(item => normalizeSourceItem(item)), bundle.playlist),
    folders: mergeFolders(current.folders, bundle.folders, seen),
    activeId: collapsed.activeId,
    bundledSeen: remember(bundle, seen),
    progress,
    migrations,
  }
}
