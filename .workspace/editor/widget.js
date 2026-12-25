// Generated from widget.jsx by scripts/build-frontend.mjs.
import { useContextMenu } from "@fullmeta/module/menus/context-menu.js";
import { SchemaTree } from "@fullmeta/module/tree/widget.js";
import React, { mountReactComponent, mountSurface, svgIconSource } from "@fullmeta/module/ui.js";
import { LauncherContent, LauncherProjectsSection, LauncherDialogs } from "./launcher-layout.js";
import { createWorkspaceEditorController } from "./runtime.js";
import { EditMenu, ComputeMenu, HelpMenu, HelpDialog } from "@fullmeta/module/menus.js";
import { DocumentationMarkdown } from "@fullmeta/module/documentation/widget.js";
import { validateJsonSchema } from "@fullmeta/core/model-rust/js/api.js";
function ExplorerIcon({ icons, role }) {
  const value = icons?.[role] || (role === "folderOpen" ? icons?.folder : role === "schema" ? icons?.json || icons?.file : role === "json" ? icons?.file : null), source = svgIconSource(value);
  return source ? /* @__PURE__ */ React.createElement("img", { className: "workspace-explorer-icon", src: source, width: 16, height: 16, alt: "", "aria-hidden": "true", "data-icon-role": role }) : /* @__PURE__ */ React.createElement("span", { className: "workspace-explorer-icon-fallback", "aria-hidden": "true" }, role === "folder" || role === "folderOpen" ? "\u{1F4C1}" : "\u25A4");
}
const fileIconRole = (name) => /^(?:schema\.json)$|\.schema\.json$/i.test(name) ? "schema" : /\.json$/i.test(name) ? "json" : "file";
function WorkspaceTree({ root, explorer, icons, onCommand, onContext }) {
  const project = (entry, kind) => ({ ...entry, id: entry.path, kind });
  const projection = { className: "workspace-explorer-tree", label: "FullMeta workspace files", nodes: [project({ path: root, name: root === "." ? "FullMeta" : root.split("/").at(-1) }, "group")] };
  const renderNode = (entry, children) => {
    const { path, name } = entry;
    const expanded = Boolean(explorer.expanded[path]), folder = explorer.folders[path];
    const selected = explorer.selected?.path === path;
    const issue = (command) => {
      void Promise.resolve(onCommand?.(command)).catch(() => {
      });
    };
    if (entry.kind === "file") return /* @__PURE__ */ React.createElement("li", { key: entry.path, role: "treeitem", "aria-selected": explorer.selected?.path === entry.path }, /* @__PURE__ */ React.createElement("button", { type: "button", "data-tree-select": "", "data-dot": name.startsWith(".") || void 0, "data-module": entry.schemaReference === "module" || void 0, "data-schema": entry.isSchema || void 0, className: "workspace-explorer-name workspace-explorer-file" + (explorer.selected?.path === entry.path ? " active" : ""), title: entry.path, onContextMenu: (event) => onContext(event, entry.path, "file"), onKeyDown: (event) => {
      if (event.key === "ContextMenu" || event.key === "F10" && event.shiftKey) onContext(event, entry.path, "file");
    }, onClick: () => issue({ type: "workspace.file.select", args: { path: entry.path } }), onDoubleClick: () => issue({ type: /\.(?:module|method|task)$/i.test(entry.path.toLowerCase()) ? "workspace.file.open" : "workspace.file.select", args: { path: entry.path } }) }, /* @__PURE__ */ React.createElement(ExplorerIcon, { icons, role: fileIconRole(entry.name) }), " ", entry.name));
    return /* @__PURE__ */ React.createElement("li", { className: "workspace-explorer-directory", role: "treeitem", "aria-expanded": expanded, "aria-selected": selected }, /* @__PURE__ */ React.createElement("div", { className: "workspace-explorer-row", onContextMenu: (event) => onContext(event, path, "directory") }, /* @__PURE__ */ React.createElement("button", { type: "button", "data-tree-toggle": "", className: "workspace-explorer-toggle", "aria-label": `${expanded ? "Collapse" : "Expand"} ${name}`, onClick: () => issue({ type: "workspace.tree.toggle", args: { path, expanded: !expanded } }) }, expanded ? "\u25BE" : "\u25B8"), /* @__PURE__ */ React.createElement("button", { type: "button", "data-tree-select": "", "data-dot": name.startsWith(".") || void 0, className: "workspace-explorer-name" + (selected ? " active" : ""), title: path, onKeyDown: (event) => {
      if (event.key === "ContextMenu" || event.key === "F10" && event.shiftKey) onContext(event, path, "directory");
    }, onClick: () => issue({ type: "workspace.file.select", args: { path } }) }, /* @__PURE__ */ React.createElement(ExplorerIcon, { icons, role: expanded ? "folderOpen" : "folder" }), " ", name)), expanded ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("ul", { role: "group" }, children([...(folder?.directories || []).map((x) => project(x, "group")), ...(folder?.files || []).map((x) => project(x, "file"))])), folder?.loading ? /* @__PURE__ */ React.createElement("p", { className: "workspace-explorer-message", role: "status" }, "Loading\u2026") : null, folder?.error ? /* @__PURE__ */ React.createElement("p", { className: "workspace-explorer-message error", role: "alert" }, folder.error) : null, folder?.nextOffset !== null && folder?.nextOffset !== void 0 ? /* @__PURE__ */ React.createElement("button", { type: "button", className: "button workspace-explorer-more", disabled: folder.loading, onClick: () => issue({ type: "workspace.files.more", args: { path } }) }, "More files\u2026") : null) : null);
  };
  return /* @__PURE__ */ React.createElement(SchemaTree, { projection, renderNode });
}
function WorkspaceExplorer({ explorer, icons, onCommand }) {
  const [operation, setOperation] = React.useState(null);
  const { menu, open, close, popup } = useContextMenu();
  const root = explorer.root || ".", [pending, setPending] = React.useState(null), [busy, setBusy] = React.useState(false), [error, setError] = React.useState(""), dialog = React.useRef(null);
  React.useEffect(() => {
    if (pending && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [pending]);
  const context = (event, path, kind) => {
    const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ".";
    const list = explorer.folders[parent];
    const entry = (kind === "directory" ? list?.directories : list?.files)?.find((e) => e.path === path);
    open(event, { ...entry, path, kind });
  };
  const transfer = async (action) => {
    const path = menu.path;
    close();
    if (action !== "copy") {
      setOperation({ ...menu, action });
      return;
    }
    const target = window.prompt("Copy folder. Enter a new path relative to FullMeta. Only the folder contents are included.", path);
    if (!target || target === path) return;
    try {
      await onCommand({ type: "workspace.folder.transfer", args: { path, target, action } });
    } catch (e) {
      window.alert(e.message);
    }
  };
  const choose = () => {
    setError("");
    setPending(menu);
    close();
  };
  const confirm = async () => {
    if (busy || !pending) return;
    setBusy(true);
    setError("");
    try {
      await onCommand({ type: "workspace.file.delete", args: { path: pending.path, kind: pending.kind, paired: pending.paired } });
      dialog.current?.close();
      setPending(null);
    } catch (failure) {
      setError(failure.message || "Could not delete this item.");
    } finally {
      setBusy(false);
    }
  };
  return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "workspace-pane-heading" }, /* @__PURE__ */ React.createElement("h2", null, "Explorer"), /* @__PURE__ */ React.createElement("button", { type: "button", className: "button", onClick: () => void Promise.resolve(onCommand?.({ type: "workspace.files.refresh", args: { path: root } })).catch(() => {
  }) }, "Refresh")), /* @__PURE__ */ React.createElement(WorkspaceTree, { root, explorer, icons, onCommand, onContext: context }), menu ? /* @__PURE__ */ React.createElement("div", { className: "tree-context-menu workspace-tree-menu", role: "menu", "aria-label": `Actions for ${menu.path}`, ref: popup }, menu && menu.kind === "directory" ? /* @__PURE__ */ React.createElement("button", { type: "button", className: "context-menu-item", role: "menuitem", autoFocus: true, onClick: () => {
    close();
    onCommand?.({ type: "workspace.properties.open", args: { path: menu.path } });
  } }, "Properties") : null, menu.canMove ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("button", { type: "button", role: "menuitem", className: "context-menu-item", autoFocus: menu.kind === "file", onClick: () => transfer("rename") }, "Rename\u2026"), /* @__PURE__ */ React.createElement("button", { type: "button", role: "menuitem", className: "context-menu-item", onClick: () => transfer("move") }, "Move\u2026"), menu && menu.kind === "directory" ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("button", { type: "button", className: "context-menu-item", role: "menuitem", onClick: () => transfer("copy") }, "Copy folder\u2026")) : null) : null, menu.canDelete ? /* @__PURE__ */ React.createElement("button", { type: "button", className: "context-menu-item", role: "menuitem", onClick: choose }, "Delete\u2026") : null, !menu.canDelete && !menu.canMove ? /* @__PURE__ */ React.createElement("button", { type: "button", role: "menuitem", disabled: true, className: "context-menu-item" }, "Protected item") : null) : null, operation ? /* @__PURE__ */ React.createElement(TransferDialog, { item: operation, root, onCommand, close: () => setOperation(null) }) : null, /* @__PURE__ */ React.createElement("dialog", { ref: dialog, className: "project-delete-dialog", "aria-labelledby": "workspace-file-delete-title", "aria-describedby": "workspace-file-delete-description", onCancel: (event) => {
    if (busy) event.preventDefault();
    else setPending(null);
  } }, /* @__PURE__ */ React.createElement("div", { className: "project-delete-content" }, /* @__PURE__ */ React.createElement("h2", { id: "workspace-file-delete-title" }, "Delete ", pending?.kind === "directory" ? "folder" : "file", "?"), /* @__PURE__ */ React.createElement("p", { id: "workspace-file-delete-description" }, "Permanently delete ", /* @__PURE__ */ React.createElement("code", null, pending?.path), pending?.paired ? /* @__PURE__ */ React.createElement(React.Fragment, null, " and ", /* @__PURE__ */ React.createElement("code", null, pending.paired)) : null, pending?.paired || pending?.kind === "directory" ? " including all contents and subfolders" : "", "? This cannot be undone."), error ? /* @__PURE__ */ React.createElement("p", { className: "error", role: "alert" }, error) : null, /* @__PURE__ */ React.createElement("div", { className: "project-delete-actions" }, /* @__PURE__ */ React.createElement("button", { type: "button", className: "button", autoFocus: true, disabled: busy, onClick: () => {
    dialog.current?.close();
    setPending(null);
  } }, "Cancel"), /* @__PURE__ */ React.createElement("button", { type: "button", className: "button danger", disabled: busy, onClick: confirm }, busy ? "Deleting\u2026" : pending?.kind === "directory" ? "Delete folder" : "Delete file")))));
}
function WorkspaceFileDetails({ explorer, onCommand }) {
  const selected = explorer.selected, preview = explorer.preview;
  if (!selected) return /* @__PURE__ */ React.createElement("div", { className: "workspace-file-details" }, /* @__PURE__ */ React.createElement("h2", null, "Settings"), /* @__PURE__ */ React.createElement("p", null, "Select a file or folder to inspect its details."), /* @__PURE__ */ React.createElement("p", null, "The workspace configuration is read only here."));
  return /* @__PURE__ */ React.createElement("div", { className: "workspace-file-details" }, /* @__PURE__ */ React.createElement("h2", null, selected.name), /* @__PURE__ */ React.createElement("dl", null, /* @__PURE__ */ React.createElement("dt", null, "Path"), /* @__PURE__ */ React.createElement("dd", null, /* @__PURE__ */ React.createElement("code", null, selected.path)), /* @__PURE__ */ React.createElement("dt", null, "Type"), /* @__PURE__ */ React.createElement("dd", null, selected.kind === "directory" ? "Folder" : "File"), selected.bytes !== void 0 ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("dt", null, "Size"), /* @__PURE__ */ React.createElement("dd", null, selected.bytes.toLocaleString(), " bytes")) : null, preview?.path === selected.path && preview.contentHash ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("dt", null, "SHA-256"), /* @__PURE__ */ React.createElement("dd", null, /* @__PURE__ */ React.createElement("code", null, preview.contentHash))) : null), selected.openAvailable ? /* @__PURE__ */ React.createElement("button", { type: "button", className: "button primary", onClick: () => void Promise.resolve(onCommand?.({ type: "workspace.file.open", args: { path: selected.path } })).catch(() => {
  }) }, "Open JSON document") : selected.openReason === "No interpreting schema" ? /* @__PURE__ */ React.createElement("p", { className: "workspace-document-unavailable" }, "No interpreting schema") : null, preview?.path === selected.path ? /* @__PURE__ */ React.createElement(React.Fragment, null, preview.loading ? /* @__PURE__ */ React.createElement("p", { role: "status" }, "Reading text\u2026") : preview.error ? /* @__PURE__ */ React.createElement("p", { className: "error", role: "alert" }, preview.error) : typeof preview.text === "string" ? /* @__PURE__ */ React.createElement("details", { className: "workspace-file-preview" }, /* @__PURE__ */ React.createElement("summary", null, "Text preview"), /* @__PURE__ */ React.createElement("pre", null, preview.text)) : null) : null);
}
function WorkspaceDocuments({ documents, onCommand }) {
  const files = documents.groups.flatMap((group) => group.files);
  return /* @__PURE__ */ React.createElement("div", { className: "workspace-documents" }, /* @__PURE__ */ React.createElement("h2", null, "Folder contents"), /* @__PURE__ */ React.createElement("p", { className: "workspace-documents-root" }, /* @__PURE__ */ React.createElement("code", null, documents.root || ".", "/")), /* @__PURE__ */ React.createElement("div", { className: "workspace-document-entries" }, files.map((file) => {
    const ref = file.summary?.schemaReference, names = Array.isArray(ref) ? ref : [ref];
    const open = (interpreter) => void Promise.resolve(onCommand?.({ type: "workspace.file.open", args: { path: file.path, ...interpreter ? { interpreter } : {} } })).catch(() => {
    });
    return /* @__PURE__ */ React.createElement("div", { key: file.path, className: "workspace-document-row" }, /* @__PURE__ */ React.createElement("button", { type: "button", title: file.path, className: "workspace-document-filename", "data-dot": file.name.startsWith(".") || void 0, "data-module": file.schemaReference === "module" || file.summary?.schemaReference === "module" || void 0, "data-schema": file.isSchema || void 0, onClick: () => open() }, file.name), names.map((name) => /* @__PURE__ */ React.createElement("button", { key: name, type: "button", className: "workspace-document-application", title: "Open with " + name, "aria-label": "Open " + file.name + " with " + name, onClick: () => open(name) }, name)));
  })), /* @__PURE__ */ React.createElement("p", { role: "status" }, documents.loading ? "Discovering current-folder documents\u2026" : documents.summaries?.loading ? "Checking interpreting schemas\u2026" : documents.complete ? `${documents.totalFiles} interpretable document(s).` : `${documents.totalFiles} interpretable document(s) found. More entries remain in this folder.`), documents.error ? /* @__PURE__ */ React.createElement("p", { className: "error", role: "alert" }, documents.error) : null, documents.summaries?.loading ? /* @__PURE__ */ React.createElement("p", { className: "workspace-document-summary-status", role: "status" }, "Loading document details\u2026") : null, !documents.loading && !documents.summaries?.loading && documents.complete && !documents.groups.length ? /* @__PURE__ */ React.createElement("p", null, "No FullMeta documents in this folder. Select a subfolder in Explorer to see its documents.") : null, !documents.complete ? /* @__PURE__ */ React.createElement("button", { type: "button", className: "button", disabled: documents.loading, onClick: () => void Promise.resolve(onCommand?.({ type: "workspace.discover.more", args: {} })).catch(() => {
  }) }, "Discover more") : null);
}
function WorkspaceMarkdownPreview({ explorer, workspaceUrl, enabled = true }) {
  const selected = explorer.selected, preview = explorer.preview;
  if (!enabled || selected?.kind !== "file" || !selected.path.toLowerCase().endsWith(".md")) return null;
  const current = preview?.path === selected.path ? preview : null;
  return /* @__PURE__ */ React.createElement("section", { className: "workspace-markdown-preview", "aria-label": "Markdown preview" }, /* @__PURE__ */ React.createElement("header", null, /* @__PURE__ */ React.createElement("h2", null, selected.name), /* @__PURE__ */ React.createElement("p", null, /* @__PURE__ */ React.createElement("code", null, selected.path))), !current || current.loading ? /* @__PURE__ */ React.createElement("p", { role: "status" }, "Reading Markdown\u2026") : current.error ? /* @__PURE__ */ React.createElement("p", { className: "error", role: "alert" }, current.error) : /* @__PURE__ */ React.createElement(React.Fragment, null, current.truncated ? /* @__PURE__ */ React.createElement("p", { className: "workspace-markdown-truncated", role: "status" }, "Showing the first 65,536 characters.") : null, /* @__PURE__ */ React.createElement(DocumentationMarkdown, { text: current.text || "", path: selected.path, workspaceRoot: workspaceUrl })));
}
function TransferDialog({ item, onCommand, close, root }) {
  const { path, kind, action } = item, rename = action === "rename";
  const title = (rename ? "Rename" : "Move") + (kind === "file" ? " file" : " folder");
  const name = path.split("/").at(-1), parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ".";
  const [value, setValue] = React.useState(rename ? name : parent);
  const [choices, setChoices] = React.useState([]), [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState(""), dialog = React.useRef(null);
  const field = React.useRef(null);
  React.useEffect(() => {
    dialog.current.showModal();
    field.current.focus();
    if (rename) field.current.setSelectionRange(0, kind === "file" && name.lastIndexOf(".") > 0 ? name.lastIndexOf(".") : name.length);
  }, []);
  React.useEffect(() => {
    if (rename) return;
    let live = true;
    setChoices([]);
    const timer = setTimeout(async () => {
      try {
        const dirs = await onCommand({ type: "workspace.transfer.destinations", args: { path: value } });
        if (live) setChoices(dirs.filter((d) => d.path !== path));
      } catch (e) {
        if (live) setError(e.message);
      }
    }, 180);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [value]);
  function choose(text) {
    setError("");
    setValue(text);
  }
  async function submit(event) {
    event.preventDefault();
    if (rename && (!value.trim() || /[\\/]/.test(value))) {
      setError("Enter a name without folder separators.");
      return;
    }
    const folder = rename ? parent : value.replace(/\/+$/, "");
    const target = (folder === "." ? "" : folder + "/") + (rename ? item.paired && kind === "directory" && !value.startsWith(".") ? "." + value : value : name);
    if (target === path) {
      setError(rename ? "Choose a different name." : "Choose a different folder.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await onCommand({ type: "workspace.folder.transfer", args: { path, target, action } });
      close();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return /* @__PURE__ */ React.createElement("dialog", { ref: dialog, className: "project-delete-dialog", "aria-label": title, onCancel: (e) => busy ? e.preventDefault() : close() }, /* @__PURE__ */ React.createElement("form", { className: "project-delete-content", onSubmit: submit, style: { display: "grid", gap: 12 } }, /* @__PURE__ */ React.createElement("h2", null, title), /* @__PURE__ */ React.createElement("code", { style: { overflowWrap: "anywhere" } }, path), item.paired ? /* @__PURE__ */ React.createElement("small", null, "The matching ", kind === "directory" ? "document" : "folder", " ", item.paired, " will be ", rename ? "renamed" : "moved", " too.") : null, /* @__PURE__ */ React.createElement("label", null, rename ? "New name" : "Destination folder", /* @__PURE__ */ React.createElement("input", { ref: field, style: { width: "100%" }, value, disabled: busy, required: true, onChange: (e) => choose(e.target.value) })), !rename ? /* @__PURE__ */ React.createElement("div", { style: { maxHeight: "34vh", overflow: "auto", display: "grid", gap: 4 } }, value !== root ? /* @__PURE__ */ React.createElement("button", { type: "button", disabled: busy, className: "button", onClick: () => choose(value.includes("/") ? value.slice(0, value.lastIndexOf("/")) : ".") }, "\u2191 Parent folder") : null, choices.map((d) => /* @__PURE__ */ React.createElement("button", { type: "button", className: "button", style: { textAlign: "left" }, key: d.path, disabled: busy, onClick: () => choose(d.path) }, d.name))) : null, error ? /* @__PURE__ */ React.createElement("p", { role: "alert", className: "error" }, error) : null, busy ? /* @__PURE__ */ React.createElement("p", { role: "status" }, "Updating references and the Workspace index\u2026") : null, /* @__PURE__ */ React.createElement("div", { className: "project-delete-actions" }, /* @__PURE__ */ React.createElement("button", { type: "button", className: "button", disabled: busy, onClick: close }, "Cancel"), /* @__PURE__ */ React.createElement("button", { className: "button", type: "submit", disabled: busy }, rename ? "Rename" : "Move"))));
}
function FolderProperties({ path, onCommand, close }) {
  const dialog = React.useRef(null);
  const [data, setData] = React.useState(null), [busy, setBusy] = React.useState(false), [error, setError] = React.useState("");
  React.useEffect(() => {
    let active = true;
    dialog.current.showModal();
    onCommand({ type: "workspace.properties.read", args: { path } }).then((result) => {
      if (active) setData(result);
    }).catch((e) => {
      if (active) setError(e.message);
    });
    return () => {
      active = false;
    };
  }, [path]);
  const save = async (event) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget), title = String(fields.get("title") ?? "").trim();
    if (!title) {
      setError("Enter a folder title.");
      return;
    }
    const value = {
      ...data.value,
      title,
      description: fields.get("description"),
      tags: String(fields.get("tags") ?? "").split(",").map((tag) => tag.trim()).filter(Boolean)
    };
    setBusy(true);
    setError("");
    try {
      await onCommand({ type: "workspace.properties.save", args: { path, value, expectedHash: data.expectedHash } });
      close();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  return /* @__PURE__ */ React.createElement(
    "dialog",
    {
      ref: dialog,
      className: "project-delete-dialog",
      "aria-label": "Folder properties",
      onCancel: (event) => busy ? event.preventDefault() : close()
    },
    /* @__PURE__ */ React.createElement("form", { className: "project-delete-content", onSubmit: save, style: { display: "grid", gap: 12 } }, /* @__PURE__ */ React.createElement("h2", null, "Folder properties"), /* @__PURE__ */ React.createElement("code", null, path, "/.metadata.task"), data ? /* @__PURE__ */ React.createElement("fieldset", { disabled: busy, style: { display: "grid", gap: 12, border: 0, padding: 0 } }, /* @__PURE__ */ React.createElement("label", null, "Title", /* @__PURE__ */ React.createElement("input", { style: { width: "100%" }, name: "title", required: true, defaultValue: data.value.title })), /* @__PURE__ */ React.createElement("label", null, "Description", /* @__PURE__ */ React.createElement("textarea", { style: { width: "100%" }, name: "description", rows: 4, defaultValue: data.value.description || "" })), /* @__PURE__ */ React.createElement("label", null, "Tags (comma-separated)", /* @__PURE__ */ React.createElement("input", { style: { width: "100%" }, name: "tags", defaultValue: (data.value.tags || []).join(", ") }))) : !error ? /* @__PURE__ */ React.createElement("p", null, "Reading properties\u2026") : null, error ? /* @__PURE__ */ React.createElement("p", { role: "alert", className: "error" }, error) : null, /* @__PURE__ */ React.createElement("div", { className: "project-delete-actions" }, /* @__PURE__ */ React.createElement("button", { type: "button", className: "button", disabled: busy, onClick: close }, "Cancel"), /* @__PURE__ */ React.createElement("button", { type: "submit", className: "button", disabled: !data || busy }, busy ? "Saving\u2026" : "Save")))
  );
}
const emptyExplorer = () => ({ root: ".", selected: null, expanded: { ".": true }, folders: {}, preview: null });
function Widget({ view = {}, onCommand: dispatch }) {
  const [properties, setProperties] = React.useState(null);
  const onCommand = (command) => command.type === "workspace.properties.open" ? setProperties(command.args.path) : dispatch?.(command);
  const explorer = { root: ".", ...view.explorer || emptyExplorer() }, layout = view.layout || "stacked", documents = view.documents || { root: null, groups: [], totalFiles: 0, loading: false, complete: false, error: "" }, markdownSelected = view.markdownPreview === true && explorer.selected?.kind === "file" && explorer.selected.path.toLowerCase().endsWith(".md");
  return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("header", { className: "topbar app-topbar" }, /* @__PURE__ */ React.createElement("div", { className: "brand" }, /* @__PURE__ */ React.createElement("img", { className: "brand-icon", src: "/components/module/shared/brand-icon.svg", alt: "", "aria-hidden": "true" }), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "brand-name" }, "FullMeta"), /* @__PURE__ */ React.createElement("div", { className: "brand-sub" }, view.title || "Workspace"))), /* @__PURE__ */ React.createElement("details", { id: "file-menu", className: "app-file-menu" }, /* @__PURE__ */ React.createElement("summary", null, "File"), /* @__PURE__ */ React.createElement("div", { className: "app-file-menu-list", "aria-label": "Workspace file commands" }, /* @__PURE__ */ React.createElement("button", { type: "button", className: "button", onClick: (event) => {
    event.currentTarget.closest("details").open = false;
    void Promise.resolve(onCommand?.({ type: "workspace.file.choose", args: {} })).catch(() => {
    });
  } }, "Open\u2026"), /* @__PURE__ */ React.createElement("button", { type: "button", className: "button", onClick: (event) => {
    event.currentTarget.closest("details").open = false;
    void Promise.resolve(onCommand?.({ type: "workspace.application.new", args: {} })).catch(() => {
    });
  } }, "New component\u2026"), /* @__PURE__ */ React.createElement("button", { type: "button", className: "button", disabled: !view.selectedProject, onClick: (event) => {
    event.currentTarget.closest("details").open = false;
    void Promise.resolve(onCommand?.({ type: "workspace.project.delete", args: {} })).catch(() => {
    });
  } }, "Delete task\u2026"), /* @__PURE__ */ React.createElement("hr", null), /* @__PURE__ */ React.createElement("button", { type: "button", className: "button", disabled: !explorer.selected?.openAvailable, onClick: (event) => {
    event.currentTarget.closest("details").open = false;
    void Promise.resolve(onCommand?.({ type: "workspace.file.open", args: {} })).catch(() => {
    });
  } }, "Open selected JSON"), /* @__PURE__ */ React.createElement("button", { type: "button", className: "button", disabled: Boolean(explorer.folders[explorer.root]?.loading), onClick: (event) => {
    event.currentTarget.closest("details").open = false;
    void Promise.resolve(onCommand?.({ type: "workspace.files.refresh", args: { path: explorer.root } })).catch(() => {
    });
  } }, "Refresh workspace"))), /* @__PURE__ */ React.createElement(EditMenu, null), /* @__PURE__ */ React.createElement("details", { id: "view-menu", className: "app-file-menu" }, /* @__PURE__ */ React.createElement("summary", null, "View"), /* @__PURE__ */ React.createElement("div", { className: "app-file-menu-list", role: "menu", "aria-label": "Workspace layout" }, [["stacked", "Stacked", "Tree on the left; Graphics above Settings"], ["columns", "Columns", "Tree | Settings | Graphics from left to right"]].map(([id, label, description]) => /* @__PURE__ */ React.createElement("button", { key: id, title: description, type: "button", className: "button", role: "menuitemradio", "aria-checked": layout === id, "data-workspace-layout": id, onClick: () => void Promise.resolve(onCommand?.({ type: "workspace.layout.set", args: { layout: id } })).catch(() => {
  }) }, label)), /* @__PURE__ */ React.createElement("hr", null), /* @__PURE__ */ React.createElement(
    "button",
    {
      type: "button",
      className: "button",
      role: "menuitemcheckbox",
      "aria-checked": !!view.showHidden,
      onClick: (event) => {
        event.currentTarget.closest("details").open = false;
        void onCommand({ type: "workspace.hidden.toggle" });
      }
    },
    view.showHidden ? "\u2713 " : "",
    "Show hidden files"
  ))), /* @__PURE__ */ React.createElement(ComputeMenu, null), /* @__PURE__ */ React.createElement(HelpMenu, null)), /* @__PURE__ */ React.createElement("div", { className: "workspace-document-path" }, /* @__PURE__ */ React.createElement("output", { "aria-label": "Canonical workspace document" }, view.showHidden ? view.documentPath : view.documentPath?.replace(/\/\.metadata\.task$/, "")), explorer.selected ? /* @__PURE__ */ React.createElement("span", null, "Selected: ", /* @__PURE__ */ React.createElement("code", null, explorer.selected.path)) : null), /* @__PURE__ */ React.createElement("main", { className: "wrap workspace-editor-main" }, /* @__PURE__ */ React.createElement("div", { className: "workspace" }, /* @__PURE__ */ React.createElement("aside", { id: "workspace-explorer", className: "panel tree" }, /* @__PURE__ */ React.createElement(WorkspaceExplorer, { explorer, icons: view.explorerIcons, onCommand })), /* @__PURE__ */ React.createElement("div", { id: "tree-splitter", className: "panel-splitter tree-splitter", role: "separator", "aria-orientation": "vertical", "aria-label": "Resize Explorer", "aria-valuemin": 210, "aria-valuemax": 520, "aria-valuenow": 260, tabIndex: 0 }), /* @__PURE__ */ React.createElement("div", { id: "right-workspace", className: "right-workspace" }, /* @__PURE__ */ React.createElement("section", { id: "workspace-graphics", className: "panel graphics-panel", "aria-label": "Graphics Console" }, /* @__PURE__ */ React.createElement("div", { className: "workspace-pane-heading workspace-graphics-heading" }, /* @__PURE__ */ React.createElement("h2", null, markdownSelected ? "Graphics Console" : "Components"), /* @__PURE__ */ React.createElement("button", { id: "new-application", type: "button", hidden: markdownSelected }, "New")), /* @__PURE__ */ React.createElement("div", { id: "workspace-launcher-surface", hidden: markdownSelected }, /* @__PURE__ */ React.createElement(LauncherContent, { projects: false, applicationsHeading: false })), /* @__PURE__ */ React.createElement("div", { className: "workspace-markdown-surface", hidden: !markdownSelected }, /* @__PURE__ */ React.createElement(WorkspaceMarkdownPreview, { explorer, workspaceUrl: view.workspaceUrl, enabled: view.markdownPreview === true }))), /* @__PURE__ */ React.createElement("div", { id: "right-splitter", className: "panel-splitter right-splitter " + (layout === "columns" ? "vertical-splitter" : "horizontal-splitter"), role: "separator", "aria-orientation": layout === "columns" ? "vertical" : "horizontal", "aria-label": "Resize Graphics Console and Settings", tabIndex: 0 }), /* @__PURE__ */ React.createElement("section", { id: "workspace-settings", className: "panel editor" }, /* @__PURE__ */ React.createElement("div", { hidden: explorer.selected?.kind !== "directory" }, /* @__PURE__ */ React.createElement(WorkspaceDocuments, { documents, icons: view.explorerIcons, onCommand })), /* @__PURE__ */ React.createElement("div", { hidden: explorer.selected?.kind === "directory" }, /* @__PURE__ */ React.createElement(WorkspaceFileDetails, { explorer, onCommand })))))), /* @__PURE__ */ React.createElement("div", { className: "launcher", hidden: true, "aria-hidden": "true" }, /* @__PURE__ */ React.createElement(LauncherProjectsSection, null)), properties ? /* @__PURE__ */ React.createElement(FolderProperties, { path: properties, onCommand: dispatch, close: () => setProperties(null) }) : null, /* @__PURE__ */ React.createElement(LauncherDialogs, null), /* @__PURE__ */ React.createElement(HelpDialog, null), /* @__PURE__ */ React.createElement("dialog", { id: "workspace-file-dialog", className: "workspace-file-dialog", "aria-labelledby": "workspace-file-picker-title" }, /* @__PURE__ */ React.createElement("div", { id: "workspace-file-dialog-host" })));
}
const WorkspaceEditor = Widget;
const mountWidget = (container, props) => mountReactComponent(container, Widget, props);
const styles = ["@fullmeta/module/fullmeta.css", "@fullmeta/module/model-editor/widget.css", "@fullmeta/module/model-editor/layout.css", "@fullmeta/module/shared/file-picker/file-picker.css", "@fullmeta/module/menus/standard-menus.css", "./widget.css", "@fullmeta/module/runtime/workspace-layout.css"];
async function mountEditor(container, context) {
  const document = container.ownerDocument;
  return mountSurface(container, import.meta.url, styles, "fullmeta-workspace-editor", async (onDispose) => {
    let controller, surface;
    const preventContextMenu = (event) => event.preventDefault();
    onDispose(() => {
      container.classList.remove("fullmeta-workspace");
      delete container.dataset.workspaceLayout;
    });
    onDispose(() => document.removeEventListener("contextmenu", preventContextMenu, true));
    onDispose(() => surface?.dispose());
    onDispose(() => controller?.dispose());
    const documentValue = context?.document;
    if (!context.schema || typeof context.schema !== "object") throw new Error("The workspace editor needs its interpreting schema.");
    const issues = validateJsonSchema(documentValue, context.schema);
    if (issues.length) throw new Error("Invalid workspace configuration: " + issues[0]);
    document.addEventListener("contextmenu", preventContextMenu, true);
    surface = mountWidget(container, { view: { title: documentValue.title || "Workspace" }, onCommand: (command) => controller?.dispatch(command.type, command.args) });
    controller = createWorkspaceEditorController(container, context, { update: (view) => surface.update({ view, onCommand: (command) => controller.dispatch(command.type, command.args) }) });
    await controller.ready;
    return controller;
  });
}
import { createWorkspaceEditorController as createWorkspaceEditorController2 } from "./runtime.js";
import { createWorkspaceWebMcpTools } from "./webmcp.js";
export {
  Widget,
  WorkspaceDocuments,
  WorkspaceEditor,
  WorkspaceExplorer,
  WorkspaceFileDetails,
  WorkspaceMarkdownPreview,
  createWorkspaceEditorController2 as createWorkspaceEditorController,
  createWorkspaceWebMcpTools,
  mountEditor,
  mountWidget
};

//# sourceMappingURL=widget.js.map
