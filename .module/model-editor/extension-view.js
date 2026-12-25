// The editable document is always the local contribution. Objects merge by
// member, arrays are single values. Never put the composed tree into a draft.
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const own = (value, key) => record(value) && Object.hasOwn(value, key);
const at = (root,path) => path.reduce((value,key) => own(value,key) ? value[key] : undefined,root);
const pointer = path => path.map(key => '/' + key.replaceAll('~','~0').replaceAll('/','~1')).join('');
const locked = path => !path.length || ['$id','$schema','x-fullmeta-schema','x-fullmeta-extends'].includes(path[0])
  || pointer(path) === '/properties/application/const';

export function editContribution(view, local, path, value) {
  if (locked(path)) throw new Error('This field identifies the method or its schema.');
  const next = structuredClone(local);
  let node = next;
  const parents = [];
  for (const key of path.slice(0,-1)) {
    if (!own(node,key)) Object.defineProperty(node,key,{value:{},enumerable:true,configurable:true,writable:true});
    parents.push([node,key]);
    node = node[key];
    if (!record(node)) throw new Error('Edit arrays as a single value.');
  }
  const key = path.at(-1);
  if (value === undefined) {
    if (!own(node,key) || at(view.parent,path) === undefined) throw new Error('No override here.');
    delete node[key];
    for (const [parent,name] of parents.reverse()) {
      if (Object.keys(parent[name]).length) break;
      delete parent[name];
    }
  } else {
    Object.defineProperty(node,key,{value:structuredClone(value),enumerable:true,configurable:true,writable:true});
  }
  view.compose(next);
  return next;
}

export function mountExtensionView(session, root) {
  const slot = root.parentElement;
  slot.querySelector('[data-effective-schema]')?.remove();
  slot.querySelector('[data-schema-references]')?.remove();
  const references = session.activeApplicationPackage?.referenceView;
  const doc = root.ownerDocument;
  if (references?.available(session.model)) {
    const inspect = doc.createElement('button');
    inspect.type = 'button';
    inspect.className = 'button';
    inspect.dataset.schemaReferences = '';
    inspect.textContent = 'External references';
    inspect.onclick = async () => {
      inspect.disabled = true;
      try {
        if (session.currentTab === 'json' && session.jsonDraftDirty) session.applyFullJsonDraft();
        else session.commitVisibleEditorState();
        const draft = session.model;
        const rows = await references.read(draft);
        if (session.model !== draft || session.activeApplicationPackage?.referenceView !== references) return;
        if (rows.length) openReferences(rows, doc);
        else session.setStatus('This schema has no external references.', 'good');
      } catch (error) { session.setStatus(error.message, 'error'); }
      finally { inspect.disabled = false; }
    };
    slot.insertBefore(inspect, root);
  }
  const view = session.activeApplicationPackage?.extensionView;
  if (!view) return;
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'button';
  button.dataset.effectiveSchema = '';
  button.textContent = 'Effective schema';
  button.onclick = () => {
    try {
      session.commitVisibleEditorState();
      openView(session, view, doc);
    } catch (error) { session.setStatus(error.message,'error'); }
  };
  slot.insertBefore(button,root);
}

function schemaDialog(doc, title) {
  const dialog = doc.createElement('dialog');
  dialog.style.cssText='width:min(900px,90vw);max-height:85vh;padding:18px;color:inherit;background:#111b27;border:1px solid #40536b;border-radius:10px';
  const element = (tag,parent,text,css='') => {
    const item = doc.createElement(tag);
    item.textContent = text;
    item.style.cssText = css;
    parent.append(item);
    return item;
  };
  const action = (parent,label,fn) => {
    const item = element('button',parent,label);
    item.type = 'button'; item.className = 'button'; item.onclick = fn;
    return item;
  };
  const heading = element('div',dialog,'','display:flex;justify-content:space-between;align-items:center');
  dialog.setAttribute('aria-label',title);
  element('strong',heading,title);
  action(heading,'Close',()=>dialog.close());
  dialog.onclose=()=>dialog.remove();
  return {dialog,element,action};
}

// Target JSON never enters the editing form or the editable source list.
function openReferences(rows, doc) {
  const {dialog,element,action} = schemaDialog(doc, 'External references');
  const body = element('div', dialog, '', 'display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:14px;margin-top:14px;max-height:65vh');
  const list = element('div', body, '', 'overflow:auto');
  const detail = element('div', body, '', 'min-width:0;overflow:auto');
  element('strong', detail, 'Read-only definition');
  const target = element('div', detail, '', 'overflow-wrap:anywhere;margin:8px 0;color:#aac0d6');
  const json = element('textarea', detail, '', 'box-sizing:border-box;width:100%;height:44vh;font:13px/1.5 monospace;padding:8px');
  json.setAttribute('aria-label', 'Referenced schema');
  json.readOnly = true;
  function show(row, selected) {
    for (const button of list.children) {
      button.setAttribute('aria-pressed', String(button === selected));
      button.style.borderColor = button === selected ? '#54dfc9' : '';
    }
    target.textContent = row.targetFile + row.targetPointer;
    json.value = JSON.stringify(row.node, null, 2);
    json.scrollTop = 0;
  }
  for (const row of rows) {
    const button = action(list, '', () => show(row, button));
    button.style.cssText = 'display:block;width:100%;text-align:left;white-space:normal;overflow-wrap:anywhere;margin-bottom:6px';
    element('small', button, row.sourceFile.split('/').at(-1), 'display:block;color:#aac0d6').title = row.sourceFile;
    element('strong', button, row.sourcePointer, 'display:block;margin:5px 0;color:#54dfc9');
    element('span', button, row.reference);
  }
  show(rows[0], list.firstElementChild);
  doc.body.append(dialog);
  dialog.showModal();
}

function openView(session, view, doc) {
  const local = session.model;
  const effective = view.compose(local);
  const {dialog,element,action} = schemaDialog(doc, 'Effective schema');
  const search = element('input',dialog,'','width:100%;margin:12px 0;padding:7px');
  search.type='search'; search.placeholder='Filter by field name or path'; search.setAttribute('aria-label',search.placeholder);
  const body = element('div',dialog,'','display:grid;grid-template-columns:45% 1fr;gap:14px;height:50vh');
  const list = element('div',body,'','overflow:auto');
  const detail = element('div',body,'','min-width:0;overflow:auto');
  const status = element('div',dialog,'','margin-top:8px;color:#ffad99');
  status.setAttribute('role','status');
  const menu = element('div',dialog,'','position:fixed;padding:5px;background:#182636;border:1px solid #40536b;z-index:1');
  menu.hidden = true;
  dialog.addEventListener('pointerdown',event => { if (!menu.contains(event.target)) menu.hidden=true; });
  const rows = [];
  function collect(value,path=[]) {
    if (record(value) && Object.keys(value).length) {
      for (const [key,child] of Object.entries(value)) collect(child,[...path,key]);
      return;
    }
    const ownValue = at(local,path);
    const origin = view.parentOrigin(pointer(path));
    const type = ownValue === undefined ? 'Inherited' : origin ? 'Override' : 'Local';
    rows.push({path,value,type,origin});
  }
  collect(effective);
  function choose(row, edit=false, restore=false) {
    menu.hidden=true;
    detail.replaceChildren();
    status.textContent='';
    const {path,value,type,origin} = row;
    element('strong',detail,type);
    element('div',detail,pointer(path),'overflow-wrap:anywhere;margin:8px 0');
    if (origin) {
      const file = decodeURIComponent(origin.pathname.slice(1));
      element('div',detail,(type==='Override'?'Overrides ':'From ')+file,'overflow-wrap:anywhere;color:#aac0d6');
    }
    const input=element('textarea',detail,'','width:100%;height:22vh;margin:10px 0;font:13px monospace;padding:8px');
    input.setAttribute('aria-label','JSON value');
    input.value=JSON.stringify(restore ? at(view.parent,path) : value,null,2);
    input.readOnly=restore || locked(path) || (type==='Inherited' && !edit);
    const controls=element('div',detail,'','display:flex;flex-wrap:wrap;gap:6px');
    const apply=remove=>{
      try {
        if (session.model !== local || session.modelSaving || session.modelLoading) throw new Error('Reopen the effective schema to edit the current document.');
        const candidate=editContribution(view,local,path,remove ? undefined : JSON.parse(input.value));
        const errors=session.validateFullMetaModelWithRules(candidate);
        if (errors.length) throw new Error(errors[0]);
        session.model=candidate;
        session.selectedPath=[]; session.selectedCollection=null; session.selectedSchemaProjection=null;
        session.selectedLabel='Document settings'; session.settingsDraftDirty=false;
        dialog.close();
        session.renderModel(); session.syncModelActionAvailability();
        session.setStatus('Local schema updated. Save to write the changes.','good');
      } catch (error) { status.textContent=error.message; }
    };
    if (restore) {
      action(controls,'Restore inherited value',()=>apply(true));
      return;
    }
    if (!input.readOnly) action(controls,'Apply locally',()=>apply(false));
    for (const [label,fn] of actions(row)) if (!(edit && label==='Override locally')) action(controls,label,fn);
    if (edit) { input.focus(); input.select(); }
  }
  function actions(row) {
    const options=[];
    if (!locked(row.path) && row.type==='Inherited') options.push(['Override locally',()=>choose(row,true)]);
    if (!locked(row.path) && row.type==='Override') options.push(['Remove override',()=>choose(row,false,true)]);
    if (row.origin) options.push(['Go to origin',()=>{
      const target=new URL('/loader.html',row.origin);
      target.searchParams.set('model',decodeURIComponent(row.origin.pathname.slice(1)));
      doc.defaultView.open(target.href,'_blank','noopener');
      menu.hidden=true;
    }]);
    return options;
  }
  function render() {
    list.replaceChildren(); menu.hidden=true; detail.replaceChildren();
    const filter=search.value.trim().toLowerCase();
    const matches=rows.filter(row=>pointer(row.path).toLowerCase().includes(filter));
    for (const row of matches) {
      const item=action(list,'',()=>choose(row));
      item.style.cssText='display:block;width:100%;text-align:left;white-space:normal;overflow-wrap:anywhere;margin-bottom:4px';
      element('small',item,(row.type==='Inherited'?'🔒 ':'')+row.type,'display:block;color:'+(row.type==='Inherited'?'#a0b3c6':'#54dfc9'));
      element('span',item,row.path.join(' › '));
      item.oncontextmenu=event=>{
        event.preventDefault(); choose(row); menu.replaceChildren();
        for (const [label,fn] of actions(row)) action(menu,label,fn);
        menu.hidden=!menu.childElementCount;
        menu.style.left=Math.max(0,Math.min(event.clientX,doc.documentElement.clientWidth-menu.offsetWidth))+'px';
        menu.style.top=Math.max(0,Math.min(event.clientY,doc.documentElement.clientHeight-menu.offsetHeight))+'px';
      };
    }
    if (matches.length) choose(matches[0]); else element('p',list,'No matching fields.');
  }
  search.oninput=render;
  doc.body.append(dialog); render(); dialog.showModal(); search.focus();
}
