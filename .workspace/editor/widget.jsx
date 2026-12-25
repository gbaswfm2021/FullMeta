import {useContextMenu} from '@fullmeta/module/menus/context-menu.js';
import {SchemaTree} from '@fullmeta/module/tree/widget.js';
/** Catalog editor for the FullMeta workspace. Filesystem effects belong to its controller. */
import React, { mountReactComponent, mountSurface, svgIconSource } from '@fullmeta/module/ui.js';
import {LauncherContent,LauncherProjectsSection,LauncherDialogs} from './launcher-layout.js';
import {createWorkspaceEditorController} from './runtime.js';
import {EditMenu,ComputeMenu,HelpMenu,HelpDialog} from '@fullmeta/module/menus.js';
import {DocumentationMarkdown} from '@fullmeta/module/documentation/widget.js';
import {validateJsonSchema} from '@fullmeta/core/model-rust/js/api.js';

/** @param {any} props */
function ExplorerIcon({icons,role}){
  const value=icons?.[role]||(role==='folderOpen'?icons?.folder:role==='schema'?icons?.json||icons?.file:role==='json'?icons?.file:null),source=svgIconSource(value);
  return source?<img className="workspace-explorer-icon" src={source} width={16} height={16} alt="" aria-hidden="true" data-icon-role={role}/>:<span className="workspace-explorer-icon-fallback" aria-hidden="true">{role==='folder'||role==='folderOpen'?'📁':'▤'}</span>;
}
const fileIconRole=name=>/^(?:schema\.json)$|\.schema\.json$/i.test(name)?'schema':/\.json$/i.test(name)?'json':'file';

/** @param {any} props */
function WorkspaceTree({root,explorer,icons,onCommand,onContext}){
 const project=(entry,kind)=>({...entry,id:entry.path,kind});
 const projection={className:'workspace-explorer-tree',label:'FullMeta workspace files',nodes:[project({path:root,name:root==='.'?'FullMeta':root.split('/').at(-1)},'group')]};
 const renderNode=(entry,children)=>{
  const {path,name}=entry;
  const expanded=Boolean(explorer.expanded[path]),folder=explorer.folders[path];
  const selected=explorer.selected?.path===path;
  const issue=command=>{void Promise.resolve(onCommand?.(command)).catch(()=>{});};
  if(entry.kind==='file')return <li key={entry.path} role="treeitem" aria-selected={explorer.selected?.path===entry.path}><button type="button" data-tree-select="" data-dot={name.startsWith(".")||undefined} data-module={entry.schemaReference==="module"||undefined} data-schema={entry.isSchema||undefined} className={'workspace-explorer-name workspace-explorer-file'+(explorer.selected?.path===entry.path?' active':'')} title={entry.path} onContextMenu={event=>onContext(event,entry.path,'file')} onKeyDown={event=>{if(event.key==='ContextMenu'||event.key==='F10'&&event.shiftKey)onContext(event,entry.path,'file');}} onClick={()=>issue({type:'workspace.file.select',args:{path:entry.path}})} onDoubleClick={()=>issue({type:/\.(?:module|method|task)$/i.test(entry.path.toLowerCase())?'workspace.file.open':'workspace.file.select',args:{path:entry.path}})}><ExplorerIcon icons={icons} role={fileIconRole(entry.name)}/> {entry.name}</button></li>;
  return <li className="workspace-explorer-directory" role="treeitem" aria-expanded={expanded} aria-selected={selected}>
    <div className="workspace-explorer-row" onContextMenu={event=>onContext(event,path,'directory')}><button type="button" data-tree-toggle="" className="workspace-explorer-toggle" aria-label={`${expanded?'Collapse':'Expand'} ${name}`} onClick={()=>issue({type:'workspace.tree.toggle',args:{path,expanded:!expanded}})}>{expanded?'▾':'▸'}</button><button type="button" data-tree-select="" data-dot={name.startsWith(".")||undefined} className={'workspace-explorer-name'+(selected?' active':'')} title={path}  onKeyDown={event=>{if(event.key==='ContextMenu'||event.key==='F10'&&event.shiftKey)onContext(event,path,'directory');}} onClick={()=>issue({type:'workspace.file.select',args:{path}})}><ExplorerIcon icons={icons} role={expanded?'folderOpen':'folder'}/> {name}</button></div>
    {expanded?<><ul role="group">
      {children([...(folder?.directories||[]).map(x=>project(x,'group')),...(folder?.files||[]).map(x=>project(x,'file'))])}
    </ul>{folder?.loading?<p className="workspace-explorer-message" role="status">Loading…</p>:null}{folder?.error?<p className="workspace-explorer-message error" role="alert">{folder.error}</p>:null}{folder?.nextOffset!==null&&folder?.nextOffset!==undefined?<button type="button" className="button workspace-explorer-more" disabled={folder.loading} onClick={()=>issue({type:'workspace.files.more',args:{path}})}>More files…</button>:null}</>:null}
  </li>;
 };
 return <SchemaTree projection={projection} renderNode={renderNode}/>;
}

/** @param {any} props */
export function WorkspaceExplorer({explorer,icons,onCommand}){
  const [operation,setOperation]=React.useState(null);
  const {menu,open,close,popup}=useContextMenu();
  const root=explorer.root||'.', [pending,setPending]=React.useState(null),[busy,setBusy]=React.useState(false),[error,setError]=React.useState(''),dialog=React.useRef(null);
  React.useEffect(()=>{if(pending&&dialog.current&&!dialog.current.open)dialog.current.showModal();},[pending]);
  const context=(event,path,kind)=>{const parent=path.includes('/')?path.slice(0,path.lastIndexOf('/')):'.';
    const list=explorer.folders[parent];
    const entry=(kind==='directory'?list?.directories:list?.files)?.find(e=>e.path===path);
    open(event,{...entry,path,kind});};
  const transfer=async action=>{
    const path=menu.path;close();
    if(action!=='copy'){setOperation({...menu,action});return;}
    const target=window.prompt('Copy folder. Enter a new path relative to FullMeta. Only the folder contents are included.',path);
    if(!target||target===path)return;
    try{await onCommand({type:'workspace.folder.transfer',args:{path,target,action}})}
    catch(e){window.alert(e.message)}
  };
  const choose=()=>{setError('');setPending(menu);close();};
  const confirm=async()=>{
    if(busy||!pending)return;
    setBusy(true);setError('');
    try{
      await onCommand({type:'workspace.file.delete',args:{path:pending.path,kind:pending.kind,paired:pending.paired}});
      dialog.current?.close();setPending(null);
    }catch(failure){setError(failure.message||'Could not delete this item.');}
    finally{setBusy(false);}
  };
  return <><div className="workspace-pane-heading"><h2>Explorer</h2><button type="button" className="button" onClick={()=>void Promise.resolve(onCommand?.({type:'workspace.files.refresh',args:{path:root}})).catch(()=>{})}>Refresh</button></div><WorkspaceTree root={root} explorer={explorer} icons={icons} onCommand={onCommand} onContext={context}/>{menu?<div className="tree-context-menu workspace-tree-menu" role="menu" aria-label={`Actions for ${menu.path}`} ref={popup}>{menu&&menu.kind==='directory'?<button type="button" className="context-menu-item" role="menuitem" autoFocus onClick={()=>{close();onCommand?.({type:'workspace.properties.open',args:{path:menu.path}});}}>Properties</button>:null}{menu.canMove?<><button type="button" role="menuitem" className="context-menu-item" autoFocus={menu.kind==='file'} onClick={()=>transfer('rename')}>Rename…</button>
      <button type="button" role="menuitem" className="context-menu-item" onClick={()=>transfer('move')}>Move…</button>
      {menu&&menu.kind==='directory'?<>
      <button type="button" className="context-menu-item" role="menuitem" onClick={()=>transfer('copy')}>Copy folder…</button>
      </>:null}</>:null}
      {menu.canDelete?<button type="button" className="context-menu-item" role="menuitem" onClick={choose}>Delete…</button>:null}
      {!menu.canDelete&&!menu.canMove?<button type="button" role="menuitem" disabled className="context-menu-item">Protected item</button>:null}</div>:null}
      {operation?<TransferDialog item={operation} root={root} onCommand={onCommand} close={()=>setOperation(null)}/>:null}<dialog ref={dialog} className="project-delete-dialog" aria-labelledby="workspace-file-delete-title" aria-describedby="workspace-file-delete-description" onCancel={event=>{if(busy)event.preventDefault();else setPending(null);}}><div className="project-delete-content"><h2 id="workspace-file-delete-title">Delete {pending?.kind==='directory'?'folder':'file'}?</h2><p id="workspace-file-delete-description">Permanently delete <code>{pending?.path}</code>{pending?.paired?<> and <code>{pending.paired}</code></>:null}{pending?.paired||pending?.kind==='directory'?' including all contents and subfolders':''}? This cannot be undone.</p>{error?<p className="error" role="alert">{error}</p>:null}<div className="project-delete-actions"><button type="button" className="button" autoFocus disabled={busy} onClick={()=>{dialog.current?.close();setPending(null);}}>Cancel</button><button type="button" className="button danger" disabled={busy} onClick={confirm}>{busy?'Deleting…':pending?.kind==='directory'?'Delete folder':'Delete file'}</button></div></div></dialog></>;
}

/** @param {any} props */
export function WorkspaceFileDetails({explorer,onCommand}){
  const selected=explorer.selected,preview=explorer.preview;
  if(!selected)return <div className="workspace-file-details"><h2>Settings</h2><p>Select a file or folder to inspect its details.</p><p>The workspace configuration is read only here.</p></div>;
  return <div className="workspace-file-details"><h2>{selected.name}</h2><dl><dt>Path</dt><dd><code>{selected.path}</code></dd><dt>Type</dt><dd>{selected.kind==='directory'?'Folder':'File'}</dd>{selected.bytes!==undefined?<><dt>Size</dt><dd>{selected.bytes.toLocaleString()} bytes</dd></>:null}{preview?.path===selected.path&&preview.contentHash?<><dt>SHA-256</dt><dd><code>{preview.contentHash}</code></dd></>:null}</dl>
    {selected.openAvailable?<button type="button" className="button primary" onClick={()=>void Promise.resolve(onCommand?.({type:'workspace.file.open',args:{path:selected.path}})).catch(()=>{})}>Open JSON document</button>:selected.openReason==='No interpreting schema'?<p className="workspace-document-unavailable">No interpreting schema</p>:null}
    {preview?.path===selected.path?<>{preview.loading?<p role="status">Reading text…</p>:preview.error?<p className="error" role="alert">{preview.error}</p>:typeof preview.text==='string'?<details className="workspace-file-preview"><summary>Text preview</summary><pre>{preview.text}</pre></details>:null}</>:null}
  </div>;
}

/** @param {any} props */
export function WorkspaceDocuments({documents,onCommand}){
  const files=documents.groups.flatMap(group=>group.files);
  return <div className="workspace-documents"><h2>Folder contents</h2>
    <p className="workspace-documents-root"><code>{documents.root||'.'}/</code></p>
    <div className="workspace-document-entries">{files.map(file=>{
      const ref=file.summary?.schemaReference, names=Array.isArray(ref)?ref:[ref];
      const open=interpreter=>void Promise.resolve(onCommand?.({type:'workspace.file.open',args:{path:file.path,...(interpreter?{interpreter}:{})}})).catch(()=>{});
      return <div key={file.path} className="workspace-document-row">
        <button type="button" title={file.path} className="workspace-document-filename" data-dot={file.name.startsWith(".")||undefined} data-module={file.schemaReference==="module"||file.summary?.schemaReference==="module"||undefined} data-schema={file.isSchema||undefined} onClick={()=>open()}>{file.name}</button>
        {names.map(name=><button key={name} type="button" className="workspace-document-application" title={'Open with '+name} aria-label={'Open '+file.name+' with '+name} onClick={()=>open(name)}>{name}</button>)}
      </div>;
    })}</div>
    <p role="status">{documents.loading?'Discovering current-folder documents…':documents.summaries?.loading?'Checking interpreting schemas…':documents.complete?`${documents.totalFiles} interpretable document(s).`:`${documents.totalFiles} interpretable document(s) found. More entries remain in this folder.`}</p>
    {documents.error?<p className="error" role="alert">{documents.error}</p>:null}
    {documents.summaries?.loading?<p className="workspace-document-summary-status" role="status">Loading document details…</p>:null}
    {!documents.loading&&!documents.summaries?.loading&&documents.complete&&!documents.groups.length?<p>No FullMeta documents in this folder. Select a subfolder in Explorer to see its documents.</p>:null}
    {!documents.complete?<button type="button" className="button" disabled={documents.loading} onClick={()=>void Promise.resolve(onCommand?.({type:'workspace.discover.more',args:{}})).catch(()=>{})}>Discover more</button>:null}
  </div>;
}

/** @param {any} props */
export function WorkspaceMarkdownPreview({explorer,workspaceUrl,enabled=true}){
  const selected=explorer.selected,preview=explorer.preview;
  if(!enabled||selected?.kind!=='file'||!selected.path.toLowerCase().endsWith('.md'))return null;
  const current=preview?.path===selected.path?preview:null;
  return <section className="workspace-markdown-preview" aria-label="Markdown preview"><header><h2>{selected.name}</h2><p><code>{selected.path}</code></p></header>{!current||current.loading?<p role="status">Reading Markdown…</p>:current.error?<p className="error" role="alert">{current.error}</p>:<>{current.truncated?<p className="workspace-markdown-truncated" role="status">Showing the first 65,536 characters.</p>:null}<DocumentationMarkdown text={current.text||''} path={selected.path} workspaceRoot={workspaceUrl}/></>}</section>;
}

function TransferDialog({item,onCommand,close,root}){
  const {path,kind,action}=item,rename=action==='rename';
  const title=(rename?'Rename':'Move')+(kind==='file'?' file':' folder');
  const name=path.split('/').at(-1),parent=path.includes('/')?path.slice(0,path.lastIndexOf('/')):'.';
  const [value,setValue]=React.useState(rename?name:parent);
  const [choices,setChoices]=React.useState([]),[busy,setBusy]=React.useState(false);
  const [error,setError]=React.useState(''),dialog=React.useRef(null);
  const field=React.useRef(null);
  React.useEffect(()=>{
    dialog.current.showModal();field.current.focus();
    if(rename)field.current.setSelectionRange(0,kind==='file'&&name.lastIndexOf('.')>0?name.lastIndexOf('.'):name.length);
  },[]);
  React.useEffect(()=>{
    if(rename)return;
    let live=true;
    setChoices([]);
    const timer=setTimeout(async()=>{
      try{
        const dirs=await onCommand({type:'workspace.transfer.destinations',args:{path:value}});
        if(live)setChoices(dirs.filter(d=>d.path!==path));
      }catch(e){if(live)setError(e.message);}
    },180);
    return ()=>{live=false;clearTimeout(timer)};
  },[value]);
  function choose(text){setError('');setValue(text);}
  async function submit(event){
    event.preventDefault();
    if(rename&&(!value.trim()||/[\\/]/.test(value))){setError('Enter a name without folder separators.');return;}
    const folder=rename?parent:value.replace(/\/+$/,'');
    const target=(folder==='.'?'':folder+'/')+(rename?(item.paired&&kind==="directory"&&!value.startsWith(".")?"."+value:value):name);
    if(target===path){setError(rename?'Choose a different name.':'Choose a different folder.');return;}
    setBusy(true);setError('');
    try{await onCommand({type:'workspace.folder.transfer',args:{path,target,action}});close();}
    catch(e){setError(e.message);setBusy(false);}
  }
  return <dialog ref={dialog} className="project-delete-dialog" aria-label={title} onCancel={e=>busy?e.preventDefault():close()}>
    <form className="project-delete-content" onSubmit={submit} style={{display:'grid',gap:12}}>
      <h2>{title}</h2><code style={{overflowWrap:'anywhere'}}>{path}</code>
      {item.paired?<small>The matching {kind==="directory"?"document":"folder"} {item.paired} will be {rename?'renamed':'moved'} too.</small>:null}
      <label>{rename?'New name':'Destination folder'}
        <input ref={field} style={{width:'100%'}} value={value} disabled={busy} required onChange={e=>choose(e.target.value)}/>
      </label>
      {!rename?<div style={{maxHeight:'34vh',overflow:'auto',display:'grid',gap:4}}>
        {value!==root?<button type="button" disabled={busy} className="button" onClick={()=>choose(value.includes('/')?value.slice(0,value.lastIndexOf('/')):'.')}>↑ Parent folder</button>:null}
        {choices.map(d=><button type="button" className="button" style={{textAlign:'left'}} key={d.path} disabled={busy} onClick={()=>choose(d.path)}>{d.name}</button>)}
      </div>:null}
      {error?<p role="alert" className="error">{error}</p>:null}
      {busy?<p role="status">Updating references and the Workspace index…</p>:null}
      <div className="project-delete-actions">
        <button type="button" className="button" disabled={busy} onClick={close}>Cancel</button>
        <button className="button" type="submit" disabled={busy}>{rename?'Rename':'Move'}</button>
      </div>
    </form>
  </dialog>
}

function FolderProperties({path,onCommand,close}){
  const dialog=React.useRef(null);
  const [data,setData]=React.useState(null),[busy,setBusy]=React.useState(false),[error,setError]=React.useState('');
  React.useEffect(()=>{
    let active=true;
    dialog.current.showModal();
    onCommand({type:'workspace.properties.read',args:{path}}).then(result=>{
      if(active)setData(result);
    }).catch(e=>{if(active)setError(e.message);});
    return ()=>{active=false;};
  },[path]);
  const save=async event=>{
    event.preventDefault();
    const fields=new FormData(event.currentTarget),title=String(fields.get('title')??'').trim();
    if(!title){setError('Enter a folder title.');return;}
    const value={...data.value,title,description:fields.get('description'),
      tags:String(fields.get('tags')??'').split(',').map(tag=>tag.trim()).filter(Boolean)};
    setBusy(true);setError('');
    try{
      await onCommand({type:'workspace.properties.save',args:{path,value,expectedHash:data.expectedHash}});
      close();
    }catch(e){setError(e.message);setBusy(false);}
  };
  return <dialog ref={dialog} className="project-delete-dialog" aria-label="Folder properties"
    onCancel={event=>busy?event.preventDefault():close()}>
    <form className="project-delete-content" onSubmit={save} style={{display:'grid',gap:12}}>
      <h2>Folder properties</h2><code>{path}/.metadata.task</code>
      {data?<fieldset disabled={busy} style={{display:'grid',gap:12,border:0,padding:0}}>
        <label>Title<input style={{width:'100%'}} name="title" required defaultValue={data.value.title}/></label>
        <label>Description<textarea style={{width:'100%'}} name="description" rows={4} defaultValue={data.value.description||''}/></label>
        <label>Tags (comma-separated)<input style={{width:'100%'}} name="tags" defaultValue={(data.value.tags||[]).join(', ')}/></label>
      </fieldset>:!error?<p>Reading properties…</p>:null}
      {error?<p role="alert" className="error">{error}</p>:null}
      <div className="project-delete-actions">
        <button type="button" className="button" disabled={busy} onClick={close}>Cancel</button>
        <button type="submit" className="button" disabled={!data||busy}>{busy?'Saving…':'Save'}</button>
      </div>
    </form>
  </dialog>;
}

const emptyExplorer=()=>({root:'.',selected:null,expanded:{'.':true},folders:{},preview:null});
/** @param {{view?:Record<string,any>,onCommand?:(command:any)=>unknown}} props */
export function Widget({view={},onCommand:dispatch}){
  const [properties,setProperties]=React.useState(null);
  const onCommand=command=>command.type==='workspace.properties.open'?setProperties(command.args.path):dispatch?.(command);
  const explorer={root:'.',...(view.explorer||emptyExplorer())},layout=view.layout||'stacked',documents=view.documents||{root:null,groups:[],totalFiles:0,loading:false,complete:false,error:''},markdownSelected=view.markdownPreview===true&&explorer.selected?.kind==='file'&&explorer.selected.path.toLowerCase().endsWith('.md');
  return <>
    <header className="topbar app-topbar"><div className="brand"><img className="brand-icon" src="/components/module/shared/brand-icon.svg" alt="" aria-hidden="true"/><div><div className="brand-name">FullMeta</div><div className="brand-sub">{view.title||'Workspace'}</div></div></div><details id="file-menu" className="app-file-menu"><summary>File</summary><div className="app-file-menu-list" aria-label="Workspace file commands"><button type="button" className="button" onClick={event=>{event.currentTarget.closest('details').open=false;void Promise.resolve(onCommand?.({type:'workspace.file.choose',args:{}})).catch(()=>{});}}>Open…</button><button type="button" className="button" onClick={event=>{event.currentTarget.closest('details').open=false;void Promise.resolve(onCommand?.({type:'workspace.application.new',args:{}})).catch(()=>{});}}>New component…</button><button type="button" className="button" disabled={!view.selectedProject} onClick={event=>{event.currentTarget.closest('details').open=false;void Promise.resolve(onCommand?.({type:'workspace.project.delete',args:{}})).catch(()=>{});}}>Delete task…</button><hr/><button type="button" className="button" disabled={!explorer.selected?.openAvailable} onClick={event=>{event.currentTarget.closest('details').open=false;void Promise.resolve(onCommand?.({type:'workspace.file.open',args:{}})).catch(()=>{});}}>Open selected JSON</button><button type="button" className="button" disabled={Boolean(explorer.folders[explorer.root]?.loading)} onClick={event=>{event.currentTarget.closest('details').open=false;void Promise.resolve(onCommand?.({type:'workspace.files.refresh',args:{path:explorer.root}})).catch(()=>{});}}>Refresh workspace</button></div></details><EditMenu/><details id="view-menu" className="app-file-menu"><summary>View</summary><div className="app-file-menu-list" role="menu" aria-label="Workspace layout">{[['stacked','Stacked','Tree on the left; Graphics above Settings'],['columns','Columns','Tree | Settings | Graphics from left to right']].map(([id,label,description])=><button key={id} title={description} type="button" className="button" role="menuitemradio" aria-checked={layout===id} data-workspace-layout={id} onClick={()=>void Promise.resolve(onCommand?.({type:'workspace.layout.set',args:{layout:id}})).catch(()=>{})}>{label}</button>)}<hr/>
      <button type="button" className="button" role="menuitemcheckbox" aria-checked={!!view.showHidden}
        onClick={event=>{event.currentTarget.closest('details').open=false;void onCommand({type:'workspace.hidden.toggle'});}}>
        {view.showHidden?'✓ ':''}Show hidden files</button></div></details><ComputeMenu/><HelpMenu/></header>
    <div className="workspace-document-path"><output aria-label="Canonical workspace document">{view.showHidden?view.documentPath:view.documentPath?.replace(/\/\.metadata\.task$/,'')}</output>{explorer.selected?<span>Selected: <code>{explorer.selected.path}</code></span>:null}</div>
    <main className="wrap workspace-editor-main"><div className="workspace"><aside id="workspace-explorer" className="panel tree"><WorkspaceExplorer explorer={explorer} icons={view.explorerIcons} onCommand={onCommand}/></aside><div id="tree-splitter" className="panel-splitter tree-splitter" role="separator" aria-orientation="vertical" aria-label="Resize Explorer" aria-valuemin={210} aria-valuemax={520} aria-valuenow={260} tabIndex={0}/><div id="right-workspace" className="right-workspace"><section id="workspace-graphics" className="panel graphics-panel" aria-label="Graphics Console"><div className="workspace-pane-heading workspace-graphics-heading"><h2>{markdownSelected?"Graphics Console":"Components"}</h2><button id="new-application" type="button" hidden={markdownSelected}>New</button></div><div id="workspace-launcher-surface" hidden={markdownSelected}><LauncherContent projects={false} applicationsHeading={false}/></div><div className="workspace-markdown-surface" hidden={!markdownSelected}><WorkspaceMarkdownPreview explorer={explorer} workspaceUrl={view.workspaceUrl} enabled={view.markdownPreview===true}/></div></section><div id="right-splitter" className={'panel-splitter right-splitter '+(layout==='columns'?'vertical-splitter':'horizontal-splitter')} role="separator" aria-orientation={layout==='columns'?'vertical':'horizontal'} aria-label="Resize Graphics Console and Settings" tabIndex={0}/><section id="workspace-settings" className="panel editor"><div hidden={explorer.selected?.kind!=='directory'}><WorkspaceDocuments documents={documents} icons={view.explorerIcons} onCommand={onCommand}/></div><div hidden={explorer.selected?.kind==='directory'}><WorkspaceFileDetails explorer={explorer} onCommand={onCommand}/></div></section></div></div></main>
    <div className="launcher" hidden aria-hidden="true"><LauncherProjectsSection/></div>
    {properties?<FolderProperties path={properties} onCommand={dispatch} close={()=>setProperties(null)}/>:null}
    <LauncherDialogs/>
    <HelpDialog/>
    <dialog id="workspace-file-dialog" className="workspace-file-dialog" aria-labelledby="workspace-file-picker-title"><div id="workspace-file-dialog-host"/></dialog>
  </>;
}
export const WorkspaceEditor=Widget;
export const mountWidget=(container,props)=>mountReactComponent(container,Widget,props);
const styles=['@fullmeta/module/fullmeta.css','@fullmeta/module/model-editor/widget.css','@fullmeta/module/model-editor/layout.css','@fullmeta/module/shared/file-picker/file-picker.css','@fullmeta/module/menus/standard-menus.css','./widget.css','@fullmeta/module/runtime/workspace-layout.css'];
export async function mountEditor(container,context){
  const document=container.ownerDocument;
  return mountSurface(container,import.meta.url,styles,'fullmeta-workspace-editor',async onDispose=>{
    let controller,surface;
    const preventContextMenu=event=>event.preventDefault();
    onDispose(()=>{container.classList.remove('fullmeta-workspace');delete container.dataset.workspaceLayout;});
    onDispose(()=>document.removeEventListener('contextmenu',preventContextMenu,true));
    onDispose(()=>surface?.dispose());
    onDispose(()=>controller?.dispose());
    const documentValue=context?.document;
    if(!context.schema||typeof context.schema!=='object')throw new Error('The workspace editor needs its interpreting schema.');
    const issues=validateJsonSchema(documentValue,context.schema);
    if(issues.length)throw new Error('Invalid workspace configuration: '+issues[0]);
    document.addEventListener('contextmenu',preventContextMenu,true);
    surface=mountWidget(container,{view:{title:documentValue.title||'Workspace'},onCommand:command=>controller?.dispatch(command.type,command.args)});
    controller=createWorkspaceEditorController(container,context,{update:view=>surface.update({view,onCommand:command=>controller.dispatch(command.type,command.args)})});
    await controller.ready;
    return controller;
  });
}
export {createWorkspaceEditorController} from './runtime.js';
export {createWorkspaceWebMcpTools} from './webmcp.js';
