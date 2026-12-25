import {recordDocument,installExport} from '../model-editor/portable-export.js';
import {mountSurface} from '../runtime/editor-surface.js';
import {createWorkspaceLayoutController} from '../runtime/workspace-layout.js';

const styles=['../fullmeta.css','../model-editor/widget.css','../model-editor/layout.css',
  '../menus/standard-menus.css','../runtime/workspace-layout.css','./widget.css'];

// A registered content widget supplies the pane bodies and commands. The editor
// owns the shared surface, menu, resizing, document path and disposal.
export function mountEditor(host,context){
  const {options,initial,schema,services}=context;
  const entry=initial.selection.catalog.widgets.find(w=>w.id===options.content);
  if(!entry?.exports.includes('mountPanels'))throw Error('Select a registered panel content widget.');
  return mountSurface(host,import.meta.url,styles,'fullmeta-panel-editor',async onDispose=>{
    const root=host.ownerDocument.createElement('div');
    root.className='fullmeta-model-editor panel-shell';
    host.replaceChildren(root);
    root.innerHTML=`
      <header class="topbar app-topbar">
        <div class="brand"><img class="brand-icon" alt=""><div><div class="brand-name">FullMeta</div><div class="brand-sub"></div></div></div>
        <details class="app-file-menu" id="file-menu"><summary>File</summary><div class="app-file-menu-list" id="file-actions" aria-label="File commands"></div></details>
        <details class="app-file-menu" id="view-menu"><summary>View</summary><div class="app-file-menu-list" role="menu">
          <button class="button" role="menuitemradio" data-workspace-layout="stacked">Stacked</button>
          <button class="button" role="menuitemradio" data-workspace-layout="columns">Columns</button>
        </div></details>
        <details class="app-file-menu" id="help-menu" hidden><summary>Help</summary><div class="app-file-menu-list" id="help-actions" role="menu"></div></details>
      </header>
      <div class="document-path"><output></output></div>
      <main class="wrap"><div class="workspace">
        <aside class="panel tree"></aside>
        <div id="tree-splitter" class="panel-splitter tree-splitter" role="separator" tabindex="0"></div>
        <div id="right-workspace" class="right-workspace">
          <section class="panel graphics-panel"></section>
          <div id="right-splitter" class="panel-splitter right-splitter horizontal-splitter" role="separator" tabindex="0"></div>
          <section class="panel editor"></section>
        </div>
      </div></main>
      <footer class="app-statusbar" role="status"></footer>`;
    const find=s=>root.querySelector(s);
    find('img').src="/components/module/shared/brand-icon.svg";
    find('.brand-sub').textContent=schema.title||entry.label;
    find('output').textContent=initial.path;
    const layout=createWorkspaceLayoutController({root,defaultLayout:options.layout||'stacked'});
    onDispose(()=>layout.dispose());
    const observer=new ResizeObserver(()=>layout.resize());
    observer.observe(root);onDispose(()=>observer.disconnect());
    const fileActions=find('#file-actions');
    const exit=document.createElement('button');
    exit.id='exit-editor';exit.className='button';exit.textContent='Exit';
    exit.onclick=()=>location.assign(services.homeUrl(initial.path.split('/').slice(0,-1).join('/')));
    fileActions.append(exit);
    function close(event){
      for(const menu of root.querySelectorAll('details.app-file-menu[open]')){
        if(event.key==='Escape'||(!event.key&&(!menu.contains(event.target)||event.target.closest('button,a'))))menu.open=false;
      }
    }
    root.addEventListener('click',close);root.addEventListener('keydown',close);
    const settings=find('.editor'),bar=find('#right-splitter');
    function showSettings(show){
      settings.hidden=bar.hidden=!show;
      root.classList.toggle('single-pane',!show);
      layout.resize();
    }
    const {mountPanels}=await import(entry.moduleUrl);
    recordDocument(initial,{recordReads:false});
    const handle=await mountPanels({root,tree:find('.tree'),graphics:find('.graphics-panel'),settings,
      fileActions,helpActions:find('#help-actions'),status:find('footer'),showSettings,onDispose},context);
    if(handle?.exportView)installExport(root,handle,button=>exit.before(button,document.createElement('hr')));
    find('#help-menu').hidden=!find('#help-actions').childElementCount;
    if(handle?.dispose)onDispose(()=>handle.dispose());
    return handle;
  });
}
