import * as Menu from "@radix-ui/react-dropdown-menu"
import { ArrowLeft, ChevronRight, CirclePlay, Download, Ellipsis, Film, Folder, FolderInput, FolderPlus, Inbox, Link2, ListVideo, Pause, Pencil, Radio, Trash2, Upload, X } from "lucide-react"
import { useEffect, useRef, useState, type FormEvent } from "react"
import type { VideoAnalysis } from "./analysis-client"

export type SourceKind = "native" | "hls" | "youtube"
export type PlaylistItem = {
  id: string
  url: string
  title: string
  kind: SourceKind
  addedAt: number
  originalHlsUrl?: string
  folderId?: string
  analysis?: VideoAnalysis
}
export type PlaylistFolder = { id: string; name: string }

type Props = {
  open: boolean
  items: PlaylistItem[]
  folders: PlaylistFolder[]
  activeId: string | null
  playing: boolean
  onClose: () => void
  onSelect: (id: string) => void
  onAddTo: (id: string) => void
  onCreateFolder: (name: string) => string
  onRenameFolder: (id: string, name: string) => void
  onRenameVideo: (id: string, title: string) => void
  onMove: (id: string, folderId?: string) => void
  onRemove: (id: string) => void
  onClear: () => void
  onExport: () => void
  onImport: (file: File) => Promise<string>
}

type Editor = { kind: "new" } | { kind: "folder" | "video"; id: string }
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
  const [confirmClear, setConfirmClear] = useState(false)
  const folder = folders.find(item => item.id === folderId)
  const visibleItems = items.filter(item => folder ? item.folderId === folder.id : !folders.some(entry => entry.id === item.folderId))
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
    setDraft(value)
    setEditor(next)
  }

  function close() {
    setEditor(null)
    setConfirmClear(false)
    onClose()
  }

  function save(event: FormEvent) {
    event.preventDefault()
    const name = draft.trim()
    if (!editor || !name) return
    if (editor.kind === "new") setFolderId(props.onCreateFolder(name))
    else if (editor.kind === "folder") props.onRenameFolder(editor.id, name)
    else props.onRenameVideo(editor.id, name)
    setEditor(null)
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
          {folder ? <button className="drawer-button" type="button" onClick={() => setFolderId(undefined)}><ArrowLeft /> Library</button> : <span>Library</span>}
          <button className="drawer-button new-folder" type="button" onClick={() => startEdit({ kind: "new" })}><FolderPlus /> New folder</button>
        </div>

        {editor && <form className="playlist-editor" onSubmit={save}>
          <label htmlFor="playlist-name">{nameLabel}</label>
          <input id="playlist-name" ref={editorInput} value={draft} onChange={event => setDraft(event.target.value)} maxLength={120} required />
          <div>
            <button className="drawer-button" type="button" onClick={() => setEditor(null)}>Cancel</button>
            <button className="primary-button" type="submit" disabled={!draft.trim()}>{editor.kind === "new" ? "Create folder" : "Save name"}</button>
          </div>
        </form>}

        <div className="playlist-list">
          {!folder && folders.length > 0 && <section aria-labelledby="folder-heading">
            <h3 className="list-heading" id="folder-heading">Folders</h3>
            <ul className="library-list">{folders.map(entry => {
              const count = items.filter(item => item.folderId === entry.id).length
              return <li className="library-row" key={entry.id}>
                <button className="library-row-main" type="button" onClick={() => setFolderId(entry.id)}>
                  <span className="library-row-icon folder-icon"><Folder /></span>
                  <span className="item-copy"><strong>{entry.name}</strong><span>{count} {count === 1 ? "video" : "videos"}</span></span>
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
                <button type="button" className="drawer-button" onClick={() => { close(); props.onAddTo(folder.id) }}><Link2 /> Add link here</button>
              </div>}
            </div>
            {visibleItems.length === 0 && <div className="playlist-empty">
              {folder ? <Folder /> : <Inbox />}
              <p>{folder ? "This folder is empty" : "No unfiled videos"}</p>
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
                          {folders.map(entry => <Menu.Item className="menu-item" key={entry.id} disabled={entry.id === item.folderId} onSelect={() => props.onMove(item.id, entry.id)}><Folder /> {entry.name}</Menu.Item>)}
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
          {confirmClear ? <><p>Remove all videos from the playlist?</p><div><button className="drawer-button" type="button" onClick={() => setConfirmClear(false)}>Cancel</button><button className="drawer-button remove-menu-item" type="button" onClick={() => { props.onClear(); setConfirmClear(false) }}>Remove all videos</button></div></> : <div className="backup-actions">
            <button className="drawer-button" type="button" onClick={props.onExport}><Download /> Export backup</button>
            <button className="drawer-button" type="button" onClick={() => backupInput.current?.click()}><Upload /> Import backup</button>
            {items.length > 0 && <button className="icon-button" type="button" title="Clear videos" aria-label="Clear videos" onClick={() => setConfirmClear(true)}><Trash2 /></button>}
          </div>}
        </footer>
      </div>
    </dialog>
  )
}
