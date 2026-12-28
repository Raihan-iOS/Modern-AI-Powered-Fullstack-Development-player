import { describe, expect, it } from "vitest"
import defaultLibrary from "../../src/data/defaultLibrary.json"
import { arrangeCourseFolder, classRestoreMigration, mergeBundledLibrary, restoreBundledLibrary, type BundledSeen } from "../../src/bundled-library"
import { fabricatedStreamVideoId } from "../../src/source-url"

const folderId = "99239886-32fe-434d-86d9-f9dd18d6ef80"
const class04 = "GD07TrnIS0c"
const class05 = "2_00reqLDkg"
const user04 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
const user05 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
const manual04 = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"
const customFolder = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
const notes = { text: "functions and modules", createdAt: 10, basis: "captions" as const }

const manifest = (hex = "0123456789abcdef") =>
  `https://manifest.googlevideo.com/api/manifest/hls_playlist/expire/1700000000/ei/abc/ip/203.0.113.4/id/${hex}/source/youtube/requiressl/yes/playlist/index.m3u8`

const playback = (hex = "abcdef0123456789", extra = "") =>
  `https://rr3---sn-4g5e6nls.googlevideo.com/videoplayback?expire=1700000000&ei=abc&ip=203.0.113.4&id=${hex}&itag=18&source=youtube&requiressl=yes${extra}`

const bundleItems = defaultLibrary.playlist
const earlyClasses = bundleItems.filter(item => !item.url.includes(class04) && !item.url.includes(class05))

function videoIdOf(url: string) {
  try { return new URL(url).searchParams.get("v") } catch { return null }
}

function withVideo(playlist: { url: string }[], videoId: string) {
  return playlist.filter(item => videoIdOf(item.url) === videoId)
}

function seenFor(items: { id: string; url: string }[]): BundledSeen {
  return {
    itemIds: items.map(item => item.id),
    folderIds: [folderId],
    sources: items.flatMap(item => {
      const id = videoIdOf(item.url)
      return id ? [`yt:${id}`] : []
    }),
  }
}

function library(playlist: object[], extra: Record<string, unknown> = {}) {
  return {
    playlist,
    folders: [
      { id: folderId, name: "Modern AI Powered Fullstack Development" },
      { id: customFolder, name: "Notes" },
    ],
    activeId: user04,
    bundledSeen: seenFor(bundleItems),
    progress: { [user04]: 812.5, [user05]: 40 },
    ...extra,
  }
}

describe("saved googlevideo classes", () => {
  it("replaces expired Class 04 and Class 05 streams with the bundled YouTube videos", () => {
    const saved = library([
      ...earlyClasses,
      {
        id: user04,
        url: manifest(),
        title: "Class 04 Recording — Functions & Modules",
        kind: "hls",
        addedAt: 20,
        folderId: customFolder,
        analysis: notes,
      },
      {
        id: user05,
        url: playback(),
        title: "CLASS 05 RECORDING — DATA STRUCTURES",
        kind: "native",
        addedAt: 21,
        folderId,
      },
    ])
    const loaded = mergeBundledLibrary(saved)
    const found04 = withVideo(loaded.playlist, class04)
    const found05 = withVideo(loaded.playlist, class05)
    expect(found04).toHaveLength(1)
    expect(found05).toHaveLength(1)
    expect(found04[0]).toMatchObject({
      id: user04,
      url: `https://www.youtube.com/watch?v=${class04}`,
      kind: "youtube",
      sourceVideoId: class04,
      folderId: customFolder,
      analysis: notes,
    })
    expect(found05[0]).toMatchObject({
      id: user05,
      url: `https://www.youtube.com/watch?v=${class05}`,
      kind: "youtube",
      sourceVideoId: class05,
      folderId,
    })
    expect(loaded.progress[user04]).toBe(812.5)
    expect(loaded.progress[user05]).toBe(40)
    expect(withVideo(loaded.playlist, "sWBs7Dyi2PQ")).toHaveLength(1)
    expect(loaded.migrations).toContain(classRestoreMigration)
  })

  it("migrates repaired entries whose kind does not match a YouTube URL", () => {
    const fake = fabricatedStreamVideoId(manifest())
    const loaded = mergeBundledLibrary(library([
      ...earlyClasses,
      {
        id: user04,
        url: `https://www.youtube.com/watch?v=${class04}`,
        title: "Class 04 Recording — Functions & Modules",
        kind: "hls",
        addedAt: 20,
        folderId: customFolder,
        sourceVideoId: fake,
        originalHlsUrl: manifest(),
        analysis: notes,
      },
      {
        id: user05,
        url: playback(),
        title: "Class 05 Recording — Data Structures",
        kind: "youtube",
        addedAt: 21,
        folderId,
        sourceVideoId: fake,
      },
      {
        id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
        url: "https://youtu.be/dQw4w9WgVcQ",
        title: "Talk",
        kind: "native",
        addedAt: 22,
        sourceVideoId: "abcdefghijk",
      },
    ]))
    expect(withVideo(loaded.playlist, class04)).toEqual([expect.objectContaining({
      id: user04, kind: "youtube", sourceVideoId: class04, folderId: customFolder,
    })])
    expect(withVideo(loaded.playlist, class05)).toEqual([expect.objectContaining({
      id: user05, kind: "youtube", sourceVideoId: class05,
    })])
    expect(withVideo(loaded.playlist, "dQw4w9WgVcQ")[0]).toMatchObject({
      kind: "youtube",
      url: "https://www.youtube.com/watch?v=dQw4w9WgVcQ",
      sourceVideoId: "dQw4w9WgVcQ",
    })
  })

  it("collapses a bundled copy and keeps progress when the old stream is still there", () => {
    const bundled04 = bundleItems.find(item => item.url.includes(class04))!
    const loaded = mergeBundledLibrary(library([
      ...earlyClasses,
      bundled04,
      {
        id: user04,
        url: manifest(),
        title: "Class 04",
        kind: "hls",
        addedAt: 20,
        folderId: customFolder,
        analysis: notes,
      },
    ], { progress: { [user04]: 100, [bundled04.id]: 250 }, activeId: bundled04.id }))
    expect(withVideo(loaded.playlist, class04)).toHaveLength(1)
    const kept = withVideo(loaded.playlist, class04)[0] as { id: string }
    expect(kept.id).toBe(user04)
    expect(loaded.progress[user04]).toBe(250)
    expect(loaded.progress[bundled04.id]).toBeUndefined()
    expect(loaded.activeId).toBe(user04)
  })

  it("matches a stream by v= or docid and leaves an unrelated expired stream alone", () => {
    const loaded = mergeBundledLibrary(library([
      ...earlyClasses,
      {
        id: user04,
        url: `${manifest()}?v=${class04}`,
        title: "downloaded lecture",
        kind: "hls",
        addedAt: 20,
        folderId,
      },
      {
        id: user05,
        url: playback("0011223344556677", `&docid=${class05}`),
        title: "other download",
        kind: "native",
        addedAt: 21,
        folderId,
      },
      {
        id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
        url: manifest("fedcba9876543210"),
        title: "Office hours",
        kind: "youtube",
        addedAt: 22,
        folderId,
      },
    ]))
    expect(withVideo(loaded.playlist, class04)).toHaveLength(1)
    expect(withVideo(loaded.playlist, class05)).toHaveLength(1)
    const other = loaded.playlist.find(item => item.title === "Office hours")
    expect(other).toMatchObject({ kind: "hls", url: manifest("fedcba9876543210") })
  })
})

describe("deleted Class 04 and Class 05", () => {
  it("ships Class 04 and Class 05 on a first visit and records the one-time migration", () => {
    const seeded = mergeBundledLibrary(null)
    expect(withVideo(seeded.playlist, class04)).toHaveLength(1)
    expect(withVideo(seeded.playlist, class05)).toHaveLength(1)
    expect(seeded.migrations).toEqual([classRestoreMigration])
    expect(seeded.progress).toEqual({})
  })

  const kept = bundleItems.filter(item => !item.url.includes(class04) && !item.url.includes(class05))

  it("re-adds them once even when bundledSeen blocks bundled items", () => {
    const first = mergeBundledLibrary(library(kept, { activeId: kept[0]?.id ?? null, progress: {} }))
    expect(withVideo(first.playlist, class04)).toHaveLength(1)
    expect(withVideo(first.playlist, class05)).toHaveLength(1)
    expect(first.playlist.filter(item => item.url.includes("sWBs7Dyi2PQ"))).toHaveLength(1)
    expect(first.migrations).toContain(classRestoreMigration)
    expect(first.folders.some(folder => folder.id === folderId)).toBe(true)

    const removed = mergeBundledLibrary({
      playlist: first.playlist.filter(item => videoIdOf(item.url) !== class04 && videoIdOf(item.url) !== class05),
      folders: first.folders,
      activeId: first.activeId,
      bundledSeen: first.bundledSeen,
      progress: first.progress,
      migrations: first.migrations,
    })
    expect(withVideo(removed.playlist, class04)).toHaveLength(0)
    expect(withVideo(removed.playlist, class05)).toHaveLength(0)
  })

  it("restores missing course videos and does not duplicate a YouTube video added by hand", () => {
    const blocked = mergeBundledLibrary(library(kept, { activeId: null, progress: {} }))
    const deleted = {
      playlist: blocked.playlist.filter(item => videoIdOf(item.url) !== class04 && videoIdOf(item.url) !== class05),
      folders: blocked.folders,
      activeId: blocked.activeId,
      bundledSeen: blocked.bundledSeen,
      progress: blocked.progress,
      migrations: blocked.migrations,
    }
    const manual = {
      id: manual04,
      url: `https://www.youtube.com/watch?v=${class04}&t=12s`,
      title: "Class 04 Recording — Functions & Modules",
      kind: "youtube" as const,
      addedAt: 50,
      folderId: customFolder,
      analysis: notes,
    }
    const withManual = { ...deleted, playlist: [...deleted.playlist, manual] }
    expect(withVideo(mergeBundledLibrary(withManual).playlist, class04)).toHaveLength(1)

    const restored = restoreBundledLibrary(withManual)
    expect(withVideo(restored.playlist, class04)).toEqual([expect.objectContaining({
      id: manual04, kind: "youtube", folderId: customFolder, analysis: notes,
    })])
    expect(withVideo(restored.playlist, class05)).toHaveLength(1)
    expect(restored.bundledSeen.sources).toContain(`yt:${class04}`)
    expect(restored.bundledSeen.sources).toContain(`yt:${class05}`)

    const again = restoreBundledLibrary({
      playlist: restored.playlist,
      folders: restored.folders,
      activeId: restored.activeId,
      bundledSeen: restored.bundledSeen,
      progress: restored.progress,
      migrations: restored.migrations,
    })
    expect(withVideo(again.playlist, class04)).toHaveLength(1)
    expect(withVideo(again.playlist, class05)).toHaveLength(1)
    expect(again.playlist).toHaveLength(restored.playlist.length)
  })
})

describe("course folder order", () => {
  const titles = [
    "Class 01 Recording — Setup & AI Tools Introduction",
    "Class 02 Recording — Python Fundamentals",
    "Class 03 Recording — Control Flow & Loops",
    "Class 04 Recording — Functions & Modules",
    "Class 05 Recording — Data Structures",
    "Class 06 Recording — Object Oriented Programming",
    "Class 07 Recording — File & Error Handling",
    "Class 08 Recording — Python Recap 1",
    "Class 09 Recording — Python Recap 2",
    "Class 10 Recording — Prompt Engineering & AI Workflow",
    "Class 11 Recording — Django Setup & MVT",
  ]

  it("orders a fresh library as Class 01 through 11 without the stray title mark", () => {
    const seeded = mergeBundledLibrary(null)
    expect(seeded.playlist.map(item => item.title)).toEqual(titles)
  })

  it("reorders a saved library so Class 04 and 05 sit between 03 and 06", () => {
    const byVideo = (id: string) => bundleItems.find(item => item.url.includes(id))!
    const class01 = { ...byVideo("sWBs7Dyi2PQ"), title: "· Class 01 Recording — Setup & AI Tools Introduction" }
    const class03 = { ...byVideo("QRse0Zeba4Q"), title: "· Class 03 Recording — Control Flow & Loops" }
    const renamed = { ...byVideo("44OGZ93MIdI"), title: "Intro session" }
    const manualA = { id: "11111111-1111-4111-8111-111111111111", url: "https://example.com/notes.mp4", title: "Lab notes", kind: "native" as const, addedAt: 1, folderId }
    const manualB = { id: "22222222-2222-4222-8222-222222222222", url: "https://example.com/scratch.mp4", title: "Class 04 scratch pad", kind: "native" as const, addedAt: 2, folderId }
    const unfiled = { id: "33333333-3333-4333-8333-333333333333", url: "https://example.com/clip.mp4", title: "Unfiled clip", kind: "native" as const, addedAt: 3 }
    const loaded = mergeBundledLibrary(library([
      class01,
      manualA,
      renamed,
      class03,
      byVideo("e26Gi4qopz4"),
      byVideo("J5Agq2wsyas"),
      byVideo("rYtH0uK4Qks"),
      byVideo("CMMfcE4s_pU"),
      byVideo("uYkc5tgh2so"),
      byVideo("1CENzOFjzJI"),
      unfiled,
      byVideo("GD07TrnIS0c"),
      byVideo("2_00reqLDkg"),
      manualB,
    ], { migrations: [classRestoreMigration], activeId: class01.id }))
    expect(loaded.playlist.filter(item => item.folderId === folderId).map(item => item.title)).toEqual([
      titles[0],
      "Intro session",
      titles[2],
      titles[3],
      titles[4],
      titles[5],
      titles[6],
      titles[7],
      titles[8],
      titles[9],
      titles[10],
      "Lab notes",
      "Class 04 scratch pad",
    ])
    expect(loaded.playlist.findIndex(item => item.id === unfiled.id)).toBe(10)
    expect(loaded.playlist.find(item => item.url.includes("sWBs7Dyi2PQ"))?.title.startsWith("·")).toBe(false)
  })

  it("slots a later bundled class after Class 07 and leaves other videos in place", () => {
    const course = (number: string, id: string) => ({
      id: `${id}0000-0000-4000-8000-000000000000`.slice(0, 36),
      url: `https://www.youtube.com/watch?v=${id}`,
      title: `Class ${number} Recording`,
      kind: "youtube" as const,
      addedAt: 1,
      folderId,
    })
    const bundle = [course("01", "aaaaaaaaaaa"), course("07", "bbbbbbbbbbb"), course("08", "ccccccccccc")]
    const manual = { id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", url: "https://example.com/hours.mp4", title: "Office hours", kind: "native" as const, addedAt: 2, folderId }
    const elsewhere = { id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", url: "https://example.com/else.mp4", title: "Elsewhere", kind: "native" as const, addedAt: 3 }
    const playlist = [course("07", "bbbbbbbbbbb"), manual, elsewhere, course("01", "aaaaaaaaaaa"), course("08", "ccccccccccc")]
    const ordered = arrangeCourseFolder(playlist, bundle)
    expect(ordered.filter(item => item.folderId === folderId).map(item => item.title)).toEqual([
      "Class 01 Recording",
      "Class 07 Recording",
      "Class 08 Recording",
      "Office hours",
    ])
    expect(ordered.findIndex(item => item.id === elsewhere.id)).toBe(2)
  })
})

describe("bundled Class 08 and Class 09", () => {
  const class08 = "rYtH0uK4Qks"
  const class09 = "CMMfcE4s_pU"
  const class10 = "uYkc5tgh2so"
  const class11 = "1CENzOFjzJI"
  const previous = bundleItems.filter(item => !item.url.includes(class08) && !item.url.includes(class09) && !item.url.includes(class10) && !item.url.includes(class11))

  it("adds Class 08 and Class 09 after Class 07 for a library that already has Classes 01 through 07", () => {
    const saved = library(previous, {
      activeId: previous[0]?.id ?? null,
      progress: {},
      migrations: [classRestoreMigration],
      bundledSeen: seenFor(previous),
    })
    const loaded = mergeBundledLibrary(saved)
    expect(withVideo(loaded.playlist, class08)).toEqual([expect.objectContaining({
      url: `https://www.youtube.com/watch?v=${class08}`,
      title: "Class 08 Recording — Python Recap 1",
      kind: "youtube",
      folderId,
    })])
    expect(withVideo(loaded.playlist, class09)).toEqual([expect.objectContaining({
      url: `https://www.youtube.com/watch?v=${class09}`,
      title: "Class 09 Recording — Python Recap 2",
      kind: "youtube",
      folderId,
    })])
    expect(loaded.playlist.filter(item => item.folderId === folderId).map(item => item.title)).toEqual([
      "Class 01 Recording — Setup & AI Tools Introduction",
      "Class 02 Recording — Python Fundamentals",
      "Class 03 Recording — Control Flow & Loops",
      "Class 04 Recording — Functions & Modules",
      "Class 05 Recording — Data Structures",
      "Class 06 Recording — Object Oriented Programming",
      "Class 07 Recording — File & Error Handling",
      "Class 08 Recording — Python Recap 1",
      "Class 09 Recording — Python Recap 2",
      "Class 10 Recording — Prompt Engineering & AI Workflow",
      "Class 11 Recording — Django Setup & MVT",
    ])
    expect(loaded.bundledSeen.sources).toContain(`yt:${class08}`)
    expect(loaded.bundledSeen.sources).toContain(`yt:${class09}`)
    expect(loaded.bundledSeen.sources).toContain(`yt:${class10}`)
    expect(loaded.bundledSeen.sources).toContain(`yt:${class11}`)

    const again = mergeBundledLibrary({
      playlist: loaded.playlist,
      folders: loaded.folders,
      activeId: loaded.activeId,
      bundledSeen: loaded.bundledSeen,
      progress: loaded.progress,
      migrations: loaded.migrations,
    })
    expect(withVideo(again.playlist, class08)).toHaveLength(1)
    expect(withVideo(again.playlist, class09)).toHaveLength(1)
    expect(again.playlist).toHaveLength(loaded.playlist.length)

    const removed = mergeBundledLibrary({
      playlist: again.playlist.filter(item => videoIdOf(item.url) !== class08 && videoIdOf(item.url) !== class09),
      folders: again.folders,
      activeId: again.activeId,
      bundledSeen: again.bundledSeen,
      progress: again.progress,
      migrations: again.migrations,
    })
    expect(withVideo(removed.playlist, class08)).toHaveLength(0)
    expect(withVideo(removed.playlist, class09)).toHaveLength(0)
  })
})

describe("bundled Class 10", () => {
  const class10 = "uYkc5tgh2so"
  const class11 = "1CENzOFjzJI"
  const previous = bundleItems.filter(item => !item.url.includes(class10) && !item.url.includes(class11))

  it("adds Class 10 after Class 09 for a library that already has Classes 01 through 09", () => {
    const saved = library(previous, {
      activeId: previous[0]?.id ?? null,
      progress: {},
      migrations: [classRestoreMigration],
      bundledSeen: seenFor(previous),
    })
    const loaded = mergeBundledLibrary(saved)
    expect(withVideo(loaded.playlist, class10)).toEqual([expect.objectContaining({
      url: `https://www.youtube.com/watch?v=${class10}`,
      title: "Class 10 Recording — Prompt Engineering & AI Workflow",
      kind: "youtube",
      folderId,
    })])
    expect(loaded.playlist.filter(item => item.folderId === folderId).map(item => item.title)).toEqual([
      "Class 01 Recording — Setup & AI Tools Introduction",
      "Class 02 Recording — Python Fundamentals",
      "Class 03 Recording — Control Flow & Loops",
      "Class 04 Recording — Functions & Modules",
      "Class 05 Recording — Data Structures",
      "Class 06 Recording — Object Oriented Programming",
      "Class 07 Recording — File & Error Handling",
      "Class 08 Recording — Python Recap 1",
      "Class 09 Recording — Python Recap 2",
      "Class 10 Recording — Prompt Engineering & AI Workflow",
      "Class 11 Recording — Django Setup & MVT",
    ])
    expect(loaded.bundledSeen.sources).toContain(`yt:${class10}`)
    expect(loaded.bundledSeen.sources).toContain(`yt:${class11}`)

    const again = mergeBundledLibrary({
      playlist: loaded.playlist,
      folders: loaded.folders,
      activeId: loaded.activeId,
      bundledSeen: loaded.bundledSeen,
      progress: loaded.progress,
      migrations: loaded.migrations,
    })
    expect(withVideo(again.playlist, class10)).toHaveLength(1)
    expect(again.playlist).toHaveLength(loaded.playlist.length)

    const removed = mergeBundledLibrary({
      playlist: again.playlist.filter(item => videoIdOf(item.url) !== class10),
      folders: again.folders,
      activeId: again.activeId,
      bundledSeen: again.bundledSeen,
      progress: again.progress,
      migrations: again.migrations,
    })
    expect(withVideo(removed.playlist, class10)).toHaveLength(0)
  })
})

describe("bundled Class 11", () => {
  const class11 = "1CENzOFjzJI"
  const previous = bundleItems.filter(item => !item.url.includes(class11))

  it("adds Class 11 after Class 10 for a library that already has Classes 01 through 10", () => {
    const saved = library(previous, {
      activeId: previous[0]?.id ?? null,
      progress: {},
      migrations: [classRestoreMigration],
      bundledSeen: seenFor(previous),
    })
    const loaded = mergeBundledLibrary(saved)
    expect(withVideo(loaded.playlist, class11)).toEqual([expect.objectContaining({
      url: `https://www.youtube.com/watch?v=${class11}`,
      title: "Class 11 Recording — Django Setup & MVT",
      kind: "youtube",
      folderId,
    })])
    expect(loaded.playlist.filter(item => item.folderId === folderId).map(item => item.title)).toEqual([
      "Class 01 Recording — Setup & AI Tools Introduction",
      "Class 02 Recording — Python Fundamentals",
      "Class 03 Recording — Control Flow & Loops",
      "Class 04 Recording — Functions & Modules",
      "Class 05 Recording — Data Structures",
      "Class 06 Recording — Object Oriented Programming",
      "Class 07 Recording — File & Error Handling",
      "Class 08 Recording — Python Recap 1",
      "Class 09 Recording — Python Recap 2",
      "Class 10 Recording — Prompt Engineering & AI Workflow",
      "Class 11 Recording — Django Setup & MVT",
    ])
    expect(loaded.bundledSeen.sources).toContain(`yt:${class11}`)

    const again = mergeBundledLibrary({
      playlist: loaded.playlist,
      folders: loaded.folders,
      activeId: loaded.activeId,
      bundledSeen: loaded.bundledSeen,
      progress: loaded.progress,
      migrations: loaded.migrations,
    })
    expect(withVideo(again.playlist, class11)).toHaveLength(1)
    expect(again.playlist).toHaveLength(loaded.playlist.length)

    const removed = mergeBundledLibrary({
      playlist: again.playlist.filter(item => videoIdOf(item.url) !== class11),
      folders: again.folders,
      activeId: again.activeId,
      bundledSeen: again.bundledSeen,
      progress: again.progress,
      migrations: again.migrations,
    })
    expect(withVideo(removed.playlist, class11)).toHaveLength(0)
  })
})
