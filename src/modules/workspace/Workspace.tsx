/**
 * Private: the three-column shell.
 *
 * Layout and shortcuts live here; state, selection and auto-save live in the
 * controller. Save feedback is rendered beside the open note title.
 */
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { createPortal } from "react-dom";
import { NoteEditor, type ClipboardImageReader, type ImageUpload, type StoredImage } from "../editor";
import type { NoteSummary } from "../note-index";
import {
  createWorkspace,
  type NoteStore,
  type WorkspaceController,
  type WorkspaceView,
} from "./workspace";

/** The attachment intake the composition root supplies to the editor. */
export interface WorkspaceAttachments {
  readonly saveImage: (upload: ImageUpload) => Promise<StoredImage>;
  readonly imageSrc: (path: string) => string;
  /** Native clipboard fallback for Linux paste events with no DOM payload. */
  readonly readClipboardImage?: ClipboardImageReader;
}

export interface WorkspaceProps {
  readonly store: NoteStore;
  /**
   * Image intake and rendering. Omitted when the runtime has no attachment
   * storage; the editor then ignores pastes and drops of images.
   */
  readonly attachments?: WorkspaceAttachments;
  /**
   * Handed the controller so the composition root can flush pending edits
   * before the window closes. Called with `null` on unmount.
   */
  readonly onController?: (controller: WorkspaceController | null) => void;
  /** Open the app settings dialog. */
  readonly onOpenSettings?: () => void;
  /** Show a warning on the settings entry when the global shortcut failed. */
  readonly hotkeyError?: boolean;
}

function IconAllNotes() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 3h8l4 4v14a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z" />
      <path d="M10 10h6M10 14h6M10 18h4" />
    </svg>
  );
}

function IconTrash() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6.5 7l1 12a2 2 0 0 0 2 1.8h5a2 2 0 0 0 2-1.8l1-12" />
    </svg>
  );
}

function IconFolder() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
    </svg>
  );
}

function IconCompose() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14.5 5.5 18.5 9.5M4 20l1.2-4.2L15.7 5.3a2.1 2.1 0 0 1 3 0l0 0a2.1 2.1 0 0 1 0 3L8.2 18.8 4 20Z" />
    </svg>
  );
}

function IconArchive() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 8h16v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V8Z" />
      <path d="M3 4h18v4H3V4ZM10 12h4" />
    </svg>
  );
}

function IconSettings() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4v-.2a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.6-1H2.8v-4h.2a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1a1.7 1.7 0 0 0 1.9.3 1.7 1.7 0 0 0 1-1.6v-.2h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z" />
    </svg>
  );
}

interface MenuAction {
  readonly label: string;
  readonly onSelect: () => void;
  readonly danger?: boolean;
}

interface MenuPosition {
  readonly top: number;
  readonly right: number;
}

/**
 * The one contextual action menu used by folders and notes. It is opened by a
 * `···` trigger that only appears on hover, focus or selection, and closes on
 * an outside click, Escape, scrolling or a resize.
 *
 * The popup is portalled to `document.body` because its coordinates are
 * viewport-relative. Note rows use `content-visibility: auto`, which makes
 * each row a containing block and clips its descendants, so an inline popup
 * would be positioned relative to the row and painted outside it.
 */
function ActionMenu({
  label,
  actions,
}: {
  readonly label: string;
  readonly actions: ReadonlyArray<MenuAction>;
}) {
  const [position, setPosition] = useState<MenuPosition | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const open = position !== null;

  useEffect(() => {
    if (!open) return;
    const close = () => setPosition(null);
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (
        target !== null &&
        (menu.current?.contains(target) === true ||
          trigger.current?.contains(target) === true)
      ) {
        return;
      }
      close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      close();
      trigger.current?.focus();
    };

    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  const toggle = (event: ReactMouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (open) {
      setPosition(null);
      return;
    }
    const rect = trigger.current?.getBoundingClientRect();
    if (rect === undefined) return;
    setPosition({
      top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 172)),
      right: Math.max(8, window.innerWidth - rect.right),
    });
  };

  return (
    <div className="item-menu">
      <button
        ref={trigger}
        type="button"
        className="item-menu-trigger"
        aria-label={`Actions for ${label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
      >
        <span aria-hidden="true">···</span>
      </button>
      {position === null
        ? null
        : createPortal(
            <div
              ref={menu}
              className="item-menu-popup"
              role="menu"
              aria-label={`Actions for ${label}`}
              style={{ top: position.top, right: position.right }}
            >
              {actions.map((action) => (
                <button
                  key={action.label}
                  type="button"
                  role="menuitem"
                  className={action.danger === true ? "is-danger" : undefined}
                  onClick={(event) => {
                    event.stopPropagation();
                    setPosition(null);
                    action.onSelect();
                  }}
                >
                  {action.label}
                </button>
              ))}
            </div>,
            document.body,
          )}
    </div>
  );
}

interface FolderEditorState {
  readonly mode: "create" | "rename";
  /** The folder being renamed; `null` while creating a folder. */
  readonly folder: string | null;
  /** Parent used only when creating a subfolder. */
  readonly parent: string | null;
  readonly value: string;
  readonly error?: string;
}

interface FolderTreeNode {
  readonly path: string;
  readonly name: string;
  readonly children: ReadonlyArray<FolderTreeNode>;
}

interface MutableFolderNode {
  readonly path: string;
  readonly name: string;
  readonly children: Map<string, MutableFolderNode>;
}

const makeFolderTree = (
  folders: ReadonlyArray<string>,
): ReadonlyArray<FolderTreeNode> => {
  const roots = new Map<string, MutableFolderNode>();
  for (const folder of folders) {
    let siblings = roots;
    let path = "";
    for (const name of folder.split("/")) {
      path = path.length === 0 ? name : `${path}/${name}`;
      let node = siblings.get(path);
      if (node === undefined) {
        node = { path, name, children: new Map() };
        siblings.set(path, node);
      }
      siblings = node.children;
    }
  }
  const freeze = (
    nodes: Map<string, MutableFolderNode>,
  ): ReadonlyArray<FolderTreeNode> =>
    [...nodes.values()]
      .sort((left, right) => left.name.localeCompare(right.name))
      .map((node) => ({
        path: node.path,
        name: node.name,
        children: freeze(node.children),
      }));
  return freeze(roots);
};

function FolderEditorForm({
  editor,
  onChange,
  onSubmit,
  onCancel,
}: {
  readonly editor: FolderEditorState;
  readonly onChange: (value: string) => void;
  readonly onSubmit: () => void;
  readonly onCancel: () => void;
}) {
  return (
    <form
      className="folder-form"
      aria-label={editor.mode === "create" ? "Create folder" : "Rename folder"}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <input
        autoFocus
        value={editor.value}
        aria-label={editor.mode === "create" ? "New folder name" : "Folder name"}
        aria-invalid={editor.error ? true : undefined}
        aria-describedby={editor.error ? "folder-editor-error" : undefined}
        placeholder={editor.mode === "create" ? "New folder name" : "Folder name"}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onCancel();
          }
        }}
      />
      {editor.error ? (
        <p id="folder-editor-error" className="folder-form-error" role="alert">
          {editor.error}
        </p>
      ) : null}
      <div className="folder-form-actions">
        <button className="folder-form-cancel" type="button" onClick={onCancel}>
          Cancel
        </button>
        <button
          className="folder-form-submit"
          type="submit"
          disabled={editor.value.trim().length === 0}
        >
          {editor.mode === "create" ? "Create" : "Save"}
        </button>
      </div>
    </form>
  );
}

function FolderTreeRow({
  node,
  depth,
  selectedFolder,
  selectedView,
  folderEditor,
  onSelectFolder,
  onCreateSubfolder,
  onRenameFolder,
  onDeleteFolder,
  onFolderEditorChange,
  onFolderEditorSubmit,
  onFolderEditorCancel,
}: {
  readonly node: FolderTreeNode;
  readonly depth: number;
  readonly selectedFolder: string | null;
  readonly selectedView: WorkspaceView;
  readonly folderEditor: FolderEditorState | null;
  readonly onSelectFolder: (folder: string | null) => void;
  readonly onCreateSubfolder: (parent: string) => void;
  readonly onRenameFolder: (folder: string) => void;
  readonly onDeleteFolder: (folder: string) => void;
  readonly onFolderEditorChange: (value: string) => void;
  readonly onFolderEditorSubmit: () => void;
  readonly onFolderEditorCancel: () => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const active = node.path === selectedFolder && selectedView === "all";
  const creatingHere = folderEditor?.mode === "create" && folderEditor.parent === node.path;
  const renameHere = folderEditor?.mode === "rename" && folderEditor.folder === node.path;
  const isExpanded = expanded || creatingHere;
  return (
    <div
      className="folder-tree-node"
      role="treeitem"
      aria-expanded={node.children.length > 0 ? isExpanded : undefined}
      aria-selected={active}
    >
      <div
        className={`sidebar-item sidebar-item-row${active ? " is-active" : ""}`}
        style={{ paddingLeft: 4 + depth * 14 }}
        title={node.path}
      >
        {node.children.length > 0 ? (
          <button
            className="folder-disclosure"
            type="button"
            aria-label={`${expanded ? "Collapse" : "Expand"} ${node.name}`}
            onClick={() => setExpanded((value) => !value)}
          >
            <span aria-hidden="true">{expanded ? "▾" : "▸"}</span>
          </button>
        ) : <span className="folder-disclosure-spacer" />}
        {renameHere ? (
          <form
            className="folder-rename-inline"
            onSubmit={(event) => {
              event.preventDefault();
              onFolderEditorSubmit();
            }}
          >
            <input
              autoFocus
              value={folderEditor.value}
              aria-label={`Rename ${node.name}`}
              onChange={(event) => onFolderEditorChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  onFolderEditorCancel();
                }
              }}
            />
            <button type="submit" aria-label="Save folder name">Save</button>
          </form>
        ) : (
          <button className="sidebar-item-main" type="button" onClick={() => onSelectFolder(node.path)}>
            <IconFolder />
            <span>{node.name}</span>
          </button>
        )}
        {!renameHere ? (
          <ActionMenu
            label={node.name}
            actions={[
              { label: "New Subfolder", onSelect: () => onCreateSubfolder(node.path) },
              { label: "Rename", onSelect: () => onRenameFolder(node.path) },
              { label: "Delete", danger: true, onSelect: () => onDeleteFolder(node.path) },
            ]}
          />
        ) : null}
      </div>
      {creatingHere ? (
        <FolderEditorForm
          editor={folderEditor}
          onChange={onFolderEditorChange}
          onSubmit={onFolderEditorSubmit}
          onCancel={onFolderEditorCancel}
        />
      ) : null}
      {expanded && node.children.length > 0 ? (
        <div role="group">
          {node.children.map((child) => (
            <FolderTreeRow
              key={child.path}
              node={child}
              depth={depth + 1}
              selectedFolder={selectedFolder}
              selectedView={selectedView}
              folderEditor={folderEditor}
              onSelectFolder={onSelectFolder}
              onCreateSubfolder={onCreateSubfolder}
              onRenameFolder={onRenameFolder}
              onDeleteFolder={onDeleteFolder}
              onFolderEditorChange={onFolderEditorChange}
              onFolderEditorSubmit={onFolderEditorSubmit}
              onFolderEditorCancel={onFolderEditorCancel}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Sidebar({
  folders,
  selectedFolder,
  selectedView,
  folderEditor,
  hotkeyError,
  onSelectFolder,
  onSelectArchive,
  onSelectTrash,
  onCreateFolder,
  onCreateSubfolder,
  onRenameFolder,
  onDeleteFolder,
  onFolderEditorChange,
  onFolderEditorSubmit,
  onFolderEditorCancel,
  onOpenSettings,
}: {
  readonly folders: ReadonlyArray<string>;
  readonly selectedFolder: string | null;
  readonly selectedView: WorkspaceView;
  readonly folderEditor: FolderEditorState | null;
  readonly hotkeyError: boolean;
  readonly onSelectFolder: (folder: string | null) => void;
  readonly onSelectArchive: () => void;
  readonly onSelectTrash: () => void;
  readonly onCreateFolder: () => void;
  readonly onCreateSubfolder: (parent: string) => void;
  readonly onRenameFolder: (folder: string) => void;
  readonly onDeleteFolder: (folder: string) => void;
  readonly onFolderEditorChange: (value: string) => void;
  readonly onFolderEditorSubmit: () => void;
  readonly onFolderEditorCancel: () => void;
  readonly onOpenSettings: (() => void) | undefined;
}) {
  const showingAll = selectedView === "all" && selectedFolder === null;
  const showingArchive = selectedView === "archive";
  const showingTrash = selectedView === "trash";
  return (
    <nav className="sidebar" aria-label="Folders">
      <div className="wordmark">Notty</div>

      <div className="sidebar-section">
        <h2 className="sidebar-heading">Library</h2>
        <button
          className={`sidebar-item${showingAll ? " is-active" : ""}`}
          type="button"
          aria-current={showingAll ? "page" : undefined}
          onClick={() => onSelectFolder(null)}
        >
          <IconAllNotes />
          <span>All Notes</span>
        </button>
        <button
          className={`sidebar-item${showingArchive ? " is-active" : ""}`}
          type="button"
          aria-current={showingArchive ? "page" : undefined}
          onClick={onSelectArchive}
        >
          <IconArchive />
          <span>Archive</span>
        </button>
      </div>

      <div className="sidebar-section">
        <div className="sidebar-heading-row">
          <h2 className="sidebar-heading">Folders</h2>
          <button
            className="sidebar-action"
            type="button"
            aria-label="New folder"
            title={
              selectedFolder === null
                ? "New folder"
                : `New folder inside ${selectedFolder}`
            }
            onClick={onCreateFolder}
          >
            +
          </button>
        </div>

        {folderEditor?.mode === "create" && folderEditor.parent === null ? (
          <FolderEditorForm
            editor={folderEditor}
            onChange={onFolderEditorChange}
            onSubmit={onFolderEditorSubmit}
            onCancel={onFolderEditorCancel}
          />
        ) : null}

        {folders.length === 0 && folderEditor === null ? (
          <div className="folder-empty-state">
            <p>No folders yet</p>
            <button type="button" onClick={onCreateFolder}>Create a folder</button>
          </div>
        ) : (
          <div className="folder-tree" role="tree" aria-label="Folders">
            {makeFolderTree(folders).map((node) => (
              <FolderTreeRow
                key={node.path}
                node={node}
                depth={0}
                selectedFolder={selectedFolder}
                selectedView={selectedView}
                folderEditor={folderEditor}
                onSelectFolder={onSelectFolder}
                onCreateSubfolder={onCreateSubfolder}
                onRenameFolder={onRenameFolder}
                onDeleteFolder={onDeleteFolder}
                onFolderEditorChange={onFolderEditorChange}
                onFolderEditorSubmit={onFolderEditorSubmit}
                onFolderEditorCancel={onFolderEditorCancel}
              />
            ))}
          </div>
        )}
      </div>

      <div className="sidebar-footer">
        <button
          className={`sidebar-item${showingTrash ? " is-active" : ""}`}
          type="button"
          aria-current={showingTrash ? "page" : undefined}
          title="Trash"
          onClick={onSelectTrash}
        >
          <IconTrash />
          <span>Trash</span>
        </button>
        {onOpenSettings === undefined ? null : (
          <button
            className={`sidebar-item${hotkeyError ? " has-warning" : ""}`}
            type="button"
            title={
              hotkeyError
                ? "Global shortcut unavailable — open settings"
                : "Settings"
            }
            onClick={onOpenSettings}
          >
            <IconSettings />
            <span>Settings</span>
            {hotkeyError ? (
              <span
                className="sidebar-badge"
                aria-label="Global shortcut unavailable"
              >
                !
              </span>
            ) : null}
          </button>
        )}
        <p className="vault-note">Notes are plain Markdown files in your vault.</p>
      </div>
    </nav>
  );
}

const formatModified = (modified: string): string => {
  const date = new Date(modified);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
};

interface NoteListItemProps {
  readonly note: NoteSummary;
  readonly isActive: boolean;
  readonly isTrash: boolean;
  readonly showFolder: boolean;
  readonly onSelect: (id: string) => void;
  readonly onTogglePin: (id: string) => void;
  readonly onDuplicate: (id: string) => void;
  readonly onSetArchived: (id: string, archived: boolean) => void;
  readonly onMove: (id: string) => void;
  readonly onTrash: (id: string) => void;
  readonly onRestore: (id: string) => void;
  readonly onPurge: (id: string) => void;
}

/**
 * One note row. Memoised because a keystroke or another note's save may
 * rebuild the surrounding list; rows whose summary object did not change are
 * skipped. CSS `content-visibility` handles the off-screen ones.
 */
const NoteListItem = memo(function NoteListItem({
  note,
  isActive,
  isTrash,
  showFolder,
  onSelect,
  onTogglePin,
  onDuplicate,
  onSetArchived,
  onMove,
  onTrash,
  onRestore,
  onPurge,
}: NoteListItemProps) {
  return (
    <div
      role="listitem"
      className={`note-list-item${isActive ? " is-active" : ""}${isTrash ? " is-trash" : ""}`}
    >
      <button
        className="note-list-item-main"
        type="button"
        onClick={() => onSelect(note.id)}
      >
        <span className="note-list-item-title">{note.title || "New Note"}</span>
        <span className="note-list-item-meta">
          <time className="note-list-item-date" dateTime={note.modified}>
            {formatModified(note.modified)}
          </time>
          {showFolder && note.folder.length > 0 ? (
            <span className="note-folder-chip">{note.folder}</span>
          ) : null}
        </span>
      </button>
      {isTrash ? (
        <div className="trash-item-actions">
          <button
            className="trash-action"
            type="button"
            onClick={() => onRestore(note.id)}
          >
            Restore
          </button>
          <button
            className="trash-action is-danger"
            type="button"
            onClick={() => onPurge(note.id)}
          >
            Delete Permanently
          </button>
        </div>
      ) : (
        <ActionMenu
          label={note.title || "New Note"}
          actions={[
            {
              label: note.pinned ? "Unpin" : "Pin",
              onSelect: () => onTogglePin(note.id),
            },
            {
              label: "Duplicate",
              onSelect: () => onDuplicate(note.id),
            },
            {
              label: note.archived ? "Unarchive" : "Archive",
              onSelect: () => onSetArchived(note.id, !note.archived),
            },
            {
              label: "Move to Folder…",
              onSelect: () => onMove(note.id),
            },
            {
              label: "Move to Trash",
              danger: true,
              onSelect: () => onTrash(note.id),
            },
          ]}
        />
      )}
    </div>
  );
});

function NoteList({
  title,
  view,
  notes,
  selectedId,
  ready,
  searchQuery,
  searching,
  showFolder,
  onCreate,
  onSelect,
  onSearchChange,
  onTogglePin,
  onDuplicate,
  onSetArchived,
  onMove,
  onTrash,
  onRestore,
  onPurge,
  onEmptyTrash,
}: {
  readonly title: string;
  readonly view: WorkspaceView;
  readonly notes: ReadonlyArray<NoteSummary>;
  readonly selectedId: string | null;
  readonly ready: boolean;
  readonly searchQuery: string;
  readonly searching: boolean;
  readonly showFolder: boolean;
  readonly onCreate: () => void;
  readonly onSelect: (id: string) => void;
  readonly onSearchChange: (query: string) => void;
  readonly onTogglePin: (id: string) => void;
  readonly onDuplicate: (id: string) => void;
  readonly onSetArchived: (id: string, archived: boolean) => void;
  readonly onMove: (id: string) => void;
  readonly onTrash: (id: string) => void;
  readonly onRestore: (id: string) => void;
  readonly onPurge: (id: string) => void;
  readonly onEmptyTrash: () => void;
}) {
  const hasQuery = searchQuery.trim().length > 0;
  const isTrash = view === "trash";
  const pinnedNotes =
    !hasQuery && !isTrash ? notes.filter((note) => note.pinned) : [];
  const unpinnedNotes =
    !hasQuery && !isTrash ? notes.filter((note) => !note.pinned) : notes;
  const renderNote = (note: NoteSummary) => (
    <NoteListItem
      key={note.id}
      note={note}
      isActive={note.id === selectedId}
      isTrash={isTrash}
      showFolder={showFolder}
      onSelect={onSelect}
      onTogglePin={onTogglePin}
      onDuplicate={onDuplicate}
      onSetArchived={onSetArchived}
      onMove={onMove}
      onTrash={onTrash}
      onRestore={onRestore}
      onPurge={onPurge}
    />
  );
  return (
    <section className="note-list" aria-label="Note list">
      <header className="note-list-header">
        <h1>{title}</h1>
        {isTrash ? (
          notes.length === 0 ? null : (
            <button
              className="trash-empty-button"
              type="button"
              onClick={onEmptyTrash}
            >
              Empty Trash
            </button>
          )
        ) : (
          <button
            className="compose-button"
            type="button"
            aria-label="New note"
            title="New note (Ctrl+N)"
            onClick={onCreate}
          >
            <IconCompose />
          </button>
        )}
      </header>

      {isTrash ? (
        <p className="trash-banner">
          Notes in the Trash are kept for 30 days, then permanently deleted.
        </p>
      ) : null}

      {isTrash ? null : (
        <div className="note-list-search">
          <input
            type="search"
            value={searchQuery}
            aria-label="Search notes"
            placeholder="Search"
            onChange={(event) => onSearchChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                onSearchChange("");
              }
            }}
          />
        </div>
      )}

      {notes.length === 0 ? (
        <div className="note-list-empty">
          <h2>
            {isTrash
              ? "Trash is empty"
              : !ready
                ? "Opening your vault…"
                : hasQuery
                  ? searching
                    ? "Searching…"
                    : "No matches"
                  : "No notes yet"}
          </h2>
          {ready && !searching ? (
            <p>
              {isTrash
                ? "Notes you move to the Trash appear here for 30 days."
                : hasQuery
                  ? "Try a different word or spelling."
                  : "Press Ctrl+N or the compose button to start writing. Everything saves automatically."}
            </p>
          ) : null}
        </div>
      ) : (
        <div className="note-list-items">
          {pinnedNotes.length > 0 ? (
            <section className="note-list-group" aria-label="Pinned notes">
              <h2 className="note-list-section-title">Pinned</h2>
              <div role="list">{pinnedNotes.map(renderNote)}</div>
            </section>
          ) : null}
          {unpinnedNotes.length > 0 ? (
            <section className="note-list-group" aria-label="Notes">
              {pinnedNotes.length > 0 ? (
                <h2 className="note-list-section-title">Notes</h2>
              ) : null}
              <div role="list">{unpinnedNotes.map(renderNote)}</div>
            </section>
          ) : null}
        </div>
      )}
    </section>
  );
}

interface MoveNoteDialogProps {
  readonly folders: ReadonlyArray<string>;
  readonly currentFolder: string;
  readonly onMove: (folder: string) => void;
  readonly onCreateFolder: (name: string) => Promise<string | null>;
  readonly onClose: () => void;
}

/**
 * One focused destination picker. Escape and the scrim both cancel without
 * moving; choosing a folder moves immediately and closes.
 */
function MoveNoteDialog({
  folders,
  currentFolder,
  onMove,
  onCreateFolder,
  onClose,
}: MoveNoteDialogProps) {
  const [query, setQuery] = useState("");
  const [newFolder, setNewFolder] = useState("");
  const [creating, setCreating] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDivElement>(null);

  useEffect(() => {
    search.current?.focus();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab" || dialog.current === null) return;
      const focusable = Array.from(
        dialog.current.querySelectorAll<HTMLElement>(
          "button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex='-1'])",
        ),
      );
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (first === undefined || last === undefined) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const trimmedQuery = query.trim().toLowerCase();
  const visibleFolders = folders.filter((folder) =>
    folder.toLowerCase().includes(trimmedQuery),
  );

  const choose = (folder: string) => {
    onMove(folder);
    onClose();
  };

  const create = async () => {
    const name = newFolder.trim();
    if (name.length === 0 || creating) return;
    setCreating(true);
    const folder = await onCreateFolder(name);
    setCreating(false);
    if (folder !== null) choose(folder);
  };

  return (
    <div
      className="dialog-scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialog}
        className="move-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="move-dialog-title"
      >
        <header className="move-dialog-header">
          <h2 id="move-dialog-title">Move to Folder</h2>
          <button
            className="settings-close"
            type="button"
            aria-label="Close"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <input
          ref={search}
          className="move-dialog-search"
          type="search"
          value={query}
          placeholder="Search folders"
          aria-label="Search folders"
          onChange={(event) => setQuery(event.target.value)}
        />

        <div className="move-folder-list" role="listbox" aria-label="Folders">
          <button
            type="button"
            role="option"
            aria-selected={currentFolder === ""}
            className={`move-folder-option${currentFolder === "" ? " is-current" : ""}`}
            onClick={() => choose("")}
          >
            <IconFolder />
            <span>Vault root</span>
            {currentFolder === "" ? (
              <span className="move-folder-current">Current</span>
            ) : null}
          </button>
          {visibleFolders.map((folder) => (
            <button
              key={folder}
              type="button"
              role="option"
              aria-selected={folder === currentFolder}
              className={`move-folder-option${folder === currentFolder ? " is-current" : ""}`}
              onClick={() => choose(folder)}
            >
              <IconFolder />
              <span>{folder}</span>
              {folder === currentFolder ? (
                <span className="move-folder-current">Current</span>
              ) : null}
            </button>
          ))}
          {visibleFolders.length === 0 && query.trim().length > 0 ? (
            <p className="move-folder-empty">No folders match.</p>
          ) : null}
        </div>

        <form
          className="move-new-folder"
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
        >
          <input
            type="text"
            value={newFolder}
            aria-label="New folder name"
            placeholder="New folder name"
            onChange={(event) => setNewFolder(event.target.value)}
          />
          <button
            className="settings-button"
            type="submit"
            disabled={newFolder.trim().length === 0 || creating}
          >
            {creating ? "Creating…" : "Create"}
          </button>
        </form>
      </div>
    </div>
  );
}

export function Workspace({ store, attachments, onController, onOpenSettings, hotkeyError = false }: WorkspaceProps) {
  const controller = useMemo(() => createWorkspace(store), [store]);
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getState,
    controller.getState,
  );

  useEffect(() => () => controller.dispose(), [controller]);

  useEffect(() => {
    onController?.(controller);
    return () => onController?.(null);
  }, [controller, onController]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      const editingText =
        target instanceof Element &&
        target.closest("input, textarea, [contenteditable='true']") !== null;
      const hasModifier = event.ctrlKey || event.metaKey;

      if (
        hasModifier &&
        !event.altKey &&
        event.shiftKey &&
        event.key.toLowerCase() === "n" &&
        !editingText
      ) {
        event.preventDefault();
        createFolder();
        return;
      }

      if (
        hasModifier &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "n"
      ) {
        event.preventDefault();
        void controller.createNote();
        return;
      }

      if (editingText) return;


      const current = controller.getState();
      if (current.selectedView === "trash" || current.selectedId === null) {
        return;
      }
      if (
        event.key === "Delete" ||
        (event.ctrlKey && event.key === "Backspace")
      ) {
        event.preventDefault();
        void controller.trashNote(current.selectedId);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [controller]);

  const selected = state.selected;
  const searching = state.searchQuery.trim().length > 0;
  const visibleNotes = searching ? state.searchResults : state.notes;
  const listTitle = searching
    ? "Search"
    : state.selectedView === "trash"
      ? "Trash"
      : state.selectedView === "archive"
        ? "Archive"
        : (state.selectedFolder ?? "All Notes");
  const showFolderBadge =
    !searching &&
    state.selectedView === "all" &&
    state.selectedFolder === null;
  const selectedSummary =
    state.searchResults.find((note) => note.id === state.selectedId) ??
    state.notes.find((note) => note.id === state.selectedId);

  const [folderEditor, setFolderEditor] = useState<FolderEditorState | null>(
    null,
  );
  const [moveTargetId, setMoveTargetId] = useState<string | null>(null);
  const moveTarget =
    moveTargetId === null
      ? undefined
      : (state.notes.find((note) => note.id === moveTargetId) ??
        state.searchResults.find((note) => note.id === moveTargetId));

  const cancelFolderEditor = () => setFolderEditor(null);

  const createFolder = () => {
    const parent = state.selectedView === "all" ? state.selectedFolder : null;
    setFolderEditor({ mode: "create", folder: null, parent, value: "" });
  };

  const createSubfolder = (parent: string) => {
    setFolderEditor({ mode: "create", folder: null, parent, value: "" });
  };

  const renameFolder = (folder: string) => {
    const current = folder.split("/").pop() ?? folder;
    setFolderEditor({ mode: "rename", folder, parent: null, value: current });
  };

  const deleteFolder = (folder: string) => {
    const confirmed = window.confirm(
      `Delete "${folder}" and every note inside it?`,
    );
    if (confirmed) void controller.deleteFolder(folder);
  };

  const submitFolder = () => {
    if (folderEditor === null) return;
    const name = folderEditor.value.trim();
    if (name.length === 0) {
      setFolderEditor({ ...folderEditor, error: "Enter a folder name." });
      return;
    }
    if (folderEditor.mode === "create") {
      void controller
        .createFolder(name, folderEditor.parent)
        .then((created) => {
          if (created === null) {
            setFolderEditor({ ...folderEditor, error: "A folder with that name already exists, or the name is not allowed." });
            return;
          }
          setFolderEditor(null);
        });
    } else if (folderEditor.folder !== null) {
      void controller.renameFolder(folderEditor.folder, name).then(() => setFolderEditor(null));
    }
  };

  const moveNote = (folder: string) => {
    const id = moveTargetId;
    setMoveTargetId(null);
    if (id !== null) void controller.moveNote(id, folder);
  };

  const emptyTrash = () => {
    const confirmed = window.confirm(
      "Permanently delete every note in the Trash? This cannot be undone.",
    );
    if (confirmed) void controller.emptyTrash();
  };

  // Stable row callbacks keep `NoteListItem`'s memo compare shallow-usable.
  const selectNote = useCallback(
    (id: string) => {
      void controller.selectNote(id);
    },
    [controller],
  );
  const togglePin = useCallback(
    (id: string) => {
      void controller.togglePin(id);
    },
    [controller],
  );
  const duplicateNote = useCallback(
    (id: string) => {
      void controller.duplicateNote(id);
    },
    [controller],
  );
  const setArchived = useCallback(
    (id: string, archived: boolean) => {
      void controller.setArchived(id, archived);
    },
    [controller],
  );
  const trashNote = useCallback(
    (id: string) => {
      void controller.trashNote(id);
    },
    [controller],
  );
  const restoreNote = useCallback(
    (id: string) => {
      void controller.restoreNote(id);
    },
    [controller],
  );
  const purgeNote = useCallback(
    (id: string) => {
      void controller.purgeNote(id);
    },
    [controller],
  );

  return (
    <div className="shell">
      <Sidebar
        folders={state.folders}
        selectedFolder={state.selectedFolder}
        selectedView={state.selectedView}
        folderEditor={folderEditor}
        hotkeyError={hotkeyError}
        onSelectFolder={controller.selectFolder}
        onSelectArchive={controller.selectArchive}
        onSelectTrash={() => void controller.selectTrash()}
        onCreateFolder={createFolder}
        onCreateSubfolder={createSubfolder}
        onRenameFolder={renameFolder}
        onDeleteFolder={deleteFolder}
        onFolderEditorChange={(value) =>
          setFolderEditor((current) =>
            current === null ? null : { ...current, value },
          )
        }
        onFolderEditorSubmit={submitFolder}
        onFolderEditorCancel={cancelFolderEditor}
        onOpenSettings={onOpenSettings}
      />
      <NoteList
        title={listTitle}
        view={state.selectedView}
        notes={visibleNotes}
        selectedId={state.selectedId}
        ready={state.ready}
        searchQuery={state.searchQuery}
        searching={state.searching}
        showFolder={showFolderBadge}
        onCreate={() => void controller.createNote()}
        onSelect={selectNote}
        onSearchChange={controller.setSearchQuery}
        onTogglePin={togglePin}
        onDuplicate={duplicateNote}
        onSetArchived={setArchived}
        onMove={setMoveTargetId}
        onTrash={trashNote}
        onRestore={restoreNote}
        onPurge={purgeNote}
        onEmptyTrash={emptyTrash}
      />
      {selected === null ? (
        <main className="editor" aria-label="Editor">
          <div className="editor-empty">
            <h2>
              {state.selectedView === "trash" ? "Trash" : "Select a note"}
            </h2>
            <p>
              {state.selectedView === "trash"
                ? "Restore a note to put it back in its folder, or delete it permanently."
                : "Choose a note from the list, or press Ctrl+N to start a new one."}
            </p>
          </div>
        </main>
      ) : (
        <main className="editor" aria-label="Editor">
          <div className="editor-note">
            <div className="editor-header">
              <div className="editor-heading">
                <input
                  className={`note-title${selected.title === "New Note" && !selected.titleLocked ? " is-placeholder" : ""}`}
                  type="text"
                  value={selected.title}
                  aria-label="Note title"
                  onChange={(event) => controller.setTitle(event.target.value)}
                />
                <div className="note-heading-meta">
                  {selectedSummary === undefined ? null : (
                    <p className="note-timestamp">
                      {selectedSummary.created === selectedSummary.modified
                        ? `Edited ${formatModified(selectedSummary.modified)}`
                        : `Created ${formatModified(selectedSummary.created)} · Edited ${formatModified(selectedSummary.modified)}`}
                    </p>
                  )}
                  <p
                    className={`note-save-status is-${state.saveStatus}`}
                    role="status"
                    aria-live="polite"
                  >
                    {state.saveStatus === "saving"
                      ? "Saving…"
                      : state.saveStatus === "attention-needed"
                        ? "Not saved · edits remain here"
                        : "Saved"}
                  </p>
                </div>
              </div>
              <ActionMenu
                label={selected.title || "New Note"}
                actions={[
                  {
                    label: "Move to Folder…",
                    onSelect: () => setMoveTargetId(selected.id),
                  },
                  {
                    label: "Move to Trash",
                    danger: true,
                    onSelect: () => void controller.trashNote(selected.id),
                  },
                ]}
              />
            </div>
            <NoteEditor
              noteId={selected.id}
              body={selected.body}
              onChange={controller.setBody}
              onDirtyChange={controller.setEditing}
              saveImage={attachments?.saveImage}
              readClipboardImage={attachments?.readClipboardImage}
              resolveImageSrc={attachments?.imageSrc}
            />
          </div>
        </main>
      )}
      {moveTarget === undefined ? null : (
        <MoveNoteDialog
          folders={state.folders}
          currentFolder={moveTarget.folder}
          onMove={moveNote}
          onCreateFolder={(name) => controller.createFolder(name)}
          onClose={() => setMoveTargetId(null)}
        />
      )}
    </div>
  );
}
