// Evidence for review, not a score. File links use the normal diagram and Back history.
export function factorReport({panel,list,add,data,state,navigate}){
  const bar=add(panel,'div','');bar.className='auditTabs';
  const category=add(bar,'select','');category.setAttribute('aria-label','Finding type');
  const filter=add(bar,'input','');filter.type='search';filter.placeholder='Filter files or evidence';
  filter.setAttribute('aria-label',filter.placeholder);
  const count=add(bar,'small','');
  const rows=add(panel,'div','');rows.className='auditRows';
  const totals=new Map();
  for(const row of data.rows)totals.set(row.category,(totals.get(row.category)||0)+1);
  add(category,'option','All findings').value='';
  for(const [name,n] of totals)add(category,'option',name+' · '+n).value=name;
  category.value=state.filter||'';filter.value=state.query||'';
  function inspect(r,button){
    state.index=data.rows.indexOf(r);
    for(const item of rows.children)item.setAttribute('aria-pressed',String(item===button));
    list.replaceChildren();list.scrollTop=0;
    add(list,'strong',r.category+(['Reuse','Via entry'].includes(r.category)?' · Declared interface':' · Review candidate'));
    add(list,'small',r.reason);
    add(list,'small','Select a file to inspect its links. Back returns here.');
    for(const p of [r.source,...r.sites])add(list,'button',p,()=>navigate(p,'files'));
  }
  function render(){
    rows.replaceChildren();list.replaceChildren();
    const search=filter.value.trim().toLowerCase();
    let selected;
    for(const [index,r] of data.rows.entries()){
      if(category.value&&category.value!==r.category)continue;
      if(search&&![r.category,r.source,r.reason,...r.sites].some(x=>x.toLowerCase().includes(search)))continue;
      const b=add(rows,'button','',()=>inspect(r,b));b.className=['Reuse','Via entry'].includes(r.category)?'finding reuse':'finding';
      add(b,'span',r.category);add(b,'b',r.source);
      add(b,'small',['Exports','Reuse'].includes(r.category)?r.reason.split(' ')[0]:r.sites.length===1?r.sites[0]:r.sites.length+' related files');
      if(index===state.index)selected=b;
    }
    count.textContent=rows.childElementCount+' findings · '+data.files+' files';
    if(selected){selected.click();selected.scrollIntoView({block:'nearest'})}
    else if(rows.firstChild)rows.firstChild.click();
    else add(rows,'small',data.files?'No matching candidates.':'No indexed implementations for this focus.').className='empty';
  }
  category.onchange=filter.oninput=()=>{state.filter=category.value;state.query=filter.value;state.index=null;render()};
  render();
}
