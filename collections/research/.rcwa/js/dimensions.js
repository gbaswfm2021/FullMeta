import {evaluateModelInputs} from './definition-inputs.js';

export const units={nm:1e-9,'µm':1e-6,mm:1e-3,m:1};
const round=x=>Number(x.toPrecision(13));
const scalar=v=>typeof v==='number'?v:Number(v?.expression);
export function dimensions(profile,m,path,d,section){
  if(!d||path?.[0]!=='model'||!m)return [];
  const fields=[];
  function add(key,label,scale,limited=false){
    const value=scalar(d[key]);
    if(!(scale>0&&Number.isFinite(scale))||!Number.isFinite(value))return;
    fields.push({key,label,scale,limited,value,expression:typeof d[key]==='object'});
  }
  if(profile.branch===3){
    const wave=profile.catalog.find(s=>s.ui.name===m.study.activeWave);
    const medium=m[wave?.ui.group];
    if(!medium)return [];
    const scale=wave.ui.period==='period'?1:wave.ui.period?.[0]==='mul'&&wave.ui.period[1]==='period'?wave.ui.period[2]:null;
    if(!Number.isFinite(scale))return [];
    if(section==='Periodicity'){
      add('period',medium.periodY?'X period':'Period',scale);
      add('periodY','Y period',scale);
    }else if(path[1]==='layers'){
      const px=medium.period*scale,py=medium.periodY*scale;
      if(d.shape==='Circle')add('fill','Diameter',Math.min(px,py),true);
      else if(d.shape!=='Uniform'){
        add('fill',py?'X width':'Strip width',px,true);
        if(py)add('fillY','Y width',py,true);
      }
      add('ratio','Thickness',px);
    }
  }else if(profile.branch){
    if(path[1]==='cell'){
      add('period','Period',1);add('periodX','X period',1);add('periodY','Y period',1);
    }else if(path[1]==='layers'){
      if(d.shape==='Strip')add('fill','Strip width',m.cell.period,true);
      add('depth',d.shape==='Cylinder'?'Diameter':'Thickness',1);
    }
  }else if(path[1]==='customGeometry'){
    if(path.length===2){
      add('periodUm','X period',1e-6);add('periodYUm','Y period',1e-6);
    }else if(path[2]==='layers'){
      let g;
      try{g=evaluateModelInputs(m).customGeometry;}catch{return [];}
      const px=g.periodUm*1e-6,py=g.periodYUm*1e-6;
      for(const [key,label] of [['fill','Strip width'],['entranceFill','Entrance width'],['exitFill','Exit width'],['fillX','X width']])add(key,label,px,true);
      add('fillY','Y width',py,true);
      add('radiusUm','Diameter',2e-6);
      add('thicknessUm','Thickness',1e-6);
    }
  }
  return fields;
}

export function fromLength(field,input,unit){
  const size=Number(input),limit=round(field.scale/units[unit]);
  if(!Number.isFinite(size)||String(input).trim()===''||size<0||(!field.limited&&size===0))
    throw Error(field.label+' must be '+(field.limited?'nonnegative.':'positive.'));
  if(field.limited&&size>limit)throw Error(field.label+' cannot exceed '+limit+' '+unit+'.');
  const value=round(size*units[unit]/field.scale);
  if(!Number.isFinite(value))throw Error('Dimension out of range.');
  return value;
}

// Route edits through the same native controls as typed ratios, including draft validation.
export function dimensionPanel({settingsView,settingsTable},profile){
  const doc=settingsView.ownerDocument;
  const make=(tag,parent,label='')=>{
    const el=doc.createElement(tag);el.textContent=label;parent.append(el);return el;
  };
  const panel=make('section',settingsView);
  settingsView.insertBefore(panel,settingsTable);
  panel.hidden=true;
  panel.setAttribute('aria-label','Physical dimensions');
  panel.style.cssText='padding:10px 12px;margin:5px 0 10px;background:#132336;border:1px solid #30485e;border-radius:6px';
  const line=make('div',panel);
  line.style.cssText='display:flex;align-items:center;gap:12px;color:#93eadc;font-size:13px';
  make('strong',line,'Physical dimensions');
  const unit=make('select',line);unit.setAttribute('aria-label','Length unit');
  for(const u of Object.keys(units))make('option',unit,u).value=u;
  const grid=make('div',panel);
  grid.style.cssText='display:grid;grid-template-columns:repeat(auto-fit,minmax(128px,1fr));gap:12px;margin-top:8px';
  const note=make('div',panel);
  note.setAttribute('role','status');note.style.cssText='margin-top:6px;font-size:12px;color:#b4c8de';
  const preferences=new Map();
  let fields=[],signature,system,inputs=[];
  function refresh(){
    fields.forEach((f,i)=>{
      inputs[i].value=round(f.value*f.scale/units[unit.value]);
      inputs[i].setAttribute('aria-label',f.label+' ('+unit.value+')');
    });
    note.style.color='#b4c8de';
    note.textContent=fields.some(f=>f.limited)?'Values below use the same geometry. Changing a period preserves the stored ratios.':'Units apply to this panel only. The original fields keep their units.';
  }
  unit.onchange=()=>{preferences.set(system,unit.value);refresh();};
  function commit(i){
    const f=fields[i];
    try{
      const value=fromLength(f,inputs[i].value,unit.value);
      const key=JSON.stringify(f.expression?[f.key,'expression']:[f.key]);
      const input=[...settingsTable.querySelectorAll('input[data-setting-path]')].find(el=>el.dataset.settingPath===key);
      if(!input||input.disabled||input.readOnly)throw Error('Edit this dimension in the original field below.');
      const setter=Object.getOwnPropertyDescriptor(doc.defaultView.HTMLInputElement.prototype,'value').set;
      setter.call(input,String(value));
      input.dispatchEvent(new Event('input',{bubbles:true}));
      input.dispatchEvent(new FocusEvent('focusout',{bubbles:true}));
    }catch(error){
      refresh();note.style.color='#ffbd80';note.textContent=error.message+' Previous value restored.';
    }
  }
  function update(m,path,draft,section){
    fields=dimensions(profile,m,path,draft,section);
    panel.hidden=!fields.length;
    if(panel.hidden){signature=null;return;}
    system=profile.branch===3?m.study.activeWave:profile.id;
    const next=JSON.stringify([system,path,fields.map(f=>[f.key,f.label])]);
    if(next!==signature){
      signature=next;
      unit.value=preferences.get(system)??(profile.branch===0||profile.catalog?.find(s=>s.ui.name===system)?.ui.group==='optics'?'nm':'mm');
      grid.replaceChildren();
      inputs=fields.map((f,i)=>{
        const label=make('label',grid,f.label);
        label.style.cssText='display:grid;gap:4px;font-size:12px;color:#d4e3f4';
        const el=make('input',label);
        el.type='number';el.step='any';el.min='0';
        el.style.cssText='width:100%;min-width:0;background:#0b1521;color:#fff;border:1px solid #456075;border-radius:4px;padding:6px;box-sizing:border-box';
        el.onchange=()=>commit(i);
        el.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();el.blur();}if(e.key==='Escape'){refresh();el.blur();}};
        return el;
      });
    }
    if(!inputs.includes(doc.activeElement))refresh();
  }
  function finishEdit(event){
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'&&inputs.includes(doc.activeElement))
      doc.activeElement.blur();
  }
  doc.defaultView.addEventListener('keydown',finishEdit,true);
  return {update,dispose(){
    doc.defaultView.removeEventListener('keydown',finishEdit,true);
    panel.remove();
  }};
}
