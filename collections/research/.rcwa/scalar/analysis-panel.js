import {angles,channel,orderLabel,phaseDegrees,spectrum,wavelength} from './observables.js';
import {quantities} from './analysis-plot.js';

const fmt=x=>Number(x.toPrecision(7)).toString();
const degrees=v=>v==null?'—':v.toFixed(3)+'°';
const pct=v=>(100*v).toFixed(4)+'%';
const complex=([a,b])=>fmt(a)+(b<0?' − ':' + ')+fmt(Math.abs(b))+'i';
const polar=v=>fmt(Math.hypot(...v))+' ∠ '+degrees(phaseDegrees(v));
const hz=f=>f>=1e12?fmt(f/1e12)+' THz':f>=1e3?fmt(f/1e3)+' kHz':fmt(f)+' Hz';

export function analysisPanel({box,add,result,index,model,inspect,view,redraw,select}){
  const s=result.samples[index],em=!!s.polarization,fluid=!!s.orders[0].velocityR;
  const planar=s.orders[0].n!==undefined,many=result.samples.length>1;
  const open=s.orders.filter(o=>o.reflectedOpen||o.transmittedOpen);
  const selection=inspect(model.study,planar,!!result.runs,open);
  view.order=selection.value;
  const context=JSON.stringify([model.study.activeWave,s.polarization,result.metric]);
  if(context!==view.context){
    Object.assign(view,{context,quantity:'summary',output:em&&result.runs&&['p','s'].includes(model.study.analyzer)?model.study.analyzer:s.polarization,
      lambda:!!s.optical,unwrap:false,polar:false});
  }
  function bar(){
    const div=add('div','');div.style.cssText='display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:10px 0';
    return div;
  }
  const controls=bar();
  function menu(label,aria,options,value,change){
    const wrap=add('label',label+'  ',controls);
    const list=add('select','',wrap);list.setAttribute('aria-label',aria);
    for(const [key,name] of options)add('option',name,list).value=key;
    list.value=value;
    list.onchange=()=>{change(list.value);refresh();redraw();};
    return list;
  }
  const choices=open.map(o=>[orderLabel(o),(planar?'(m,n) = ':'m = ')+orderLabel(o)]);
  if(!selection.available)choices.push([selection.value,selection.value+' (not propagating)']);
  const list=menu('Order',em||fluid?'Inspect vector order':'Inspect scalar order',choices,view.order,v=>{selection.choose(v);view.order=v;});
  if(!selection.available)list.options[list.options.length-1].disabled=true;
  if(em)menu('Output','Output polarization',[['s','s'],['p','p']],view.output,v=>{view.output=v;});
  menu('Plot','Result plot',[['summary','Study overview'],...Object.entries(quantities).map(([k,[name]])=>[k,name])],view.quantity,v=>{view.quantity=v;});
  let freq;
  if(many){
    if(s.optical)menu('Axis','Spectral axis',[['lambda','Wavelength (nm)'],['f','Frequency']],view.lambda?'lambda':'f',v=>{
      view.lambda=v==='lambda';
    });
    freq=menu('Sample','View frequency',result.samples.map((v,i)=>[i,hz(v.frequencyHz)]),index,v=>select(Number(v)));
    freq.onchange=()=>select(Number(freq.value));
  }
  const checkbox=add('label','',controls);
  const check=add('input','',checkbox);check.type='checkbox';check.checked=view.unwrap;
  add('span',' Unwrap phase',checkbox);
  check.onchange=()=>{view.unwrap=check.checked;refresh();redraw();};
  const detail=add('div','');
  detail.setAttribute('aria-label','Selected order details');
  detail.style.cssText='border:1px solid #35475d;background:#102030;border-radius:6px;padding:10px;line-height:1.65;font-variant-numeric:tabular-nums';
  const matrix=add('div','');
  const wrap=add('div','');wrap.style.overflowX='auto';
  const table=add('table','',wrap);table.className='settings-table';table.setAttribute('aria-label','Diffraction orders');
  table.style.cssText='text-align:right;min-width:510px;width:100%;font-variant-numeric:tabular-nums';
  const head=add('tr','',add('thead','',table));
  for(const title of [planar?'(m,n)':'m','θ R','θ T','φ',...(em?['Rs','Rp','Ts','Tp']:['R','T','∠r','∠t'])])add('th',title,head);
  const body=add('tbody','',table);
  const rows=open.map(o=>{
    const tr=add('tr','',body),a=angles(s,o);
    const pick=add('button',orderLabel(o),add('td','',tr));pick.type='button';
    pick.onclick=()=>{list.value=orderLabel(o);list.onchange();};
    for(const v of [degrees(a.thetaR),degrees(a.thetaT),degrees(a.phi),...(em?[pct(o.Rs),pct(o.Rp),pct(o.Ts),pct(o.Tp)]:
      [pct(o.R),pct(o.T),degrees(o.reflectedOpen?phaseDegrees(o.r):null),degrees(o.transmittedOpen?phaseDegrees(o.t):null)])])add('td',v,tr);
    return tr;
  });
  add('p','θ is measured from the outward normal of each port. φ runs from +x toward +y. A dash marks an undefined angle or phase. Phases use the entrance and exit planes, exp(+iωt).').className='field-info';
  if(many)add('p','Unwrapping follows increasing frequency within this evaluation. Closed orders and field magnitudes below 10⁻¹² break the trace. Use finer sampling if adjacent phases differ by more than 180°.').className='field-info';
  function refresh(){
    if(freq)for(const [i,v] of result.samples.entries())freq.options[i].textContent=view.lambda?fmt(wavelength(v))+' nm':hz(v.frequencyHz);
    checkbox.hidden=!many;
    rows.forEach((row,i)=>row.style.background=orderLabel(open[i])===view.order?'#1b4250':'');
    detail.replaceChildren();matrix.replaceChildren();
    const o=open.find(q=>orderLabel(q)===view.order);
    if(!o){detail.textContent='Order '+view.order+' is not propagating at this point. Choose another order or change the evaluation or frequency.';return;}
    const a=angles(s,o);
    const cross=s.polarization==='s'?'p':'s';
    const current=many&&view.unwrap?spectrum(result.samples,view.order,view.output)[index]:null;
    add('strong','Order '+view.order+(em?'   ·   '+s.polarization+' → '+view.output:'   ·   '+result.field)+'   |   θ R '+degrees(a.thetaR)+'   ·   θ T '+degrees(a.thetaT)+'   ·   φ '+degrees(a.phi),detail).style.color='#95e6df';
    for(const side of ['R','T']){
      const v=channel(s,o,side,view.output);
      const ph=current?current[side].unwrapped:v.phase;
      const line=add('div',side+'  '+pct(v.power)+'   |   '+side.toLowerCase()+' = '+complex(v.pair)+'   |   magnitude '+fmt(Math.hypot(...v.pair))+'   |   '+(current?'unwrapped ':'')+'phase '+degrees(ph)+(v.amplitude==null?'   ·   evanescent':''),detail);
      line.style.color=side==='R'?'#ffc886':'#7fe5d3';
    }
    if(em){
      add('div','Cross-polarized power '+s.polarization+' → '+cross+'   ·   R '+pct(o['R'+cross])+'   ·   T '+pct(o['T'+cross])+'   (fraction of incident power)',detail);
      add('p','Jones matrices · output rows and input columns in s, p order',matrix);
      const btn=add('button',view.polar?'Show real and imaginary parts':'Show magnitude and phase',matrix);btn.type='button';
      btn.onclick=()=>{view.polar=!view.polar;refresh();};
    }
    if(em||fluid){
      const show=em&&view.polar?polar:complex;
      const print=m=>m.map(row=>row.map(show).join('     ')).join('\n');
      const pre=add('pre',em?'R\n'+print(o.jonesR)+'\nT\n'+print(o.jonesT):
        'Particle velocity (x, y, z), m/s per Pa\nReflected\n'+o.velocityR.map(complex).join('\n')+'\nTransmitted\n'+o.velocityT.map(complex).join('\n'),matrix);
      pre.style.cssText='overflow:auto;max-width:100%;font-size:12px';
    }
  }
  refresh();
}
