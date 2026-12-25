import {geometryParameters} from '@fullmeta/geometry'
// Only 3D documents import the Three.js bundle. All GPU resources belong to
// the current figure. The publication SVG never contains executable content.
const NS='http://www.w3.org/2000/svg'
function release(scene){
 const resources=new Set()
 scene.traverse(o=>{
  if(o.geometry)resources.add(o.geometry)
  if(o.shadow)resources.add(o.shadow)
  for(const mat of [].concat(o.material||[])){
   resources.add(mat)
   for(const v of Object.values(mat))if(v?.isTexture)resources.add(v)
  }
 })
 for(const r of resources){r.dispose();r.source?.data?.close?.()}
}

async function loadModel(T,folder,path,signal){
 if(!/\.glb$/i.test(path)||path.split('/').some(s=>!s||s==='.'||s==='..'||/[\\:?#]/.test(s)))
  throw Error('Choose a GLB file inside the task folder.')
 const response=await fetch('/api/kernel/artifact?path='+encodeURIComponent(folder+'/'+path),{signal,cache:'no-store'})
 if(!response.ok)throw Error('Cannot load '+path+' ('+response.status+').')
 const bytes=await response.arrayBuffer()
 if(new DataView(bytes).getUint32(0,true)!==0x46546c67)throw Error('Invalid GLB file')
 const manager=new T.LoadingManager()
 manager.setURLModifier(url=>{
  if(!/^(blob:|data:)/.test(url))throw Error('Use a self-contained GLB with embedded textures.')
  return url
 })
 const gltf=await new T.GLTFLoader(manager).parseAsync(bytes,'')
 return gltf.scene
}

function viewport(spec,changed){
 const abort=new AbortController()
 const {signal}=abort
 const canvas=document.createElement('canvas')
 canvas.style.cssText='width:100%;height:100%;display:block;cursor:grab;touch-action:none'
 canvas.title='Drag to orbit · Right drag to pan · Wheel to zoom · Double-click to reset'
 for(const type of ['pointerdown','click','contextmenu','wheel'])canvas.addEventListener(type,e=>e.stopPropagation())
 let geometry,renderer,scene,camera,controls,resize,initial,stored='',aspect,span,disposeControls
 function dispose(){
  abort.abort();resize?.disconnect();disposeControls?.()
  if(scene)release(scene)
  if(renderer){renderer.dispose();renderer.forceContextLoss()}
  canvas.remove()
 }
 function draw(w,h){
  if(!renderer||signal.aborted||!w||!h)return
  aspect=w/h
  if(camera.isOrthographicCamera){
   const half=span*Math.max(1,1/aspect)
   Object.assign(camera,{left:-half*aspect,right:half*aspect,top:half,bottom:-half})
  }else camera.aspect=aspect
  camera.updateProjectionMatrix()
  renderer.setSize(w,h,false)
  renderer.render(scene,camera)
 }
 function screen(){
  const r=canvas.getBoundingClientRect(),scale=Math.min(2,Math.max(1.75,window.devicePixelRatio||1),2048/Math.max(r.width,r.height))
  draw(Math.round(r.width*scale),Math.round(r.height*scale))
 }
 function capture(w,h){
  if(!renderer||signal.aborted||renderer.getContext().isContextLost())throw Error('3D view unavailable. Refresh the task.')
  if(w*h>40000000||Math.max(w,h)>Math.min(14000,renderer.capabilities.maxTextureSize))throw Error('Reduce the 3D panel dimensions or export DPI.')
  try{draw(w,h);return canvas.toDataURL('image/png')}finally{screen()}
 }
 function pose(){return [...camera.position.toArray(),...controls.target.toArray(),camera.zoom]}
 function setPose(value){
  if(!initial||stored===value)return
  const v=value?JSON.parse(value):initial
  if(!Array.isArray(v)||v.length!==7||!v.every(Number.isFinite)||v[6]<=0)throw Error('Invalid 3D camera')
  camera.position.fromArray(v);controls.target.fromArray(v,3);camera.zoom=v[6]
  stored=value;controls.update();screen()
 }
 async function init(){
  const T=await import('./vendor/three.js')
  if(signal.aborted)return
  scene=new T.Scene()

  if(spec.path){
   const model=await loadModel(T,spec.folder,spec.path,signal)
   if(signal.aborted){release(model);return}
   scene.add(model)
   geometry=geometryParameters(model)
  }
  const bounds=new T.Box3().setFromObject(scene)
  if(bounds.isEmpty())throw Error('Choose a GLB file for this 3D panel.')
  const center=bounds.getCenter(new T.Vector3()),size=bounds.getSize(new T.Vector3())
  const radius=Math.max(size.length()/2,1e-5)
  span=radius*1.045
  camera=spec.projection==='Perspective'?new T.PerspectiveCamera(35,1,radius/1000,100*radius):new T.OrthographicCamera(-1,1,1,-1,radius/1000,100*radius)
  camera.position.set(1,.7,1.35).normalize().multiplyScalar(radius*4).add(center)
  const key=new T.DirectionalLight(0xffffff,2.1)
  key.position.set(-3,6,4)
  scene.add(key,new T.HemisphereLight(0xffffff,0xc5d0e1,1.8))
  renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true,preserveDrawingBuffer:true})
  controls=new T.OrbitControls(camera,canvas)
  controls.target.copy(center);controls.minDistance=radius*.01;controls.maxDistance=radius*40
  controls.minZoom=.05;controls.maxZoom=100
  controls.update();initial=pose()
  let start
  const end=()=>{
   const now=JSON.stringify(pose().map(v=>+v.toPrecision(12)))
   if(now!==start&&now!==stored){stored=now;changed(now)}
  }
  controls.addEventListener('start',()=>{start=JSON.stringify(pose().map(v=>+v.toPrecision(12)))})
  controls.addEventListener('change',screen)
  controls.addEventListener('end',end)
  canvas.ondblclick=e=>{e.stopPropagation();setPose('');changed('')}
  disposeControls=()=>{controls.dispose();canvas.ondblclick=null}
  resize=new ResizeObserver(screen);resize.observe(canvas)
  screen()
 }
 return {canvas,dispose,capture,setPose,ready:init(),get geometry(){return geometry},
  update(variables){if(geometry){geometry.apply(variables);screen()}}}
}

export function createViews(folder,onChange,message,onReady){
 const views=new Map()
 let revision=0
 function clear(){
  revision++
  for(const view of views.values())view.dispose()
  views.clear()
 }
 function mount(svg,panels,savedText,variables){
  const version=++revision,keep=new Set()
  for(const p of panels){
   const {id,path,projection,rect,pose}=p
   const spec={folder:folder(),path,projection}
   const key=JSON.stringify(spec)
   let view=views.get(id)
   if(view?.key!==key){
    view?.dispose()
    view=viewport(spec,value=>onChange(id,value))
    view.key=key;view.path=path;views.set(id,view)
   }
   keep.add(id)
   const surface=document.createElementNS(NS,'foreignObject')
   for(const [i,k] of ['x','y','width','height'].entries())surface.setAttribute(k,rect[i])
   surface.append(view.canvas)
   svg.querySelector('#'+p.slot).append(surface)
   view.canvas.setAttribute('aria-label','3D view · '+p.name)
   view.canvas.dataset.ready='loading'
   view.ready.then(()=>{
    if(version!==revision)return
    view.setPose(pose)
    view.update(variables)
    if(!view.announced&&view.geometry){view.announced=true;onReady(id)}
    view.canvas.dataset.ready='yes'
   }).catch(e=>{
    if(version!==revision)return
    view.dispose();views.delete(id)
    const fallback=savedText&&new DOMParser().parseFromString(savedText,'image/svg+xml')
     .getElementById(p.slot)?.querySelector('image')?.getAttribute('href')
    if(fallback?.startsWith('data:image/png;base64,')){
     const img=document.createElementNS(NS,'image')
     for(const k of ['x','y','width','height'])img.setAttribute(k,surface.getAttribute(k))
     img.setAttribute('href',fallback);surface.replaceWith(img)
    }
    message('3D: '+e.message+(fallback?' Showing the saved image.':''))
   })
  }
  for(const [id,v] of views)if(!keep.has(id)){v.dispose();views.delete(id)}
 }
 async function snapshot({svg,panels3d},dpi){
  const version=revision
  for(const p of panels3d){
   const view=views.get(p.id)
   if(!view)throw Error('Refresh the 3D panel before exporting.')
   await view.ready
   if(version!==revision)throw Error('Figure changed. Please export again.')
   const image=document.createElementNS(NS,'image')
   const [x,y,w,h]=p.rect
   for(const [k,v] of Object.entries({x,y,width:w,height:h,preserveAspectRatio:'none'}))image.setAttribute(k,v)
   image.setAttribute('href',view.capture(Math.max(1,Math.round(w*dpi/72)),Math.max(1,Math.round(h*dpi/72))))
   svg.querySelector('#'+p.slot).replaceChildren(image)
  }
  return svg
 }
 function parameters(id){return views.get(id)?.geometry?.parameters}
 function validate(model){
  for(const panel of model.panels){
   const v=views.get(panel.id)
   if(v&&panel.panelType==='3D'&&panel.glbFile===v.path)v.geometry?.values(model.variables)
  }
 }
 return {mount,snapshot,clear,parameters,validate}
}
