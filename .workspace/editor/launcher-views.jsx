import {useContextMenu} from '@fullmeta/module/menus/context-menu.js';
/** Workspace views: React owns presentation, launcher commands own service effects. */
import React, { mountReactComponent, useLayoutEffect, useRef } from '@fullmeta/module/ui.js';

/** @param {any} props */
function ApplicationCardView({entry,onCreate,onExamples,onDelete,onControls}){
  const card=useRef(null),edit=useRef(null),remove=useRef(null),create=useRef(null);
  const {menu,open,close,popup}=useContextMenu();
  useLayoutEffect(()=>{onControls?.(entry.id,{card:card.current,edit:edit.current,delete:remove.current,create:create.current});return()=>onControls?.(entry.id,null);});
  return <article ref={card} className="profile-card" data-application-id={entry.id} tabIndex={0} onKeyDown={event=>{if(event.key==='ContextMenu'||(event.shiftKey&&event.key==='F10'))open(event);}} onContextMenu={event=>open(event)}><div className="application-card-heading"><h2><a target="_blank" rel="noopener" href={entry.editHref}>{entry.title}</a></h2><span className="workspace-document-application">{entry.applicationId||entry.id}</span></div><p className={entry.error?'launcher-status error':undefined}>{entry.error||entry.description}</p>
    {entry.tags?.length?<div className="profile-meta">{entry.tags.map((tag,index)=><span key={index} className="tag">{tag}</span>)}</div>:null}
    <div className="card-actions">{entry.create?.kind==='link'?<a ref={create} className="button primary" data-create-project="" href={entry.create.href} title={entry.create.title}>Create Task</a>:entry.create?.kind==='button'?<button ref={create} className="primary" type="button" data-create-project="" onClick={event=>onCreate?.(entry.id,event.currentTarget)}>Create Task</button>:null}
      {entry.exampleCount?<button type="button" onClick={()=>onExamples?.(entry.id)}>Examples ({entry.exampleCount})</button>:null}
      <div ref={popup} hidden={!menu} className="tree-context-menu application-actions-menu" role="menu" aria-label={'Actions for '+entry.title} onClick={close}>
        <a ref={edit} role="menuitem" className="context-menu-item" target="_blank" rel="noopener" href={entry.editHref}>Open definition</a>{entry.create&&<button ref={remove} role="menuitem" className="context-menu-item" type="button" onClick={event=>onDelete?.(entry.id,card.current,event.currentTarget)}>Delete definition…</button>}</div>
    </div></article>;
}
export const ApplicationCard=React.memo(ApplicationCardView);
/** @param {any} props */
export function LauncherApplications({entries=[],onCreate,onExamples,onDelete,onControls}){const scopes=[...new Set(entries.map(entry=>entry.scopeLabel))];return <>{scopes.map(scope=><section className="application-scope" key={scope}><h3>{scope}</h3><div className="application-scope-grid">{entries.filter(entry=>(entry.scopeLabel)===scope).map(entry=><ApplicationCard key={entry.id} entry={entry} onCreate={onCreate} onExamples={onExamples} onDelete={onDelete} onControls={onControls}/>)}</div></section>)}</>;}

/** @param {any} props */
export function ProjectCard({entry,onOpen,onDelete,onControls}){const card=useRef(null),open=useRef(null),remove=useRef(null);
  useLayoutEffect(()=>{onControls?.(entry.id,{card:card.current,open:open.current,delete:remove.current});return()=>onControls?.(entry.id,null);});
  return <article ref={card} className="project-card" data-project-id={entry.id}><h3>{entry.title}</h3><div className="profile-meta">{entry.applications.map(application=><span key={application.id} className="tag">{application.label}</span>)}</div><p className="project-path"><code>{entry.path}</code></p><div className="card-actions"><a ref={open} className="button primary" href={entry.href} onClick={event=>onOpen?.(entry.id,event.currentTarget,event)}>Open task</a><button ref={remove} role="menuitem" className="context-menu-item" type="button" onClick={event=>onDelete?.(entry.id,card.current,event.currentTarget)}>Delete task</button></div></article>;
}
/** @param {any} props */
export function LauncherProjects({entries=[],emptyMessage='No tasks yet.',onOpen,onDelete,onControls}){return entries.length?<>{entries.map(entry=><ProjectCard key={entry.id} entry={entry} onOpen={onOpen} onDelete={onDelete} onControls={onControls}/>)}</>:<p className="empty">{emptyMessage}</p>;}
/** @param {any} props */
export function ProjectModelChoices({entries=[]}){return <>{entries.map(entry=><li key={entry.file}><a className="project-model-choice" href={entry.href}><span className="project-model-filename">{entry.file}</span><span className="tag">{entry.applicationLabel}</span></a></li>)}</>;}
/** @param {any} props */
export function LauncherSelectOptions({choices=[]}){return <>{choices.map(choice=><option key={choice.value} value={choice.value}>{choice.label}</option>)}</>;}
export const mountLauncherApplications=(container,props)=>mountReactComponent(container,LauncherApplications,props);
export const mountLauncherProjects=(container,props)=>mountReactComponent(container,LauncherProjects,props);
export const mountProjectModelChoices=(container,props)=>mountReactComponent(container,ProjectModelChoices,props);
export const mountLauncherSelectOptions=(container,props)=>mountReactComponent(container,LauncherSelectOptions,props);
