import {inside} from './drawings.js'
const uid=()=>crypto.randomUUID()
const fields=['contentRef','x','y','z','quantity','expression','sweep','coordinate','condition','domain','levels','extent','range','ticks','dimensions','projection','xExpr','yExpr','cells','samples','xlim','ylim','xticks','yticks']
const replace=(v,map)=>typeof v==='string'?v.replace(/'[^']*'|"[^"]*"|[a-zA-Z_]\w*/g,t=>map.get(t)??t):v
const refs=['curveRef','otherRef','parentGroup','fromBox','toBox','relativeBox','pinTo']
function relink(l,ids){
 for(const k of refs)if(ids.has(l[k]))l[k]=ids.get(l[k])
}
function rewrite(l,map){
 if(map.has(l.dataset))l.dataset=map.get(l.dataset)
 for(const k of fields)if(k in l)l[k]=replace(l[k],map)
}
function fresh(doc,s){
 const used=new Set(Object.values(doc).flat().map(o=>o.symbol))
 let n=2;while(used.has(s+n))n++
 return s+n
}
export function duplicate(doc,o,cp,opt={}){
 const group=o.kind==='drawingGroup',rows=doc.layers
 const {from,to,keep=[true,true,true,true,true,true,false,true],linked=false}=opt||{}
 const changed=from&&to&&from!==to
 const ids=new Map([[o.id,cp.id]]),map=new Map()
 const candidates=rows.filter(l=>group?inside(l,o,rows):l.panel===o.symbol||l.attachTo===o.symbol)
 const src=candidates.filter(l=>keep[2]||!['text','arrow','connector','callout'].includes(l.kind))
 const parts=group?[]:doc.decorations.filter(d=>d.kind==='legend'&&d.panel===o.symbol||d.kind==='bar'&&d.attachTo===o.symbol&&keep[6])
 if(changed){
  const a=doc.datasets.find(d=>d.symbol===from),b=doc.datasets.find(d=>d.symbol===to)
  if(!a||!b||a.kind!==b.kind)throw Error('Choose datasets of the same type')
  const needed=new Set(),pool=[...doc.evaluations,...doc.variables]
  const scan=l=>{
   for(const v of pool)if(!needed.has(v)&&fields.some(k=>replace(l[k],new Map([[v.symbol,'@']]))!==l[k])){
    needed.add(v);scan(v)
   }
  }
  src.forEach(scan);scan(o)
  const depends=new Set([from])
  for(let i=0;i<=pool.length;i++)for(const v of needed)
   if(depends.has(v.dataset)||fields.some(k=>replace(v[k],new Map([...depends].map(s=>[s,'@'])))!==v[k]))depends.add(v.symbol)
  map.set(from,to)
  const copies=[]
  for(const v of needed)if(depends.has(v.symbol)){
   const key=doc.evaluations.includes(v)?'evaluations':'variables'
   if(!keep[key==='evaluations'?3:4])throw Error('Rebind '+v.name+' to avoid showing a result for the original dataset.')
   const copy={...v,id:uid(),name:v.name+' / '+b.name,symbol:fresh(doc,v.symbol)}
   map.set(v.symbol,copy.symbol);doc[key].push(copy);copies.push(copy)
  }
  copies.forEach(v=>rewrite(v,map))
  rewrite(cp,map)
  const columns=d=>[...JSON.parse(d.quantities||'[]'),...JSON.parse(doc.definitions.find(x=>x.symbol===d.definition)?.quantities||'[]')].map(r=>r[0])
  const missing=columns(a).filter(x=>!columns(b).includes(x))
  for(const name of missing)if([...src,...copies].some(l=>fields.some(k=>replace(l[k],new Map([[name,'@']]))!==l[k])))throw Error('Missing quantity on destination: '+name)
 }
 if(!keep[0])Object.assign(cp,{xlim:'',ylim:'',xticks:'',yticks:'',xlabel:'',ylabel:'',xticklabels:'',yticklabels:''})
 const shared=new Map()
 function cloneRef(v,key,store){
  if(!v[key])return
  const old=v[key]
  if(!shared.has(key+old)){
   const r=store.find(d=>d.symbol===old)
   if(!r)throw Error('Missing shared definition '+old)
   const symbol=fresh(doc,old)
   store.push({...structuredClone(r),id:uid(),name:r.name+' copy',symbol})
   shared.set(key+old,symbol)
  }
  v[key]=shared.get(key+old)
 }
 if(linked){cp.instanceOf=o.id;cp.bindings=[...map];delete cp.componentName}
 for(const l of [...src,...parts])ids.set(l.id,uid())
 for(const l of [...src,...parts]){
  const v={...l,id:ids.get(l.id),name:l.name+' copy'}
  if(!group&&v.panel===o.symbol)v.panel=cp.symbol
  if(!group&&v.attachTo===o.symbol)v.attachTo=cp.symbol
  relink(v,ids);rewrite(v,map)
  if(!keep[1])delete v.scaleRef
  else if(!keep[5])cloneRef(v,'scaleRef',doc.decorations)
  if(!keep[7]){cloneRef(v,'styleRef',doc.styles);cloneRef(v,'appearance',doc.styles)}
  if(linked){v.originId=l.id;v.instanceRoot=cp.id}
  else {delete v.originId;delete v.instanceRoot}
  if(v.kind==='bar'&&!v.scaleRef)continue
  if(parts.includes(l))doc.decorations.push(v)
  else rows.push(v)
 }
 if(group)rows.push(cp)
}
export const visual=['width','color','fill','style','fontSize','bold','textColor','radius','inset','marker','size','opacity','align','valign']
export function sync(doc){
 for(const item of doc.evaluations||[]){
  const ds=doc.datasets.find(d=>d.symbol===item.dataset)
  if(ds?.kind==='selection'){item.quantity='selected';item.domain='';item.unit=ds.unit}
 }
 const list=[...doc.panels,...doc.layers,...doc.decorations],byId=new Map(list.map(o=>[o.id,o]))
 for(const v of list){
  if(v.appearance&&!doc.styles.some(s=>s.symbol===v.appearance))throw Error('Detach the appearance style before deleting it.')
  const id=v.instanceOf||v.originId
  if(!id)continue
  const src=byId.get(id)
  if(!src)throw Error('Detach instances before removing their source.')
  for(const k of [...visual,'levels','palette','appearance','overrides','frame','grid','background','lineWidth','boxWidth','boxHeight','equal','scaleRef','styleRef','interpolation','samples']){
   if(k in src)v[k]=structuredClone(src[k])
   else delete v[k]
  }
  if(v.originId&&v.parentGroup)for(const k of ['x','y','scale'])if(k in src)v[k]=src[k]
 }
}
export function detach(doc,id){
 for(const v of [...doc.layers,...doc.panels,...doc.decorations])if(v.instanceRoot===id||v.id===id){
  delete v.bindings;delete v.instanceRoot;delete v.instanceOf;delete v.originId;delete v.componentName
 }
}

export function propagate(doc,previous,approve){
 const sources=[...doc.layers,...doc.panels],prior=[...previous.panels,...previous.layers]
 const plans=[]
 for(const instance of sources.filter(v=>v.instanceOf)){
  const src=sources.find(v=>v.id===instance.instanceOf),old=prior.find(v=>v.id===instance.instanceOf)
  if(!src||!old||!prior.some(v=>v.id===instance.id))continue
  const members=(m,s)=>[...m.layers,...m.decorations].filter(v=>s.kind==='drawingGroup'?inside(v,s,m.layers):v.panel===s.symbol||v.attachTo===s.symbol)
  const before=members(previous,old),after=members(doc,src)
  const added=after.filter(v=>!before.some(x=>x.id===v.id))
  const removed=before.filter(v=>!after.some(x=>x.id===v.id))
  if(added.length||removed.length)plans.push({src,instance,added,removed})
 }
 if(!plans.length)return
 if(!approve(plans.map(({instance,added,removed})=>instance.name+'  +'+added.length+' / −'+removed.length).join('\n')))throw Error('Component change cancelled')
 for(const {instance,src,added,removed} of plans){
  const refs=new Map([[src.id,instance.id]])
  for(const v of [...doc.layers,...doc.decorations])if(v.instanceRoot===instance.id)refs.set(v.originId,v.id)
  for(const v of added)refs.set(v.id,uid())
  for(const v of added){
   const copy={...structuredClone(v),name:v.name+' / '+instance.name,id:refs.get(v.id),originId:v.id,instanceRoot:instance.id}
   if(!src.kind){
    if(copy.panel===src.symbol)copy.panel=instance.symbol
    if(copy.attachTo===src.symbol)copy.attachTo=instance.symbol
   }
   rewrite(copy,new Map(instance.bindings||[]));relink(copy,refs)
   const arr=doc.layers.includes(v)?doc.layers:doc.decorations
   arr.push(copy)
  }
  for(const arr of [doc.layers,doc.decorations])for(let i=arr.length-1;i>=0;i--)if(arr[i].instanceRoot===instance.id&&removed.some(v=>v.id===arr[i].originId))arr.splice(i,1)
 }
}
