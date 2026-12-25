// Read source files only on selection. Keep raw values out of the project
// and outside the portable viewer's recorded file reads.
function sourcePath(source,folder,runs){
  let path=source.path;
  if(source.sourceType==='Task'){
    const run=runs.find(r=>['application','project','studyId'].every(k=>source[k]===r[k])&&
      (source.run==='Latest'||source.run===r.run));
    if(!run?.files.includes(source.artifact))throw Error('Choose an available completed result.');
    path=run.path+'/'+source.artifact;
  }
  if(!path)throw Error('Choose a source file and click Apply.');
  const parts=folder==='.'?[]:folder.split('/');
  for(const piece of path.replaceAll('\\','/').split('/')){
    if(!piece||piece==='.')continue;
    if(piece==='..'){
      if(!parts.length)throw Error('Choose a file inside FullMeta.');
      parts.pop();
    }else parts.push(piece);
  }
  if(!parts.length)throw Error('Choose a file inside FullMeta.');
  return parts.join('/');
}

function csvTable(text){
  const rows=[];
  let row=[],cell='',quoted=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(c==='"'){
      if(quoted&&text[i+1]==='"'){cell+='"';i++}
      else if(quoted||!cell)quoted=!quoted;
      else cell+=c;
    }else if(!quoted&&c===','){row.push(cell);cell=''}
    else if(!quoted&&(c==='\n'||c==='\r')){
      if(row.length||cell)rows.push([...row,cell]);
      if(c==='\r'&&text[i+1]==='\n')i++;
      row=[];cell='';
    }else cell+=c;
  }
  if(quoted)throw Error('Unclosed quoted CSV field.');
  if(row.length||cell)rows.push([...row,cell]);
  const header=rows.shift()||[];
  const width=rows.reduce((n,r)=>Math.max(n,r.length),header.length);
  return {columns:Array.from({length:width},(_,i)=>header[i]||'Column '+(i+1)),length:rows.length,row:i=>rows[i]};
}

const nested=v=>v!==null&&typeof v==='object';
function jsonTable(value){
  if(Array.isArray(value)){
    if(value.length&&value.every(v=>nested(v)&&!Array.isArray(v))){
      const names=new Set();
      for(const v of value)for(const k of Object.keys(v))names.add(k);
      const columns=[...names];
      return {columns,length:value.length,row:i=>columns.map(k=>Object.hasOwn(value[i],k)?value[i][k]:undefined)};
    }
    if(value.length&&value.every(Array.isArray)){
      const width=value.reduce((n,r)=>Math.max(n,r.length),0);
      return {columns:Array.from({length:width},(_,i)=>String(i+1)),length:value.length,row:i=>value[i]};
    }
    return {columns:['Value'],length:value.length,row:i=>[value[i]]};
  }
  if(!nested(value))return {columns:['Value'],length:1,row:()=>[value]};
  const columns=Object.keys(value);
  if(columns.length&&columns.every(k=>Array.isArray(value[k])&&value[k].length===value[columns[0]].length)){
    return {columns,length:value[columns[0]].length,row:i=>columns.map(k=>value[k][i])};
  }
  return {columns:['Field','Value'],length:columns.length,row:i=>[columns[i],value[columns[i]]]};
}

// Use ZIP central directory sizes, including NumPy archives with ZIP64
// local headers. Decompress only the selected numeric array.
function arrays(buffer){
  const view=new DataView(buffer),u16=i=>view.getUint16(i,true),u32=i=>view.getUint32(i,true);
  let end=buffer.byteLength-22;
  while(end>=0&&u32(end)!==0x06054b50)end--;
  if(end<0)throw Error('Invalid NPZ archive.');
  const entries=[];
  for(let i=u32(end+16),n=u16(end+10);n--;){
    if(u32(i)!==0x02014b50)throw Error('Invalid NPZ directory.');
    const name=new TextDecoder().decode(new Uint8Array(buffer,i+46,u16(i+28)));
    const offset=u32(i+42),start=offset+30+u16(offset+26)+u16(offset+28);
    if(name.endsWith('.npy'))entries.push({name:name.slice(0,-4),start,size:u32(i+20),bytes:u32(i+24),method:u16(i+10)});
    i+=46+u16(i+28)+u16(i+30)+u16(i+32);
  }
  if(!entries.length)throw Error('No arrays in this source.');
  return entries.map(entry=>({name:entry.name,load:async()=>{
    if(entry.bytes>256*1024*1024)throw Error('Array is too large for the table viewer.');
    const data=new Uint8Array(entry.bytes);
    let stream=new Blob([buffer.slice(entry.start,entry.start+entry.size)]).stream();
    if(entry.method===8)stream=stream.pipeThrough(new DecompressionStream('deflate-raw'));
    else if(entry.method!==0)throw Error('Unsupported ZIP compression.');
    const reader=stream.getReader();
    let pos=0;
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      if(pos+value.length>data.length){await reader.cancel();throw Error('Invalid array length.')}
      data.set(value,pos);pos+=value.length;
    }
    if(pos!==data.length)throw Error('Incomplete array.');
    return numericTable(data);
  }}));
}
function numericTable(data){
  const v=new DataView(data.buffer),size=data[6]===1?10:12;
  const start=size+(size===10?v.getUint16(8,true):v.getUint32(8,true));
  const header=new TextDecoder().decode(data.subarray(size,start));
  const type=header.match(/'descr':\s*'([<>|=])(\w+)'/);
  const dims=header.match(/'shape':\s*\(([^)]*)\)/)?.[1].split(',').filter(x=>x.trim()).map(Number);
  const method=({f8:'Float64',f4:'Float32',i8:'BigInt64',i4:'Int32',i2:'Int16',i1:'Int8',u8:'BigUint64',u4:'Uint32',u2:'Uint16',u1:'Uint8',b1:'Uint8',c8:'Float32',c16:'Float64'})[type?.[2]];
  if(!method||!dims||dims.length>2)throw Error('Choose a numeric vector or matrix.');
  const [length=1,width=1]=dims,bytes=Number(type[2].slice(1)),little=type[1]!=='>';
  if(start+width*length*bytes!==data.length||width>100000)throw Error('Invalid or oversized matrix.');
  const fortran=/'fortran_order':\s*True/.test(header),read=i=>v['get'+method](i,little);
  const columns=Array.from({length:width},(_,i)=>width===1?'Value':String(i+1));
  return {columns,length,row:i=>columns.map((_,j)=>{
    const at=start+bytes*(fortran?j*length+i:i*width+j);
    const x=read(at);
    if(type[2]==='b1')return Boolean(x);
    if(type[2][0]!=='c')return x;
    const y=read(at+bytes/2);
    return x+(y<0?'':'+')+y+'i';
  })};
}

function element(tag,text){
  const el=document.createElement(tag);
  if(text!=null)el.textContent=String(text);
  return el;
}
function action(text,fn){
  const b=element('button',text);
  b.type='button';b.onclick=fn;
  return b;
}
function display(v){
  if(v===undefined)return '';
  if(Array.isArray(v))return v.length+' items';
  if(nested(v))return Object.keys(v).length+' fields';
  return String(v);
}
function showTable(panel,table,drill){
  const {columns,length,row}=table;
  const tools=element('div'),scroll=element('div'),grid=element('table'),head=element('thead'),body=element('tbody');
  tools.className='psactions';scroll.className='pssource-scroll';
  grid.setAttribute('aria-label','Source data');grid.setAttribute('aria-readonly','true');
  const size=Math.max(1,Math.min(100,Math.floor(3000/Math.max(columns.length,1))));
  let start=0;
  const status=element('span'),back=action('Previous',()=>draw(start-size)),next=action('Next',()=>draw(start+size));
  const jump=element('input');jump.type='number';jump.min='1';jump.max=String(length);jump.setAttribute('aria-label','Go to row');
  jump.onchange=()=>draw(Number(jump.value)-1);
  jump.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();jump.blur()}};
  const titles=element('tr');titles.append(element('th','#'));
  for(const name of columns)titles.append(element('th',name));
  head.append(titles);grid.append(head,body);scroll.append(grid);
  const copy=action('Copy page',async()=>{
    const text=[...grid.rows].map(r=>[...r.cells].map(c=>c.textContent).slice(1).join('\t')).join('\n');
    try{await navigator.clipboard.writeText(text);status.textContent='Page copied'}
    catch{status.textContent='Select table cells and copy manually.'}
  });
  tools.append(status,back,next,element('span','Go to row'),jump,copy);
  panel.replaceChildren(tools,scroll);
  function draw(at){
    start=Math.max(0,Math.min(Math.floor(at)||0,length-1));
    const end=Math.min(start+size,length);
    body.replaceChildren();
    for(let i=start;i<end;i++){
      const values=row(i),tr=element('tr');
      tr.append(element('th',i+1));
      for(let j=0;j<columns.length;j++){
        const v=values[j],cell=element('td');
        if(nested(v))cell.append(action(display(v)+' ›',()=>drill(v,columns[0]==='Field'?values[0]:columns[j]+' ['+(i+1)+']')));
        else cell.textContent=display(v);
        tr.append(cell);
      }
      body.append(tr);
    }
    status.textContent=length?'Rows '+(start+1)+'–'+end+' of '+length+' · '+columns.length+' columns':'Empty source';
    jump.value=String(start+1);jump.disabled=!length;back.disabled=!start;next.disabled=end===length;
    scroll.scrollTop=0;
  }
  draw(0);
}

function tablePane(stage,name,kind,onClose){
  const pane=element('section'),header=element('div'),content=element('div'),nav=element('div');
  const controller=new AbortController();
  pane.className='pssource';pane.setAttribute('aria-label','Read-only '+kind);
  header.className=nav.className='psactions';
  header.append(element('strong',name),element('span','Read-only'),action('Show figure',onClose));
  pane.append(header,nav,content);stage.after(pane);
  return {controller,pane,header,nav,content};
}

function browse(value,nav,content){
  const stack=[{value,name:'Root'}];
  function open(){
    nav.replaceChildren();
    stack.forEach(({name},i)=>nav.append(action(name,()=>{stack.length=i+1;open()})));
    showTable(content,jsonTable(stack.at(-1).value),(value,name)=>{stack.push({value,name});open()});
  }
  open();
}

export function openSourceTable(stage,source,folder,runs,read,onClose){
  const {controller,pane,header,nav,content}=tablePane(stage,source.name,'source',onClose);
  let serial=0;
  function fail(error){
    if(!controller.signal.aborted)content.replaceChildren(element('p',error.message));
  }
  async function load(){
    if(source.sourceType==='Task'&&!runs.length){
      content.textContent='Waiting for the task result list…';return;
    }
    const path=sourcePath(source,folder,runs);
    header.append(element('span',path.split('/').pop()));
    content.textContent='Reading source…';
    const res=await read(path,controller.signal);
    if(/\.csv$/i.test(path))showTable(content,csvTable(await res.text()));
    else if(/\.json$/i.test(path)){
      browse(await res.json(),nav,content);
    }else if(/\.npz$/i.test(path)){
      const items=arrays(await res.arrayBuffer()),picker=element('select');
      picker.setAttribute('aria-label','Source array');
      items.forEach((o,i)=>picker.add(new Option(o.name,i)));
      nav.append(element('span','Array'),picker);
      picker.onchange=async()=>{
        const current=++serial;
        content.textContent='Reading array…';
        try{
          const table=await items[picker.selectedIndex].load();
          if(current===serial)showTable(content,table);
        }catch(error){if(current===serial)fail(error)}
      };
      await picker.onchange();
    }else throw Error('Choose a CSV, JSON or NPZ source.');
  }
  load().catch(fail);
  return {waiting:source.sourceType==='Task'&&!runs.length,close(){serial++;controller.abort();pane.remove()}};
}

export function datasetCases(item,doc){
  const rows=item.repeatBy?doc.page[0].caseTables?.[item.repeatBy]||[]:[{}];
  return rows.map((row,i)=>({id:item.id+(i?'__'+(i+1):''),row,i}))
    .filter(({row})=>!item.when||!['false','0','no',''].includes(String(row[item.when]).toLowerCase()));
}

export function openDatasetTable(stage,item,cases,load,onClose){
  const {controller,pane,header,nav,content}=tablePane(stage,item.name,'dataset',onClose);
  const casePicker=element('select'),section=element('select');
  casePicker.setAttribute('aria-label','Dataset case');
  section.setAttribute('aria-label','Dataset section');
  for(const {i,row} of cases){
    casePicker.add(new Option('Case '+(i+1)+(row.Label?' · '+row.Label:''),String(i)));
  }
  if(item.repeatBy)header.append(casePicker);
  header.append(section);
  let serial=0;
  async function show(){
    const request=++serial;
    section.hidden=true;
    nav.replaceChildren();
    content.textContent='Loading transformed data…';
    if(!casePicker.options.length){content.textContent='No matching cases.';return}
    try{
      const groups=await load(cases[casePicker.selectedIndex].id,controller.signal);
      if(request!==serial)return;
      section.replaceChildren();
      for(const name of Object.keys(groups))section.add(new Option(name,name));
      section.hidden=section.options.length<2;
      section.onchange=()=>browse(groups[section.value],nav,content);
      section.onchange();
    }catch(error){
      if(request===serial)content.textContent=error.message.trim().split('\n').pop();
    }
  }
  casePicker.onchange=show;
  show();
  return {close(){serial++;controller.abort();pane.remove()}};
}
