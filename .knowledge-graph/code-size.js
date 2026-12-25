// Current counts only. Each source belongs to one group and contributes once.
export function codeSizeReport({panel,add,data,state,navigate}){
  const format=n=>n.toLocaleString('en-US');
  const bar=add(panel,'div','');bar.className='auditTabs';
  add(bar,'strong',format(data.files)+' files · '+format(data.lines)+' lines · '+format(data.nonblank)+' nonblank · '+format(data.bytes)+' bytes');
  add(bar,'small','Includes comments. Expand a component to see its files.');
  const scroll=add(panel,'div','');scroll.className='auditRows';
  if(data.skipped.length){
    const details=add(scroll,'details','');
    add(details,'summary',data.skipped.length+' files omitted because line counts are unavailable');
    for(const path of data.skipped)add(details,'div',path);
  }
  if(!data.files){add(scroll,'small','No measured source files in this focus.').className='empty';return}
  const table=add(scroll,'table','');table.className='codeSize';
  const header=add(add(table,'thead',''),'tr','');
  for(const name of ['Component / file','Files','Lines','Nonblank','Bytes'])add(header,'th',name);
  const groups=new Map();
  for(const file of data.rows){
    if(!groups.has(file.component))groups.set(file.component,[]);
    groups.get(file.component).push(file);
  }
  const expanded=state.expanded??=new Set();
  function metrics(row,files){
    add(row,'td',format(files.length));
    for(const field of ['lines','nonblank','bytes'])add(row,'td',format(files.reduce((sum,x)=>sum+x[field],0)));
  }
  for(const [name,files] of [...groups].sort(([a],[b])=>a.localeCompare(b))){
    const group=add(table,'tbody','');
    const row=add(group,'tr','');
    const button=add(add(row,'td',''),'button','',()=>{
      if(expanded.has(name))expanded.delete(name);else expanded.add(name);
      display();
    });
    metrics(row,files);
    const children=add(table,'tbody','');children.className='codeFiles';
    function display(){
      const open=expanded.has(name);
      button.setAttribute('aria-expanded',String(open));
      button.textContent=(open?'▾ ':'▸ ')+(name||'Outside components');
      children.hidden=!open;
      if(!open||children.childElementCount)return;
      for(const file of files){
        const item=add(children,'tr','');
        const link=add(add(item,'td',''),'button',file.path,()=>navigate(file.path,'files'));
        link.title='Inspect file links';
        metrics(item,[file]);
      }
    }
    display();
  }
  scroll.scrollTop=state.scroll||0;
  scroll.onscroll=()=>{state.scroll=scroll.scrollTop};
}
