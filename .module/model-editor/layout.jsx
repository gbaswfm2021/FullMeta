/** Stable editor layout. Each dynamic surface mounts through its own React component. */
import React from '../shared/react/react-runtime.js';
import {EditMenu,ComputeMenu,HelpMenu,HelpDialog} from '../menus/standard-menus.js';
export function EditorLayout(){return <>

  <header className="topbar app-topbar">
    <div className="brand"><img className="brand-icon" src="/components/module/shared/brand-icon.svg" alt="" aria-hidden="true"/><div><div className="brand-name">FullMeta</div><div className="brand-sub">Simulation workspace</div></div></div>
    <details className="app-file-menu" id="file-menu">
      <summary>File</summary>
      <div className="app-file-menu-list" aria-label="File commands">
        <button className="button" id="new-model" type="button"><span>New…</span><span className="menu-shortcut">Ctrl+N</span></button>
        <button className="button" id="open-project" type="button"><span>Open…</span><span className="menu-shortcut">Ctrl+O</span></button>
        <hr/>
        <button className="button" id="save" type="button" disabled><span>Save</span><span className="menu-shortcut">Ctrl+S</span></button>
        <button className="button" id="save-as" type="button" disabled><span>Save As…</span><span className="menu-shortcut">Ctrl+Shift+S</span></button>
        <hr/>
        <button className="button" id="exit-editor" type="button">Exit</button>
      </div>
    </details>
    <EditMenu/>
    <details className="app-file-menu" id="view-menu"><summary>View</summary><div className="app-file-menu-list" role="menu" aria-label="Workspace layout"><button type="button" className="button" id="view-layout-stacked" role="menuitemradio" aria-checked="true" data-workspace-layout="stacked" title="Tree on the left; Graphics above Settings">Stacked</button><button type="button" className="button" id="view-layout-columns" role="menuitemradio" aria-checked="false" data-workspace-layout="columns" title="Tree | Settings | Graphics from left to right">Columns</button></div></details>
    <ComputeMenu/><HelpMenu/>
    <span id="model-edit-state" className="unsaved-edit-indicator app-unsaved-state" hidden role="status" aria-live="polite">Unsaved edits</span>
  </header>
  <main className="wrap">
    <section id="schema-authoring-workflow" className="schema-authoring-document-workflow" aria-label="Document status" aria-live="polite" hidden>
      <span id="schema-authoring-save-state">Saved</span>
      <span id="schema-authoring-validation-state">Validate not run</span>
      <output id="project-context" className="app-project-context" aria-label="Canonical file ID">Loading…</output>
    </section>

    <p className="server-compatibility-banner" id="server-compatibility" hidden role="alert"></p>
    <div className="workspace">
      <aside className="panel tree" aria-label="Model tree"><div className="tree-heading-row"><div className="tree-root-heading"><button className="tree-section-toggle" id="tree-root-toggle" type="button" aria-expanded="true" aria-label="Collapse task tree" title="Collapse task tree"><span className="tree-root-handle-collapsed" data-tree-toggle-handle="collapsed" hidden>▸</span><span className="tree-root-handle-expanded" data-tree-toggle-handle="expanded">▾</span></button><img id="tree-root-icon" className="tree-section-icon" alt="" aria-hidden="true"/><h2><button id="tree-home" className="tree-home-button tree-root-title" type="button" title="Show model overview">Task</button></h2></div><button className="button" id="validate" type="button" disabled>Validate</button></div><div id="tree-children"><div id="tree-content"></div><p className="tree-help">Use the tree handles to expand sections. Right-click an item for available actions.</p></div></aside>
      <div id="tree-splitter" className="panel-splitter tree-splitter" role="separator" aria-orientation="vertical" aria-label="Resize model tree and Graphics Console/Settings panes" aria-valuemin={210} aria-valuemax={420} aria-valuenow={260} tabIndex={0}></div>
      <div className="right-workspace" id="right-workspace">
      <section className="panel graphics-panel" aria-label="Graphics Console"><div className="graphics-head"><strong id="graphics-widget-title">Graphics Console</strong><span id="preview-summary" className="crumb"></span><div className="graphics-controls" id="geometry-controls"></div></div><div className="graphics-content" id="geometry-view"><canvas id="preview-canvas" className="graphics-canvas" aria-label="Model graphics"></canvas><aside className="schema-tduv-overview" id="schema-tduv-overview" aria-label="Schema structure counters" hidden><div className="schema-tduv-heading">Schema structure counters</div><div className="schema-tduv-counts" id="schema-tduv-counts"></div><p>T = tree descriptor nodes; D paths = distinct logical fields, D declarations = each path plus its declaring branch; U facts = distinct UI behavior leaves, U physical keys = x-fullmeta-ui* keys stored in the schema; V = top-level validation rules.</p><p className="schema-tduv-caveat" id="schema-tduv-target-note"></p><button className="button" id="schema-branch-audit-open" type="button">Open current schema audit</button></aside></div><div className="graphics-context" id="graphics-selection-context" hidden></div><div className="graphics-note" id="geometry-note"></div><div className="results-content" id="results-view" hidden><div className="results-toolbar" id="results-toolbar"></div><div className="result-data-table" id="result-data-table" hidden></div><canvas id="result-chart" className="result-chart" aria-label="Model result plot"></canvas><div className="result-legend" id="result-legend"></div><div className="result-message" id="result-message"></div></div><div className="graphics-note" id="results-note" hidden></div></section>
      <div id="right-splitter" className="panel-splitter horizontal-splitter right-splitter" role="separator" aria-orientation="horizontal" aria-label="Resize Graphics Console and Settings panels" aria-valuemin={260} aria-valuemax={700} aria-valuenow={480} tabIndex={0}></div>
      <section className="panel editor">
        <div className="editor-head"><h2 id="selection-title">Settings</h2></div>
        <div className="editor-note" id="editor-note">Select an item in the tree to edit its type-specific settings.</div>
        <div className="settings-table-wrap" id="settings-view"><table className="settings-table" id="settings-table" data-column-resize-key="settings-item" aria-label="Selected item type settings"><thead><tr><th>Setting</th><th>Value</th></tr></thead><tbody><tr><td colSpan={2} className="settings-empty">Select a model tree item to edit its settings.</td></tr></tbody></table></div>
        <textarea className="editor-area hidden" id="full-json" spellCheck={false} aria-hidden="true" tabIndex={-1}></textarea>
        <div className="action-row"><button className="button" id="selection-parent" type="button" hidden>Up</button><span className="crumb" id="selection-path">No item selected</span><button className="button" id="apply-settings">Apply item</button><span id="application-selection-actions" className="selection-actions"></span></div>
        <div className="resolved" id="resolved-values"></div>
      </section>
      </div>
    </div>
    <section className="panel operation-panel" id="operation-panel" aria-label="Operation progress" hidden><div className="operation-progress" id="operation-progress" data-state="idle" data-indeterminate="false" role="status" aria-live="polite"><span className="operation-progress-dot" aria-hidden="true"></span><strong className="operation-progress-title" id="operation-progress-title">Operation</strong><span className="operation-progress-message" id="operation-progress-message"></span><div className="operation-progress-track" aria-hidden="true"><div className="operation-progress-fill" id="operation-progress-fill"></div></div><span className="operation-progress-count" id="operation-progress-count"></span><span className="operation-progress-detail" id="operation-progress-detail"></span><span className="operation-progress-time" id="operation-progress-time"></span><button className="button operation-stop-button" id="stop-operation" type="button" hidden>Stop</button></div></section>
  </main>
  <footer className="app-statusbar" aria-label="Method status"><p className="status" id="status" role="status" aria-live="polite">Choose a FullMeta model to open.</p></footer>
  <dialog id="unsaved-changes-dialog" className="unsaved-changes-dialog" aria-labelledby="unsaved-changes-title" aria-describedby="unsaved-changes-message">
    <div className="unsaved-changes-content">
      <h2 id="unsaved-changes-title">Unsaved changes</h2>
      <p id="unsaved-changes-message"></p>
      <div className="unsaved-changes-actions">
        <button className="button primary" id="unsaved-save" type="button">Save</button>
        <button className="button danger" id="unsaved-discard" type="button">Discard</button>
        <button className="button" id="unsaved-cancel" type="button">Cancel</button>
      </div>
    </div>
  </dialog>
  <dialog id="new-model-dialog" className="unsaved-changes-dialog" aria-labelledby="new-model-title" aria-describedby="new-model-description">
    <form id="new-model-form" className="save-as-content">
      <h2 id="new-model-title">New document</h2>
      <p id="new-model-description"></p>
      <label htmlFor="new-model-id" id="new-model-id-row"><span id="new-model-id-label">Document ID</span><input id="new-model-id" type="text" maxLength={64} pattern="[A-Za-z][A-Za-z0-9_]{0,63}" autoComplete="off" required/></label>
      <label htmlFor="new-model-choice" id="new-model-choice-row"><span id="new-model-choice-label"></span><select id="new-model-choice"></select></label>
      <label htmlFor="new-model-folder">Folder inside FullMeta<input id="new-model-folder" type="text" autoComplete="off" required/><button type="button" className="button" id="new-model-folder-browse">Browse workspace folders…</button></label>
      <label htmlFor="new-model-file">Document filename<input id="new-model-file" type="text" pattern="[A-Za-z0-9][A-Za-z0-9._\-]*[.](json|module|method|task)" autoComplete="off" required/></label>
      <p id="new-model-status" className="status error" role="status" hidden></p>
      <div className="save-as-actions"><button className="button" id="new-model-cancel" type="button">Cancel</button><button className="button primary" id="new-model-confirm" type="submit">Create document</button></div>
    </form>
  </dialog>
  <dialog id="workspace-file-dialog" className="workspace-file-dialog" aria-labelledby="workspace-file-picker-title"><div id="workspace-file-dialog-host"/></dialog>
  <HelpDialog/>
  <dialog id="model-match-dialog" className="unsaved-changes-dialog" aria-labelledby="model-match-title">
    <div className="save-as-content">
      <h2 id="model-match-title">Choose the JSON file</h2>
      <p>These files have the selected name and contents. Choose its location in FullMeta.</p>
      <div id="model-match-list" className="save-as-actions" style={{flexDirection:"column",alignItems:"stretch"}}></div>
      <div className="save-as-actions"><button className="button" id="model-match-cancel" type="button">Cancel</button></div>
    </div>
  </dialog>
  <dialog id="save-as-dialog" className="unsaved-changes-dialog" aria-labelledby="save-as-title" aria-describedby="save-as-description">
    <form id="save-as-form" className="save-as-content">
      <h2 id="save-as-title">Save a model JSON copy</h2>
      <p id="save-as-description">Save the open model under another filename in the same folder. The original and its generated files stay in place.</p>
      <label htmlFor="save-as-name">Document filename<input id="save-as-name" type="text" maxLength={124} pattern="[A-Za-z0-9][A-Za-z0-9._\-]*[.](json|module|method|task)" autoComplete="off" required/></label>
      <div className="save-as-folder">Folder: <span id="save-as-folder-preview">.</span></div>
      <p id="save-as-status" className="status error" role="status" hidden></p>
      <div className="save-as-actions"><button className="button" id="save-as-cancel" type="button">Cancel</button><button className="button primary" id="save-as-confirm" type="submit">Save As</button></div>
    </form>
  </dialog>
  <dialog id="schema-open-dialog" className="schema-open-dialog" aria-labelledby="schema-open-title" aria-describedby="schema-open-description">
    <div className="schema-open-content">
      <header className="schema-open-head"><div className="schema-open-head-copy"><h2 id="schema-open-title">Edit schema property</h2><p id="schema-open-description">Edit this property, then apply it to the open schema document.</p></div><button className="button" id="schema-open-follow-reference" type="button" hidden>Open referenced definition</button><button className="button" id="schema-open-guided" type="button" hidden>Guided add…</button><button className="button" id="schema-open-close" type="button" aria-label="Cancel editing">×</button></header>
      <div className="schema-open-table-host" id="schema-open-table-host"></div>
      <div className="schema-open-actions"><button className="button" id="schema-open-back" type="button" hidden>Back</button><button className="button" id="schema-open-cancel" type="button">Cancel</button><button className="button primary" id="schema-open-apply" type="button">Apply and close</button></div>
    </div>
  </dialog>
  <dialog id="schema-validation-dialog" className="schema-validation-dialog" aria-labelledby="schema-validation-title" aria-describedby="schema-validation-note">
    <div className="schema-validation-dialog-content">
      <header className="schema-validation-dialog-head">
        <div><h2 id="schema-validation-title">Validation checks</h2><p id="schema-validation-note" hidden></p></div>
        <button className="button" id="schema-validation-dialog-close" type="button" aria-label="Close validation checks">×</button>
      </header>
      <div id="schema-validation-dialog-body" className="schema-validation-dialog-body"></div>
      <div className="schema-validation-dialog-actions"><button className="button" id="schema-validation-dialog-done" type="button">Close</button></div>
    </div>
  </dialog>
  <dialog id="schema-authoring-dialog" className="schema-authoring-dialog" aria-labelledby="schema-authoring-title" aria-describedby="schema-authoring-description">
    <div className="schema-authoring-content">
      <header className="schema-validation-dialog-head">
        <div><h2 id="schema-authoring-title">Add schema structure</h2><p id="schema-authoring-description">Choose one design input. The editor will show the resulting task tree and generated schema code before applying it.</p></div>
        <button className="button" id="schema-authoring-close" type="button" aria-label="Close schema authoring">×</button>
      </header>
      <form id="schema-authoring-form" className="schema-authoring-form">
        <div className="schema-authoring-target-row"><label>Target property path<input id="schema-authoring-target-path" type="text" placeholder="Current tree item, model, model.geometry, scenario"/></label><button className="button" id="schema-authoring-use-target" type="button">Use target</button></div>
        <label>Operation<select id="schema-authoring-operation" required></select></label>
        <div id="schema-authoring-inputs" className="schema-authoring-inputs"></div>
        <p id="schema-authoring-status" className="schema-validation-dialog-status" hidden></p>
        <section id="schema-authoring-preview" className="schema-authoring-preview" hidden>
          <h3>Task tree preview</h3><pre id="schema-authoring-tree"></pre>
          <h3>Generated schema code</h3><pre id="schema-authoring-code" aria-label="Generated schema code"></pre>
        </section>
        <footer className="schema-validation-dialog-actions">
          <button className="button" id="schema-authoring-cancel" type="button">Cancel</button>
          <button className="button" id="schema-authoring-preview-button" type="submit">Preview</button>
          <button className="button" id="schema-authoring-apply" type="button" disabled>Apply</button>
        </footer>
      </form>
    </div>
  </dialog>


</>;}
