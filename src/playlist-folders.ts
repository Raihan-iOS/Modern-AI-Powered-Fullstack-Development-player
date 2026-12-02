import type { PlaylistFolder, PlaylistItem } from "./PlaylistDrawer"

export function folderPath(folders: PlaylistFolder[], id?: string) {
  const byId = new Map(folders.map(folder => [folder.id, folder]))
  const visited = new Set<string>()
  const path: PlaylistFolder[] = []
  while (id && !visited.has(id)) {
    const folder = byId.get(id)
    if (!folder) break
    visited.add(id)
    path.unshift(folder)
    id = folder.parentId
  }
  return path
}

export function removeFolder(folders: PlaylistFolder[], items: PlaylistItem[], id: string) {
  const folder = folders.find(entry => entry.id === id)
  if (!folder) return { folders, items }
  return {
    folders: folders.filter(entry => entry.id !== id).map(entry =>
      entry.parentId === id ? { ...entry, parentId: folder.parentId } : entry,
    ),
    items: items.map(item => item.folderId === id ? { ...item, folderId: folder.parentId } : item),
  }
}
