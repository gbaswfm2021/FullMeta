import {prepareInstances} from './scene-instances.js';
// Fingerprint scientific inputs independently of page layout and appearance.
// IDs associate each primitive with its samples even when layers are reordered.
const curves = ['line','points','step','bars'];
const rasters = ['field','map'];
const drawings = ['drawingGroup','polygon','arrow','text','circle','rectangle','vertical','horizontal'];
const dependencies = ['dataset','x','y','z','first','last','transform','wrap','coordinate','domain',
  'rowKey','rowValues','cells','extent','samples','mirror','sweep','cases','styleRef'];
const pick = (o,keys) => Object.fromEntries(keys.map(k=>[k,o[k] || '']));
export function inputs(m) {
  return {
    ...pick(m,['sources','datasets','variables','definitions','evaluations','styles']),
    page:pick(m.page[0],['styleFile','caseTables']),
  };
}
export function dataKey(layer) {
  if(layer.kind==='image') return JSON.stringify(pick(layer,['path','imageCrop','indexed']));
  return JSON.stringify({...pick(layer,dependencies),first:layer.first||1});
}
export function numbers(value, length) {
  const fields=String(value).trim().replace(/^\[|\]$/g,'').trim();
  const result=fields ? fields.split(',').map(s=>s.trim() ? Number(s) : NaN) : [];
  if((length!=null && result.length!==length) || !result.every(Number.isFinite))
    throw Error('Numeric coordinates required. Render expressions on the server.');
  return result;
}
async function unpackGrid(record){
  if(typeof DecompressionStream==='undefined') return null;
  const [h,w]=record.shape, count=h*w;
  if(!Number.isSafeInteger(count)||count<1||count>2000000)throw Error('Invalid preview grid');
  const data=Uint8Array.from(atob(record.grid),c=>c.charCodeAt(0));
  const stream=new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'));
  const bytes=new Uint8Array(await new Response(stream).arrayBuffer());
  if(bytes.length!==4*count)throw Error('Incomplete preview grid');
  const values=new Float32Array(count), raw=new Uint8Array(values.buffer);
  for(let i=0;i<4;i++)for(let j=0;j<count;j++)raw[j*4+i]=bytes[i*count+j];
  return values;
}

export async function prepareScene(result, model, fingerprint) {
  if(result.instances)return prepareInstances(result,model,fingerprint,inputs,unpackGrid);
  if(!result.prepared || model.panels.some(p=>p.repeatBy || p.equal)) return null;
  const key=fingerprint(inputs(model));
  const sources=new Map();
  for(const [i,layer] of model.layers.entries()) {
    const record=result.prepared[layer.id];
    if(record?.points || record?.grid || record?.png) {
      const values=record.grid ? await unpackGrid(record) : null;
      sources.set(dataKey(layer),{...record,values,palettes:result.palettes,probe:result.probes[i+'s0']});
    }
  }
  const original=structuredClone(result.boxes);
  return {
    original,
    get(layer){return drawings.includes(layer.kind)?null:sources.get(dataKey(layer))},
    matches(next){
      if(fingerprint(inputs(next))!==key || next.panels.some(p=>p.repeatBy || p.equal)) return false;
      return next.layers.every(l=>{
        if(l.visible===false) return true;
        if(l.repeatBy || l.rowSeries || l.annotation || l.contentRef || l.styleRef || l.sweep || l.pinTo || l.relativeBox) return false;
        if(drawings.includes(l.kind)) return !l.z || l.kind==='circle';
        const data=sources.get(dataKey(l));
        return !!(l.kind==='image' && data?.png || curves.includes(l.kind) && data?.points || rasters.includes(l.kind) && data?.values);
      });
    }
  };
}

// Cache only the latest raster per grid; moving labels or panels never
// re-interpolates the mesh or converts the field to pixels a second time.
const bitmaps=new WeakMap();
export function palette(scale, data) {
  const name=scale.palette || data.palette;
  if(Object.hasOwn(data.palettes||{},name))return data.palettes[name];
  if(name.includes(',')){
    const stops=name.split(',').map(color=>{
      color=color.trim().replace(/^#([a-f0-9])([a-f0-9])([a-f0-9])$/i,'#$1$1$2$2$3$3');
      if(!/^#[a-f0-9]{6}$/i.test(color.trim())) throw Error('Use six-digit palette colours');
      return color.trim().slice(1).match(/../g).map(s=>parseInt(s,16));
    });
    return Array.from({length:256},(_,i)=>{
      const pos=i*(stops.length-1)/255, j=Math.min(stops.length-2,Math.floor(pos));
      return stops[j].map((v,k)=>Math.round(v+(stops[j+1][k]-v)*(pos-j)));
    });
  }
  if(name===data.palette) return data.rgba;
  if(name==='gray') return Array.from({length:256},(_,i)=>[i,i,i]);
  throw Error('Palette requires server preparation');
}
export function raster(scale,data) {
  const key=JSON.stringify([scale.palette,scale.range]);
  const cached=bitmaps.get(data);
  if(cached?.key===key) return cached;
  const colors=palette(scale,data);
  const [lo,hi]=scale.range ? numbers(scale.range,2) : data.limits;
  if(!(hi>lo)) throw Error('Colour maximum must exceed minimum');
  const [h,w]=data.shape;
  const canvas=document.createElement('canvas');
  canvas.width=w;canvas.height=h;
  const context=canvas.getContext('2d'), pixels=context.createImageData(w,h);
  const values=data.values;
  if(values.length!==w*h) throw Error('Incomplete field grid');
  for(let row=0;row<h;row++) for(let col=0;col<w;col++){
    const value=values[row*w+col];
    if(!Number.isFinite(value)) continue;
    const index=Math.max(0,Math.min(255,Math.floor(256*(value-lo)/(hi-lo))));
    const color=colors[index], at=((h-row-1)*w+col)*4;
    pixels.data[at]=color[0];pixels.data[at+1]=color[1];pixels.data[at+2]=color[2];pixels.data[at+3]=255;
  }
  context.putImageData(pixels,0,0);
  const image={key,values,lo,hi,colors,url:canvas.toDataURL()};
  bitmaps.set(data,image);
  return image;
}
