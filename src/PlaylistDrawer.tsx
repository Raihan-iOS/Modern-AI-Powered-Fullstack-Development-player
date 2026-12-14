import * as Menu from "@radix-ui/react-dropdown-menu"
import { ArrowLeft, ChevronRight, CirclePlay, Download, Ellipsis, Film, Folder, FolderInput, FolderPlus, Inbox, Link2, ListVideo, Pause, Pencil, Radio, RotateCcw, Trash2, Upload, X } from "lucide-react"
import { Fragment, useEffect, useRef, useState, type FormEvent } from "react"
import type { VideoAnalysis } from "./analysis-client"
import { arrangeCourseFolder } from "./bundled-library"
import { folderPath } from "./playlist-folders"

export type SourceKind = "native" | "hls" | "youtube"
export type PlaylistItem = {
  id: string
  url: string
  title: string
  kind: SourceKind
  addedAt: number
  originalHlsUrl?: string
  originalMediaUrl?: string
  sourceVideoId?: string
  folderId?: string
  analysis?: VideoAnalysis
}
export type PlaylistFolder = { id: string; name: string; parentId?: string }

type Props = {
  open: boolean
  items: PlaylistItem[]
  folders: PlaylistFolder[]
  activeId: string | null
  playing: boolean
  onClose: () => void
  onSelect: (id: string) => void
  onAddTo: (id: string) => void
  onCreateFolder: (name: string, parentId?: string) => string
  onRenameFolder: (id: string, name: string) => void
  onDeleteFolder: (id: string) => void
  onRenameVideo: (id: string, title: string) => void
  onMove: (id: string, folderId?: string) => void
  onRemove: (id: string) => void
  onExport: () => void
  onImport: (file: File) => Promise<string>
  onRestore: () => string
}

type Editor = { kind: "new"; parentId?: string } | { kind: "folder" | "video"; id: string }
const sourceIcons = { native: Film, hls: Radio, youtube: CirclePlay }
const sourceLabels = { native: "Direct media", hls: "HLS stream", youtube: "YouTube" }

export function PlaylistDrawer(props: Props) {
  const { open, items, folders, activeId, playing, onClose } = props
  const dialog = useRef<HTMLDialogElement>(null)
  const editorInput = useRef<HTMLInputElement>(null)
  const backupInput = useRef<HTMLInputElement>(null)
  const [backupMessage, setBackupMessage] = useState("")
  const [folderId, setFolderId] = useState<string>()
  const [editor, setEditor] = useState<Editor | null>(null)
  const [draft, setDraft] = useState("")
  const [confirmDelete, setConfirmDelete] = useState<string>()
  const folder = folders.find(item => item.id === folderId)
  const folderToDelete = folders.find(item => item.id === confirmDelete)
  const path = folderPath(folders, folder?.id)
  const childFolders = folders.filter(item => item.parentId === folder?.id)
  const visibleItems = arrangeCourseFolder(items).filter(item => folder ? item.folderId === folder.id : !folders.some(entry => entry.id === item.folderId))
  const nameLabel = editor?.kind === "video" ? "Video title" : "Folder name"

  useEffect(() => {
    const element = dialog.current
    if (open && element && !element.open) element.showModal()
    if (!open && element?.open) element.close()
  }, [open])

  useEffect(() => {
    if (editor) {
      editorInput.current?.focus()
      editorInput.current?.select()
    }
  }, [editor])

  function startEdit(next: Editor, value = "") {
    setConfirmDelete(undefined)
    setDraft(value)
    setEditor(next)
  }

  function close() {
    setEditor(null)
    setConfirmDelete(undefined)
    onClose()
  }

  function save(event: FormEvent) {
    event.preventDefault()
    const name = draft.trim()
    if (!editor || !name) return
    if (editor.kind === "new") setFolderId(props.onCreateFolder(name, editor.parentId))
    else if (editor.kind === "folder") props.onRenameFolder(editor.id, name)
    else props.onRenameVideo(editor.id, name)
    setEditor(null)
  }

  function openFolder(id?: string) {
    setFolderId(id)
    setEditor(null)
    setConfirmDelete(undefined)
  }

  return (
    <dialog ref={dialog} className="drawer" aria-labelledby="playlist-title"
      onCancel={event => { event.preventDefault(); close() }}
      onClick={event => { if (event.target === event.currentTarget) close() }}>
      <div className="drawer-content">
        <header className="drawer-head">
          <div className="drawer-heading">
            <span className="library-icon"><ListVideo /></span>
            <div><h2 id="playlist-title">Playlist</h2><p>{items.length} {items.length === 1 ? "video" : "videos"} · {folders.length} {folders.length === 1 ? "folder" : "folders"}</p></div>
          </div>
          <button className="icon-button" type="button" aria-label="Close playlist" onClick={close}><X /></button>
        </header>

        <div className="playlist-toolbar">
          {folder ? <button className="drawer-button" type="button" onClick={() => openFolder(folder.parentId)}><ArrowLeft /> Back</button> : <span>Library</span>}
          <button className="drawer-button new-folder" type="button" onClick={() => startEdit({ kind: "new", parentId: folder?.id })}><FolderPlus /> {folder ? "New subfolder" : "New folder"}</button>
        </div>

        {folder && <nav className="folder-path" aria-label="Folder path">
          <button type="button" onClick={() => openFolder()}>Library</button>
          {path.map(entry => <Fragment key={entry.id}>
            <ChevronRight aria-hidden="true" />
            {entry.id === folder.id ? <span aria-current="page">{entry.name}</span> : <button type="button" onClick={() => openFolder(entry.id)}>{entry.name}</button>}
          </Fragment>)}
        </nav>}

        {editor && <form className="playlist-editor" onSubmit={save}>
          <label htmlFor="playlist-name">{nameLabel}</label>
          <input id="playlist-name" ref={editorInput} value={draft} onChange={event => setDraft(event.target.value)} maxLength={120} required />
          <div>
            <button className="drawer-button" type="button" onClick={() => setEditor(null)}>Cancel</button>
            <button className="primary-button" type="submit" disabled={!draft.trim()}>{editor.kind === "new" ? editor.parentId ? "Create subfolder" : "Create folder" : "Save name"}</button>
          </div>
        </form>}

        {folderToDelete && <div className="playlist-editor folder-delete" role="group" aria-labelledby="delete-folder-title">
          <strong id="delete-folder-title">Delete “{folderToDelete.name}”?</strong>
          <p>Videos and subfolders will move to {folders.find(entry => entry.id === folderToDelete.parentId)?.name ?? "the library"}.</p>
          <div>
            <button className="drawer-button" type="button" onClick={() => setConfirmDelete(undefined)} autoFocus>Cancel</button>
            <button className="drawer-button remove-menu-item" type="button" onClick={() => {
              props.onDeleteFolder(folderToDelete.id)
              openFolder(folderToDelete.parentId)
            }}>Delete folder</button>
          </div>
        </div>}

        <div className="playlist-list">
          {childFolders.length > 0 && <section aria-labelledby="folder-heading">
            <h3 className="list-heading" id="folder-heading">{folder ? "Subfolders" : "Folders"}</h3>
            <ul className="library-list">{childFolders.map(entry => {
              const count = items.filter(item => item.folderId === entry.id).length
              const childCount = folders.filter(item => item.parentId === entry.id).length
              return <li className="library-row" key={entry.id}>
                <button className="library-row-main" type="button" onClick={() => openFolder(entry.id)}>
                  <span className="library-row-icon folder-icon"><Folder /></span>
                  <span className="item-copy"><strong>{entry.name}</strong><span>{count} {count === 1 ? "video" : "videos"}{childCount > 0 && ` · ${childCount} ${childCount === 1 ? "subfolder" : "subfolders"}`}</span></span>
                  <ChevronRight className="folder-chevron" />
                </button>
                <button className="icon-button" type="button" aria-label={`Rename folder ${entry.name}`} title="Rename folder" onClick={() => startEdit({ kind: "folder", id: entry.id }, entry.name)}><Pencil /></button>
              </li>
            })}</ul>
          </section>}

          <section aria-labelledby="videos-heading">
            <div className="library-section-head">
              <h3 className="list-heading" id="videos-heading">{folder ? folder.name : "Unfiled videos"}</h3>
              {folder && <div className="folder-actions">
                <button type="button" className="icon-button" aria-label={`Rename folder ${folder.name}`} title="Rename folder" onClick={() => startEdit({ kind: "folder", id: folder.id }, folder.name)}><Pencil /></button>
                <button type="button" className="icon-button" aria-label={`Delete folder ${folder.name}`} title="Delete folder" onClick={() => { setEditor(null); setConfirmDelete(folder.id) }}><Trash2 /></button>
                <button type="button" className="drawer-button" onClick={() => { close(); props.onAddTo(folder.id) }}><Link2 /> Add link here</button>
              </div>}
            </div>
            {visibleItems.length === 0 && <div className="playlist-empty">
              {folder ? <Folder /> : <Inbox />}
              <p>{folder ? "No videos in this folder" : "No unfiled videos"}</p>
              <span>{folder ? "Use a video's options menu to move it here." : "Links you add to Arc appear here."}</span>
            </div>}
            <ul className="library-list">{visibleItems.map(item => {
              const Icon = sourceIcons[item.kind]
              const active = item.id === activeId
              return <li className={`library-row${active ? " active" : ""}`} key={item.id}>
                <button className="library-row-main" type="button" aria-current={active || undefined} onClick={() => { props.onSelect(item.id); close() }}>
                  <span className="library-row-icon">{active && playing ? <Pause /> : <Icon />}</span>
                  <span className="item-copy"><strong>{item.title}</strong><span>{sourceLabels[item.kind]}</span></span>
                </button>
                <Menu.Root modal={false}>
                  <Menu.Trigger className="icon-button" aria-label={`Options for ${item.title}`}><Ellipsis /></Menu.Trigger>
                  <Menu.Portal container={dialog.current}>
                    <Menu.Content className="menu library-menu" align="end" sideOffset={6}>
                      <Menu.Item className="menu-item" onSelect={() => startEdit({ kind: "video", id: item.id }, item.title)}><Pencil /> Rename video</Menu.Item>
                      <Menu.Sub>
                        <Menu.SubTrigger className="menu-item"><FolderInput /> Move to folder <ChevronRight className="menu-chevron" /></Menu.SubTrigger>
                        <Menu.SubContent className="menu library-menu" sideOffset={6}>
                          <Menu.Item className="menu-item" disabled={!item.folderId} onSelect={() => props.onMove(item.id)}><Inbox /> Unfiled videos</Menu.Item>
                          {folders.map(entry => <Menu.Item className="menu-item" key={entry.id} disabled={entry.id === item.folderId} onSelect={() => props.onMove(item.id, entry.id)}><Folder /> {folderPath(folders, entry.id).map(folder => folder.name).join(" / ")}</Menu.Item>)}
                        </Menu.SubContent>
                      </Menu.Sub>
                      <Menu.Separator className="menu-divider" />
                      <Menu.Item className="menu-item remove-menu-item" onSelect={() => props.onRemove(item.id)}><Trash2 /> Remove video</Menu.Item>
                    </Menu.Content>
                  </Menu.Portal>
                </Menu.Root>
              </li>
            })}</ul>
          </section>
        </div>

        <footer className="drawer-foot">
          <input ref={backupInput} type="file" accept="application/json,.json" hidden onChange={async event => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ""
            if (!file) return
            try { setBackupMessage(await props.onImport(file)) }
            catch (error) { setBackupMessage(error instanceof Error ? error.message : "Could not import the backup.") }
          }} />
          {backupMessage && <p role="status">{backupMessage}</p>}
          <button className="drawer-button restore-course" type="button" onClick={() => setBackupMessage(props.onRestore())}><RotateCcw /> Restore course videos</button>
          <div className="backup-actions">
            <button className="drawer-button" type="button" onClick={props.onExport}><Download /> Export backup</button>
            <button className="drawer-button" type="button" onClick={() => backupInput.current?.click()}><Upload /> Import backup</button>
          </div>
        </footer>
      </div>
    </dialog>
  )
}
