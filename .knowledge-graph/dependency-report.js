// Each finding keeps the underlying file evidence. A cycle can also be undeclared.
const categories=[
  ['all','All problems'],['invalid','Invalid declarations'],['undeclared','Undeclared'],
  ['cycle','Circular'],['unowned','Unowned'],['issues','Unresolved']
];
const explanations={
  invalid:'A dependency declaration is malformed or its target is missing or incompatible.',
  undeclared:'An indexed import or call crosses components without a direct uses or extends declaration.',
  cycle:'Following dependencies leads back to the starting component.',
  unowned:'One side of this relationship lies outside indexed component ownership.',
  issues:'The index could not resolve this import. Check the source path and target.'
};

export function dependencyReport({panel,list,add,data,diagram,state,navigate}){
  const findings=[];
  for(const r of data.rows){
    const tags=[];
    if(r.cycle.length)tags.push('cycle');
    if(['unowned','undeclared'].includes(r.state))tags.push(r.state);
    if(!tags.length)continue;
    findings.push({...r,tags,title:(r.src||'Outside components')+' → '+(r.dst||'Outside components')});
  }
  for(const [path,error,kind,owner] of data.findings){
    findings.push({tags:[kind],title:path,error,owner,sites:[],cycle:[]});
  }
  findings.sort((a,b)=>a.tags[0].localeCompare(b.tags[0])||a.title.localeCompare(b.title));
  const tabs=add(panel,'div','');tabs.className='auditTabs';
  const filter=add(tabs,'input','');filter.type='search';filter.placeholder='Filter problems';
  filter.setAttribute('aria-label','Filter problems');filter.value=state.query||'';
  const rows=add(panel,'div','');rows.className='auditRows';
  const controls=new Map();
  if(!categories.some(([k])=>k===state.filter))state.filter='all';
  for(const [key,label] of categories){
    const total=key==='all'?findings.length:findings.filter(r=>r.tags.includes(key)).length;
    const button=add(tabs,'button',label+' · '+total,()=>{state.filter=key;state.index=null;render()});
    button.className=key;controls.set(key,button);
  }
  tabs.append(filter);
  filter.oninput=()=>{state.query=filter.value;state.index=null;render()};
  function file(path){
    if(!path)return;
    const b=add(list,'button',path,()=>navigate(path,'files'));
    b.title='Inspect file links';
  }
  function select(r,button){
    state.index=findings.indexOf(r);
    for(const row of rows.children)row.setAttribute('aria-pressed',String(row===button));
    list.replaceChildren();list.scrollTop=0;
    add(list,'strong',r.tags.map(t=>controls.get(t).textContent.split(' · ')[0]).join(' · '));
    for(const tag of r.tags)add(list,'small',explanations[tag]);
    const shown=diagram.mark(r);
    if(!shown)add(list,'small','Outside the current diagram. Open a file below to inspect its links.');
    if(r.error!==undefined){
      file(r.title);add(list,'strong','Reference');add(list,'small',r.error);
      if(r.owner&&r.owner!==r.title){add(list,'strong','Component');file(r.owner)}
      return;
    }
    if(r.cycle.length){add(list,'strong','Cycle');add(list,'small',r.cycle.join(' → '))}
    if(r.declared.length)add(list,'small','Declared via '+r.declared.join(' and '));
    add(list,'strong','Consumer');if(r.src)file(r.src);else add(list,'small','Outside components');
    add(list,'strong','Dependency');if(r.dst)file(r.dst);else add(list,'small','Outside components');
    add(list,'strong','File evidence · '+r.sites.length);
    if(!r.sites.length)add(list,'small','Declaration only. No indexed file pairs in this scope.');
    for(const [a,b,kind] of r.sites){
      const pair=add(list,'div','');pair.className='auditPair';
      for(const path of [a,b]){
        if(path===b)add(pair,'small',kind+' →');
        add(pair,'button',path,()=>navigate(path,'files'));
      }
    }
  }
  function render(){
    for(const [key,b] of controls)b.setAttribute('aria-pressed',String(key===state.filter));
    const query=filter.value.trim().toLowerCase();
    rows.replaceChildren();list.replaceChildren();diagram.mark(null);
    add(list,'strong','Dependency check');
    add(list,'small','Select a problem below to see its evidence and highlight matching objects above.');
    add(list,'small','Checks direct uses and extends declarations, static imports and resolved cross-file calls. Includes tests. Interpreter links are excluded.');
    for(const r of findings){
      if(state.filter!=='all'&&!r.tags.includes(state.filter))continue;
      if(query&&![r.title,r.error,r.owner,...r.sites.flat()].some(v=>v?.toLowerCase().includes(query)))continue;
      const b=add(rows,'button','',()=>select(r,b));b.className='finding '+r.tags[0];
      add(b,'span',controls.get(r.tags[0]).textContent.split(' · ')[0]);
      add(b,'b',r.title);
      add(b,'small',r.error||r.sites.length+' file pair'+(r.sites.length===1?'':'s'));
      if(findings[state.index]===r){select(r,b);rows.scrollTop=b.offsetTop}
    }
    if(!rows.children.length)add(rows,'small',findings.length?'No matching problems.':'No problems found in the indexed dependencies.').className='empty';
  }
  render();
}
