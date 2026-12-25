/** Workspace presentation shared by the standalone compatibility shell and catalog editor. */
import React, { mountReactComponent } from '@fullmeta/module/ui.js';
/** @param {{projects?:boolean,applicationsHeading?:boolean}} props */
export function LauncherContent({projects=true,applicationsHeading=true}){return <>
  <main className="launcher">
    <h1>Workspace</h1>
    <p className="intro">Choose a method or continue a task.</p>
    {applicationsHeading?<div className="section-heading applications-heading"><h2 className="section-title">Components</h2><button id="new-application" className="refresh-projects" type="button">New</button></div>:null}
    <div id="profile-grid" className="profile-grid" aria-live="polite"></div>
    {projects?<LauncherProjectsSection/>:null}
    <p id="launcher-status" className="launcher-status" role="status" aria-live="polite">Loading profiles and tasks…</p>
  </main>
</>;}
export function LauncherProjectsSection(){return <><div className="section-heading"><h2 className="section-title">Tasks</h2><button id="refresh-projects" className="refresh-projects" type="button">Refresh list</button></div><div id="project-grid" className="project-grid" aria-live="polite"/></>;}
export function LauncherDialogs(){return <>
  <dialog id="application-create-dialog" className="project-create-dialog" aria-labelledby="application-create-title">
    <form id="application-create-form" className="project-create-content">
      <h2 id="application-create-title">New component</h2>
      <label htmlFor="application-create-kind">Component type</label>
      <select id="application-create-kind" name="kind" defaultValue="method">
        <option value="method">Method</option>
        <option value="module">Module</option>
      </select>
      <p>A Method defines Tasks. A Module provides reusable code or controls.</p>
      <label htmlFor="application-create-name">Component name</label>
      <input id="application-create-name" name="name" type="text" required maxLength={80} pattern="[A-Za-z][A-Za-z0-9 _\-]*" autoComplete="off" aria-describedby="application-create-help application-create-folder application-create-status"/>
      <p id="application-create-help">Start with a letter. Use letters, numbers, spaces, hyphens, or underscores.</p>
      <p>Folder: <span id="application-create-folder">.&lt;name&gt;/</span></p>
      <p>Document: <span id="application-create-schema">&lt;name&gt;.method</span></p>
      <p id="application-create-status" className="project-create-status" role="status" aria-live="polite" hidden></p>
      <div className="project-create-actions">
        <button id="application-create-cancel" type="button">Cancel</button>
        <button id="application-create-confirm" className="primary" type="submit">Create</button>
      </div>
    </form>
  </dialog>
  <dialog id="project-create-dialog" className="project-create-dialog" aria-labelledby="project-create-title">
    <form id="project-create-form" className="project-create-content">
      <h2 id="project-create-title">Create task</h2>
      <p id="project-create-description"></p>
      <label id="project-create-profile-label" htmlFor="project-create-profile">Model profile</label>
      <select id="project-create-profile" name="profile" required aria-describedby="project-create-profile-description"></select>
      <p id="project-create-profile-description" aria-live="polite"></p>
      <label htmlFor="project-create-id">Task folder</label>
      <input id="project-create-id" name="projectId" type="text" required maxLength={64} pattern="[A-Za-z][A-Za-z0-9_]{0,63}" autoComplete="off" spellCheck="false" aria-describedby="project-create-help project-create-folder project-create-status"/>
      <p id="project-create-help">Use a letter first, followed by letters, numbers, or underscores. Choose a name that is not already in use.</p>
      <p>Folder: <span id="project-create-folder">data/</span></p>
      <p id="project-create-status" className="project-create-status" role="status" aria-live="polite" hidden></p>
      <div className="project-create-actions">
        <button id="project-create-cancel" type="button">Cancel</button>
        <button id="project-create-confirm" className="primary" type="submit">Create task</button>
      </div>
    </form>
  </dialog>
  <dialog id="example-create-dialog" className="project-create-dialog" aria-labelledby="example-create-title">
    <form id="example-create-form" className="project-create-content">
      <h2 id="example-create-title">Examples</h2>
      <p>Choose an example and a name for your task copy.</p>
      <label htmlFor="example-create-choice">Example</label><select id="example-create-choice" required></select>
      <label htmlFor="example-create-name">Task folder</label><input id="example-create-name" required maxLength={64} pattern="[A-Za-z0-9][A-Za-z0-9_\-]*" autoComplete="off"/>
      <p id="example-create-status" className="project-create-status" role="status" aria-live="polite" hidden></p>
      <div className="project-create-actions"><button id="example-create-cancel" type="button">Cancel</button><button id="example-create-confirm" className="primary" type="submit">Create and open</button></div>
    </form>
  </dialog>
  <dialog id="project-open-dialog" className="project-create-dialog project-open-dialog" aria-labelledby="project-open-title" aria-describedby="project-open-description">
    <div className="project-create-content">
      <h2 id="project-open-title">Open task</h2>
      <p id="project-open-description">Choose a model JSON file to open.</p>
      <ul id="project-model-list" className="project-model-list"></ul>
      <div className="project-create-actions"><button id="project-open-cancel" type="button">Cancel</button></div>
    </div>
  </dialog>
  <dialog id="project-delete-dialog" className="project-delete-dialog" aria-labelledby="project-delete-title" aria-describedby="project-delete-description">
    <div className="project-delete-content">
      <h2 id="project-delete-title">Delete task?</h2>
      <p id="project-delete-description"></p>
      <div className="project-delete-actions">
        <button id="project-delete-cancel" type="button" autoFocus>Cancel</button>
        <button id="project-delete-confirm" className="danger" type="button">Delete task</button>
      </div>
    </div>
  </dialog>
  <dialog id="application-delete-dialog" className="project-delete-dialog" aria-labelledby="application-delete-title" aria-describedby="application-delete-description">
    <div className="project-delete-content">
      <h2 id="application-delete-title">Delete method?</h2>
      <p id="application-delete-description"></p>
      <div className="project-delete-actions">
        <button id="application-delete-cancel" type="button" autoFocus>Cancel</button>
        <button id="application-delete-confirm" className="danger" type="button">Delete method</button>
      </div>
    </div>
  </dialog>
</>;}
export function LauncherLayout(){return <>
  <header className="topbar">
    <div className="brand">
      <img className="brand-icon" src="/components/module/shared/brand-icon.svg" alt="" aria-hidden="true"/>
      <div><div className="brand-name">FullMeta</div><div className="brand-sub">Simulation workspace</div></div>
    </div>
  </header>
<LauncherContent/><LauncherDialogs/></>;}
export const mountLauncherLayout=container=>mountReactComponent(container,LauncherLayout,{});

