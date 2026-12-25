export const shapes=['drawingGroup','rectangle','circle','polygon','text','arrow','image']
export function inside(l,g,rows){
 const seen=new Set()
 while(l?.parentGroup&&!seen.has(l.id)){
  if(l.parentGroup===g.id)return true
  seen.add(l.id);l=rows.find(r=>r.id===l.parentGroup)
 }
 return false
}
const number=v=>{if(v==null||String(v).trim()===''||!Number.isFinite(+v))throw Error('Use literal coordinates to move drawings. Expressions remain linked.');return +v}
const vec=v=>String(v).replace(/^\s*\[|\]\s*$/g,'').split(',').map(number)
const fmt=v=>String(+v.toFixed(8))
const str=a=>a.length===1?fmt(a[0]):'['+a.map(fmt).join(',')+']'
export function origin(o,rows){
 let s=1,x=0,y=0
 const seen=new Set()
 while(o.parentGroup){
  o=rows.find(r=>r.id===o.parentGroup)
  if(!o||seen.has(o.id))throw Error('Invalid group')
  seen.add(o.id)
  x=x*o.scale+number(o.x);y=y*o.scale+number(o.y);s*=o.scale
 }
 return {x,y,s}
}
function shift(o,dx,dy,i=-1){
 for(const [k,d] of [['x',dx],['y',dy]])o[k]=str(vec(o[k]).map((v,j)=>v+(i<0||i===j?d:0)))
}
export function reparent(o,parent,rows,size){
 const a=origin(o,rows)
 o.parentGroup=parent
 const b=origin(o,rows),q=a.s/b.s
 for(const k of ['x','y'])o[k]=str(vec(o[k]).map(v=>(v*a.s+a[k]-b[k])/b.s))
 if(q===1)return
 for(const k of ['boxWidth','boxHeight','inset','radius','scale','width'])if(k in o)o[k]*=q
 if('fontSize' in o)o.fontSize=(o.fontSize||size)*q
 if(o.kind==='circle')o.z=fmt(number(o.z)*q)
}
export function organise(doc,ids,op,uid){
 const rows=doc.layers,sel=rows.filter(o=>ids.has(o.id))
 if(!sel.length||sel.some(o=>!shapes.includes(o.kind)||o.panel==='page'||o.panel!==sel[0].panel||o.parentGroup!==sel[0].parentGroup&&!!(o.parentGroup||sel[0].parentGroup)))throw Error('Select drawings with a common parent')
 const first=sel[0],parent=first.parentGroup||''
 if(op==='Group'){
  const g={id:uid,name:'Group '+(rows.filter(l=>l.kind==='drawingGroup').length+1),panel:first.panel,parentGroup:parent,kind:'drawingGroup',visible:true,x:'0',y:'0',scale:1}
  rows.splice(rows.indexOf(first),0,g);sel.forEach(o=>o.parentGroup=uid);return uid
 }
 if(op==='Ungroup'){
  if(sel.length!==1||first.kind!=='drawingGroup')throw Error('Select one drawing group')
  for(const o of rows.filter(o=>o.parentGroup===first.id))reparent(o,parent,rows,doc.page[0].fontSize)
  rows.splice(rows.indexOf(first),1);return null
 }
 if(op==='Front'||op==='Back'){
  const block=rows.filter(o=>sel.some(g=>o===g||inside(o,g,rows)))
  const rest=rows.filter(o=>!block.includes(o))
  doc.layers=op==='Front'?[...rest,...block]:[...block,...rest];return first.id
 }
 if(sel.length<2)throw Error('Select at least two drawings')
 if(op.startsWith('Match')){
  const k=op==='Match width'?'boxWidth':'boxHeight'
  if(sel.some(o=>!(k in o)))throw Error('Choose rectangles or images')
  sel.forEach(o=>o[k]=first[k]);return first.id
 }
 const axis=['Left','Right','Centre X','Space X'].includes(op)?'x':'y'
 function box(o){
  if(o.kind==='drawingGroup'){
   const parts=rows.filter(l=>l.parentGroup===o.id).map(box).flat().map(v=>number(o[axis])+o.scale*v)
   if(!parts.length)throw Error('Group is empty')
   return [Math.min(...parts),Math.max(...parts)]
  }
  const values=vec(o[axis]),r=o.kind==='circle'?number(o.z):0
  return [Math.min(...values)-r,Math.max(...values)+r+(o[axis==='x'?'boxWidth':'boxHeight']||0)]
 }
 const a=sel.map(o=>{const [lo,hi]=box(o);return {o,lo,hi,mid:(lo+hi)/2}})
 const attr=['Left','Bottom'].includes(op)?'lo':['Right','Top'].includes(op)?'hi':'mid'
 const dist=op.startsWith('Space')
 if(dist)a.sort((a,b)=>a.mid-b.mid)
 a.forEach((v,i)=>{const d=dist?a[0].mid+i*(a.at(-1).mid-a[0].mid)/(a.length-1)-v.mid:a[0][attr]-v[attr];shift(v.o,axis==='x'?d:0,axis==='y'?d:0)})
 return first.id
}
export function handles(svg,m,o,pv,change,notify,snap){
 if(!o||!shapes.includes(o.kind)||!pv.boxes?.[o.panel]||!o.visible)return
 let src=m.layers,at=src.indexOf(o),panel=m.panels.find(p=>p.symbol===o.panel)
 if(at<0||panel.logX||panel.logY)return
 const [rect,xlim,ylim]=pv.boxes[o.panel], [x0,y0,w,h]=rect
 const ax=w/(xlim[1]-xlim[0]),ay=-h/(ylim[1]-ylim[0])
 let org,X,Y
 try{org=origin(o,src);X=vec(o.x);Y=vec(o.y)}catch{return}
 const px=x=>x0+ax*(org.x+x*org.s-xlim[0]),py=y=>y0+h+ay*(org.y+y*org.s-ylim[0])
 function shape(tag,attrs){
  const el=document.createElementNS(svg.namespaceURI,tag)
  for(const [k,v] of Object.entries({class:'psguide',stroke:'#f08b1e','stroke-width':.9,fill:'none',...attrs}))el.setAttribute(k,v)
  svg.append(el);return el
 }
 const anchors=[]
 if(snap)for(const r of src)if(r.panel===o.panel&&r!==o&&!inside(r,o,src)&&r.visible&&shapes.includes(r.kind)){
  try{const a=origin(r,src);for(const t of [0,.5,1])anchors.push([((number(r.x)+t*(r.boxWidth||0))*a.s+a.x-org.x)/org.s,((number(r.y)+t*(r.boxHeight||0))*a.s+a.y-org.y)/org.s])}catch{}
 }
 function drag(el,mode,i=0){
  el.style.cssText='cursor:'+(mode==='size'?'ne-resize':'move')+';touch-action:none;pointer-events:all'
  el.onpointerdown=e=>{
   e.preventDefault();e.stopPropagation();el.setPointerCapture(e.pointerId)
   const mat=svg.getScreenCTM().inverse(),start=new DOMPoint(e.clientX,e.clientY).matrixTransform(mat)
   let last
   const guides=[]
   const clearGuides=()=>{while(guides.length)guides.pop().remove()}
   el.onpointermove=q=>{
    clearGuides();let pt=new DOMPoint(q.clientX,q.clientY).matrixTransform(mat)
    let dx=(pt.x-start.x)/(org.s*ax),dy=(pt.y-start.y)/(org.s*ay)
    if(q.shiftKey){if(Math.abs(dx)>Math.abs(dy))dy=0;else dx=0}
    if(snap&&!q.shiftKey&&!q.altKey&&mode!=='size'){
     const match=(k,v,w,a)=>{
      const candidates=[0,.5,1].flatMap(t=>anchors.map(p=>({delta:p[k]-v-t*w,at:p[k]})))
      return candidates.filter(o=>Math.abs(o.delta*a*org.s)<3).sort((a,b)=>Math.abs(a.delta)-Math.abs(b.delta))[0]
     }
     const mx=match(0,X[i]+dx,o.boxWidth||0,ax),my=match(1,Y[i]+dy,o.boxHeight||0,ay)
     const guide=(x1,y1,x2,y2)=>guides.push(shape('line',{x1,y1,x2,y2,stroke:'#00a2bc','stroke-dasharray':'2 2','pointer-events':'none'}))
     if(mx){dx+=mx.delta;guide(px(mx.at),y0,px(mx.at),y0+h)}
     if(my){dy+=my.delta;guide(x0,py(my.at),x0+w,py(my.at))}
    }
    last=structuredClone(m);const row=last.layers[at]
    if(mode==='size'){
     row.boxWidth=Math.max(.00001,o.boxWidth+dx);row.boxHeight=Math.max(.00001,o.boxHeight+dy)
     for(const key of ['inset','radius'])if(key in row)row[key]=Math.min(row[key],row.boxHeight/2,row.boxWidth/2)
    }else shift(row,dx,dy,mode==='point'?i:-1)
    el.setAttribute('transform','translate('+[dx*org.s*ax,dy*org.s*ay].join(' ')+')')
   }
   el.onpointercancel=()=>{clearGuides();el.onpointermove=null;el.removeAttribute('transform')}
   el.onpointerup=()=>{clearGuides();el.onpointermove=null;if(last)change(last)}
  }
 }
 const artists=src.flatMap((r,i)=>r===o||inside(r,o,src)?[...svg.querySelectorAll('[id^="psL'+i+'s"]')]:[]).map(a=>a.getBBox())
 if(artists.length){
  const x=Math.min(...artists.map(b=>b.x)),y=Math.min(...artists.map(b=>b.y))
  const r=shape('rect',{x:x-1,y:y-1,width:Math.max(...artists.map(b=>b.x+b.width))-x+2,height:Math.max(...artists.map(b=>b.y+b.height))-y+2,'stroke-dasharray':'3 2'})
  drag(r,'move')
 }
 if(X.length===Y.length&&X.length<=120)X.forEach((x,i)=>drag(shape('circle',{cx:px(x),cy:py(Y[i]),r:3,fill:'#fff'}),X.length>1?'point':'move',i))
 if(o.boxWidth)drag(shape('rect',{x:px(X[0]+o.boxWidth)-3,y:py(Y[0]+o.boxHeight)-3,width:6,height:6,fill:'#ffcf67'}),'size')
}

