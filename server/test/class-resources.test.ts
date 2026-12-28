import { describe, expect, it } from "vitest"
import { classResourceFor } from "../../src/class-resources"
import defaultLibrary from "../../src/data/defaultLibrary.json"
import { mergeBundledLibrary } from "../../src/bundled-library"

const class08 = {
  url: "https://www.youtube.com/watch?v=rYtH0uK4Qks",
  title: "Class 08 Recording — Python Recap 1",
}
const class09 = {
  url: "https://www.youtube.com/watch?v=CMMfcE4s_pU",
  title: "Class 09 Recording — Python Recap 2",
}
const class10 = {
  url: "https://www.youtube.com/watch?v=uYkc5tgh2so",
  title: "Class 10 Recording — Prompt Engineering & AI Workflow",
}

describe("class resources", () => {
  it("returns the lesson page for Class 08, Class 09, and Class 10", () => {
    expect(classResourceFor(class08)).toEqual({
      url: "https://iftesamulohy.github.io/recap-python-batch3/",
      title: "Resource",
    })
    expect(classResourceFor(class09)).toEqual({
      url: "https://iftesamulohy.github.io/recap-python-batch3-part2/",
      title: "Resource",
    })
    expect(classResourceFor(class10)).toEqual({
      url: "https://iftesamulohy.github.io/class-08-project/",
      title: "Class Project — নিজের প্রথম AI tool",
    })
  })

  it("finds the resource on an already-saved copy and on a youtu.be link", () => {
    expect(classResourceFor({
      url: "https://youtu.be/rYtH0uK4Qks",
      sourceVideoId: "rYtH0uK4Qks",
    })?.url).toBe("https://iftesamulohy.github.io/recap-python-batch3/")
    expect(classResourceFor({
      url: "https://www.youtube.com/watch?v=uYkc5tgh2so&t=12s",
    })?.url).toBe("https://iftesamulohy.github.io/class-08-project/")
  })

  it("returns nothing for classes without a resource", () => {
    expect(classResourceFor({ url: "https://www.youtube.com/watch?v=sWBs7Dyi2PQ" })).toBeNull()
    expect(classResourceFor({ url: "https://www.youtube.com/watch?v=J5Agq2wsyas" })).toBeNull()
    expect(classResourceFor({ url: "https://www.youtube.com/watch?v=1CENzOFjzJI" })).toBeNull()
    expect(classResourceFor({ url: "https://example.com/notes.mp4" })).toBeNull()
    expect(classResourceFor(null)).toBeNull()
  })

  it("still finds Class 08 and Class 09 resources after merging a saved library", () => {
    const savedItems = defaultLibrary.playlist
      .filter(item => !item.url.includes("uYkc5tgh2so") && !item.url.includes("1CENzOFjzJI"))
      .map(item => ({ ...item, title: item.title.replace(" Recording", "") }))
    const loaded = mergeBundledLibrary({
      playlist: savedItems,
      folders: defaultLibrary.folders,
      activeId: savedItems[0]?.id ?? null,
      bundledSeen: {
        itemIds: savedItems.map(item => item.id),
        folderIds: defaultLibrary.folders.map(folder => folder.id),
        sources: savedItems.map(item => `yt:${new URL(item.url).searchParams.get("v")}`),
      },
      progress: {},
      migrations: ["restore-class-04-05"],
    })
    const saved08 = loaded.playlist.find(item => item.url.includes("rYtH0uK4Qks"))
    const saved09 = loaded.playlist.find(item => item.url.includes("CMMfcE4s_pU"))
    const saved10 = loaded.playlist.find(item => item.url.includes("uYkc5tgh2so"))
    const saved11 = loaded.playlist.find(item => item.url.includes("1CENzOFjzJI"))
    const saved01 = loaded.playlist.find(item => item.url.includes("sWBs7Dyi2PQ"))
    expect(classResourceFor(saved08)?.url).toBe("https://iftesamulohy.github.io/recap-python-batch3/")
    expect(classResourceFor(saved09)?.url).toBe("https://iftesamulohy.github.io/recap-python-batch3-part2/")
    expect(classResourceFor(saved10)?.url).toBe("https://iftesamulohy.github.io/class-08-project/")
    expect(classResourceFor(saved11)).toBeNull()
    expect(classResourceFor(saved01)).toBeNull()
  })
})
