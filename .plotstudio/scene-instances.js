// A template can have many case rows, each with multiple series. Keep the
// resolved data and references, and replay edits from its single editor row.
const groups=['panels','layers','decorations'];
const visual=new Set(('cell rs cs panelType glbFile projection3d camera3d name title xlabel ylabel grid background frame rect legend legendSize legendFrame columns anchor label color fill textColor fontSize bold monospace align valign marker width size style opacity radius inset boxWidth boxHeight visible usePublication inheritLine scale x y dx dy anchorPoint labelX labelY range palette ticks colorbar orientation interpolation startSide endSide startX startY endX endY route equal logX logY xlim ylim xticks yticks xticklabels yticklabels').split(' '));
function structure(model){
  return groups.map(k=>model[k].map(o=>{
    const drawing=['rectangle','circle','text','polygon','arrow','image','drawingGroup','vertical'].includes(o.kind);
    return Object.fromEntries(Object.entries(o).filter(([key,v])=>
      (!visual.has(key)||(!drawing && (key==='x'||key==='y'))) && v!=='' && v!=null && v!==false));
  }));
}
export async function prepareInstances(result,model,fingerprint,inputs,unpackGrid){
  const source=result.instances;
  const key=m=>fingerprint([inputs(m),structure(m)]);
  const initial=key(model);
  const records=new Map();
  for(const [id,r] of Object.entries(result.prepared)){
    const values=r.grid?await unpackGrid(r):null;
    if(r.grid&&!values)return null;
    records.set(id,{...r,values,palettes:result.palettes,probe:result.probes[id]});
  }
  for(const layer of source.layers){
    const r=records.get(layer._key);
    if(['map','field'].includes(layer.kind)&&!r?.values)return null;
    if(layer.kind==='connector' && [layer.fromBox,layer.toBox].some(id=>
      !['circle','text','polygon','image','rectangle'].includes(source.layers.find(o=>o.id===id)?.kind)))return null;
  }
  return {
    original:structuredClone(result.boxes),
    get(l){return records.get(l._key)},
    matches(next){
      return key(next)===initial &&
        groups.every(k=>next[k].every((o,i)=>o.visible===false||model[k][i].visible!==false));
    },
    project(next){
      const out={...next};
      for(const k of groups){
        out[k]=source[k].map((instance,i)=>{
          const index=instance._prototype??i;
          const before=model[k][index],after=next[k][index];
          const o={...instance,_prototype:index};
          const record=records.get(o._key);
          for(const prop of ['x','y','z','label'])if(record?.[prop]!=null)o[prop]=record[prop];
          for(const prop of visual){
            if(before[prop]===after[prop])continue;
            let v=after[prop];
            if(typeof v==='string' && before.repeatBy){
              const row=model.page[0].caseTables[before.repeatBy][o._caseIndex];
              v=v.replace(/\{\{(\w+)\}\}/g,(_,name)=>name==='index'?o._caseIndex:row[name]);
            }
            o[prop]=v;
          }
          if(o.sampleAnchor && o.placementMode==='Data'){
            o.x=[o.labelX,o.x[1]];
            o.y=[o.labelY,o.y[1]];
          }
          return o;
        });
      }
      return out;
    }
  };
}

export function linkInstances(svg,m){
  const used=new Set();
  for(const el of svg.querySelectorAll('[id]')){
    const match=/^ps([PLDXYT])(\d+)(s0a0)?$/.exec(el.id);
    if(!match)continue;
    const [,type,i]=match;
    const o=m[type==='L'?'layers':type==='D'?'decorations':'panels'][i];
    const base='ps'+type+o._prototype+(type==='L'?'s'+(o._series||0)+'a0':'');
    el.dataset.rendered=o._rendered??i;
    el.id=used.has(base)?base+'-case'+i:base;
    used.add(base);
  }
}

// Route in panel coordinates so moving an endpoint or its group moves the line.
export function route(l,rows,origin,numbers){
  function bounds(o){
    if(!o||o.visible===false)return null;
    const t=origin(o,rows);
    const x=numbers(o.x).map(x=>t.x+t.s*x),y=numbers(o.y).map(y=>t.y+t.s*y);
    const r=o.kind==='circle'?t.s*Number(o.z):0;
    return [Math.min(...x)-r,Math.min(...y)-r,Math.max(...x)+r+t.s*(o.boxWidth||0),Math.max(...y)+r+t.s*(o.boxHeight||0)];
  }
  function point([x,y,u,v],side){
    return [side==='Left'?x:side==='Right'?u:(x+u)/2,side==='Bottom'?y:side==='Top'?v:(y+v)/2];
  }
  const boxes=[l.fromBox,l.toBox].map(id=>bounds(rows.find(o=>o.id===id)));
  if(boxes.includes(null))return null;
  const [p,q]=boxes.map(b=>point(b));
  const dx=q[0]-p[0],dy=q[1]-p[1],horizontal=Math.abs(dx)>=Math.abs(dy);
  const auto=horizontal?['Right','Left']:['Top','Bottom'];
  if((horizontal?dx:dy)<0)auto.reverse();
  const sides=['start','end'].map((k,i)=>l[k+'Side']==='Auto'?auto[i]:l[k+'Side']);
  const [a,b]=['start','end'].map((k,i)=>point(boxes[i],sides[i]).map((v,j)=>v+(l[k+(j?'Y':'X')]||0)));
  const pts=[a];
  if(l.route==='Orthogonal'&&a[0]!==b[0]&&a[1]!==b[1]){
    const [v,w]=sides.map(s=>s==='Top'||s==='Bottom');
    const mid=v?(a[1]+b[1])/2:(a[0]+b[0])/2;
    if(v!==w)pts.push(v?[a[0],b[1]]:[b[0],a[1]]);
    else pts.push(...(v?[[a[0],mid],[b[0],mid]]:[[mid,a[1]],[mid,b[1]]]));
  }
  pts.push(b);
  return {x:pts.map(t=>t[0]),y:pts.map(t=>t[1])};
}
