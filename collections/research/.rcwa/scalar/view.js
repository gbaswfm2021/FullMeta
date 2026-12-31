import {recommend} from './recommend.mjs';
import {analysisPanel} from './analysis-panel.js';
import {drawAnalysis} from './analysis-plot.js';
import {extraColumns,extraValues,orderLabel,wavelength} from './observables.js';
import {axisName} from './study.js';
import {resizeCanvasForDisplay} from '@fullmeta/module/shared/canvas-size.js';
const teal='#64e1cf',amber='#ffbe71',ink='#eaf1f9',muted='#a8bed1';
const pct=x=>(100*x).toFixed(4)+'%';
const hz=x=>x>=1e12?Number((x/1e12).toPrecision(8))+' THz':x>=1e3?Number((x/1e3).toPrecision(8))+' kHz':Number(x.toPrecision(8))+' Hz';
const periodLabel=x=>x<1e-3?Number((x*1e6).toPrecision(7))+' µm':Number(x.toPrecision(7))+' m';
const truncation=r=>r.orderY===undefined?String(r.x):'('+r.x+','+r.orderY+')';
const fmt=x=>Number(x.toPrecision(7)).toString();
// A manual inspection belongs to this panel, never to the saved study.
export function orderInspector(){
  let context,preferred;
  return (study,planar,hasStudy,open)=>{
    const target=hasStudy&&(study.metric?.startsWith('Order')||(study.mode==='Convergence'&&study.criterion&&study.criterion!=='Power only'))
      ?orderLabel({m:study.targetOrder,n:planar?study.targetY:undefined}):null;
    const key=JSON.stringify([study.activeWave,planar,target]);
    if(context!==key){
      context=key;
      preferred=target??(planar?'(0,0)':'0');
    }
    return {value:preferred,available:open.some(o=>orderLabel(o)===preferred),
      choose:value=>{preferred=value;}};
  };
}

export function powerLabels(result,index){
  const s=result.samples[index],run=result.runs?.[result.current??result.selected];
  return {
    reflected:'Total R  '+pct(s.R),transmitted:'Total T  '+pct(s.T),
    target:run?'Target '+result.metric+'  '+pct(run.values[index]):'',
    mean:run&&result.samples.length>1?'Frequency mean  '+pct(run.score):''
  };
}

function describePoint(r,point){
  return r.axes.map((a,i)=>axisName(a)+' = '+fmt(point[i])).join(' | ');
}
function summaryOf(r){
  const pick=r.runs[r.selected];
  if(r.multi){
    const title=r.runs.length+' evaluations | mean '+r.metric;
    return r.optimize?title+' | Best tested ('+r.goal+') '+pct(pick.score)+' | '+describePoint(r,pick.point)
      :title+' | '+r.axes.map(a=>a.count).join(' x ')+' grid';
  }
  if(r.mode==='Optimization')return 'Best tested '+axisName(r)+' = '+fmt(pick.x)+' | '+r.goal+' mean '+r.metric+' = '+pct(pick.score);
  if(r.joint){
    const j=r.joint,err=v=>v==null?'n/a':v.toExponential(2);
    return j.status+(r.converged?'':' | limit reached')+' at M = '+truncation(pick)+' | '+j.name+
      ' | '+r.metric+' | '+j.side+' '+orderLabel(j)+' '+j.output+
      ' | max changes / limits: power '+err(pick.delta)+' / '+j.power+
      ', phase '+err(pick.phaseDelta)+' / '+j.phase+' deg, complex field '+err(pick.fieldDelta)+' / '+j.field;
  }
  if(r.mode==='Convergence')return (r.converged?'Selected power converged':'Power tolerance not confirmed')+' at M = '+truncation(pick)+' | last max change '+pick.delta.toExponential(3);
  return r.runs.length+' evaluations | '+axisName(r)+' | mean '+r.metric;
}
export function draw({previewCanvas:canvas,previewContext:c,getElement,selectedSchemaProjection},{model,result,index,status},view){
  if(!canvas||!c)return;
  const {width:w,height:h}=resizeCanvasForDisplay(canvas,c);
  const wave=model.study.activeWave,s=result?.samples[index];
  const summary=getElement?.('#preview-summary'),note=getElement?.('#geometry-note');
  if(summary)summary.textContent=wave+(s?.inputMode?' '+s.inputMode+' -> '+s.outputMode+' (order only, totals include all modes)':'')+(s?' · '+hz(s.frequencyHz):'');
  if(note)note.textContent=({
    'Multi-parameter sweep':'Edit bounds in Study variables. The map shows the first two axes at the selected values of the others.',
    'Multi-variable optimization':'Edit Study variables, goal and refinement rounds. The best tested combination leaves your inputs unchanged.',
    'Parameter sweep':'Choose a variable, bounds and grid points. Select an evaluation to inspect its orders.',
    Optimization:'Choose bounds, grid points, a goal and refinement rounds. The best tested value does not change your inputs.',
    Convergence:'Start at Fourier order M. Two consecutive steps must meet the power tolerance at every frequency.',
    Spectrum:'Use frequency points and span for a spectrum. Change Study type for other studies.'
  })[model.study.mode]||'Change a setting under Study settings and apply it to enable study controls in this older task.';
  if(note&&model.study.orderY!==undefined){
    if(model.study.mode==='Convergence')note.textContent='Increase Mx and My together. The limit applies to Mx.';
    else if(model.study.mode==='Spectrum')note.textContent='Top views follow layer order. Circle diameter = X fill times the smaller period.';
  }
  if(note&&model.study.mode==='Convergence'&&model.study.criterion&&model.study.criterion!=='Power only')
    note.textContent='Three consecutive increments at all frequencies. Phase and complex field use the specified order. Both uses co-polar field and summed power.';
  if(note&&model.study.orderY!==undefined&&wave==='Vector Maxwell'&&(model.optics?.rule==='Mapped Fourier'||(model.optics?.rule==='Auto'&&recommend(model)?.rule==='mapped')))
    note.textContent+=' Mapped Fourier: normal incidence, aligned rectangles, specular only. Up to 2401 harmonics (Mx = My = 24). High orders can take several minutes.';
  canvas.setAttribute('aria-label',wave+' diffraction');
  canvas.graphicsTooltipAt=null;
  if(s&&selectedSchemaProjection?.label==='Power and diffraction'&&view?.quantity&&view.quantity!=='summary'){
    if(note)note.textContent=result.samples.length>1?'Spectrum of the selected order at the current evaluation. Choose Study overview to inspect the full study.':'Select an order in the table. Increase Frequency points under Study for spectral curves.';
    return drawAnalysis(canvas,c,w,h,result.samples,index,view);
  }
  const text=(v,x,y,color=muted,size=12,align='left',width=w-32)=>{
    c.fillStyle=color;c.font=size+'px "Segoe UI",sans-serif';c.textAlign=align;
    c.fillText(v,x,y,Math.max(1,width));
  };
  c.fillStyle='#0c1622';c.fillRect(0,0,w,h);
  text(wave,16,26,ink,17);
  if(!s){text(status,16,54,amber);return;}
  const labels=powerLabels(result,index);
  text(hz(s.frequencyHz),w-16,26,muted,13,'right',w*.4);
  text(labels.reflected,16,52,amber,14,'left',w*.29);
  text(labels.transmitted,w*.35,52,teal,14,'left',w*.29);
  text('1 − R − T   '+s.absorption.toExponential(2),w*.67,52,ink,12,'left',w*.31);
  if(labels.target){
    text(labels.target,16,77,ink,15,'left',labels.mean?w*.59:w-32);
    if(labels.mean)text(labels.mean,w-16,77,teal,14,'right',w*.37);
  }
  const top=labels.target?94:70;
  if(h<top+75)return;
  // Keep room for three power ticks in a short preview.
  const gap=result.joint?78:55;
  const span=w-40,depth=Math.min(h*.22,115,Math.max(18,h-top-gap-31-40));

  let y=top;
  const active=result.runs?.[result.current??result.selected];
  const layers=model.layers.map(l=>({...l}));
  if(active)result.axes?.forEach(({axis,layer},i)=>{
    if(axis==='Y fill')layers[layer-1].fillY=active.point[i];
    if(axis==='Fill fraction')layers[layer-1].fill=active.point[i];
    if(axis==='Thickness / period')layers[layer-1].ratio=active.point[i];
  });
  if(result.periodY){
    const ratio=result.periodY/result.period,slot=span/layers.length;
    const width=Math.min(slot*.9,depth/ratio),height=width*ratio;
    layers.forEach((l,i)=>{
      const cx=20+(i+.5)*slot,cy=top+depth/2;
      c.fillStyle='#21354a';c.fillRect(cx-width/2,cy-height/2,width,height);
      c.fillStyle='#7194bb';
      if(l.shape==='Uniform')c.fillRect(cx-width/2,cy-height/2,width,height);
      else if(l.shape==='Circle'){
        c.beginPath();c.arc(cx,cy,Math.min(width,height)*l.fill/2,0,2*Math.PI);c.fill();
      }else c.fillRect(cx-width*l.fill/2,cy-height*l.fillY/2,width*l.fill,height*l.fillY);
    });
    y+=depth;
    text('Top view per layer | Px '+periodLabel(result.period)+' | Py '+periodLabel(result.periodY)+' | '+result.rule,20,y+18);
  }else{
    const total=layers.reduce((v,l)=>v+l.ratio,0);
    for(const l of layers){
      const dh=depth*l.ratio/total;
      c.fillStyle='#21354a';c.fillRect(20,y,span,dh);
      c.fillStyle='#7194bb';c.fillRect(20+span*(1-l.fill)/2,y,span*l.fill,dh);
      c.fillStyle='#0c1622';c.fillRect(20,y,span,0.7);y+=dh;
    }
    text('↓ +z    ·    Period '+periodLabel(result.period)+'    ·    '+result.field+'    ·    '+result.rule,20,y+18);
  }
  const base=h-31,high=y+gap,amplitude=base-high;
  if(amplitude<25)return;
  if(result.joint){
    const j=result.joint,rows=result.runs.slice(1);
    const series=[['delta',j.power,teal,'Power'],['phaseDelta',j.phase,amber,'Phase'],['fieldDelta',j.field,'#c4a4ff','Complex field']];
    const left=50,width=w-left-24;
    const px=i=>left+i*width/(rows.length-1);
    const py=v=>base-amplitude*(2+Math.max(-2,Math.min(2,Math.log10(v))))/4;
    text('Change / tolerance (log scale, clipped)  |  1 = limit',16,high-33,ink);
    for(const ratio of [.01,1,100]){
      c.fillStyle=ratio===1?'#96a8ba':'#2b4052';c.fillRect(left,py(ratio),width,1);
      text(String(ratio),left-6,py(ratio)+4,muted,10,'right',38);
    }
    series.forEach(([key,limit,color,label],k)=>{
      text(label,16+k*span/3,high-12,color,12,'left',span/3-4);
      c.strokeStyle=color;c.lineWidth=2;
      rows.forEach((row,i)=>{
        if(row[key]==null)return;
        const x=px(i),y=py(row[key]/limit);
        if(i&&rows[i-1][key]!=null){
          c.beginPath();c.moveTo(px(i-1),py(rows[i-1][key]/limit));c.lineTo(x,y);c.stroke();
        }
        c.fillStyle=color;c.beginPath();c.arc(x,y,row===active?4:2,0,2*Math.PI);c.fill();
      });
    });
    text('M = '+truncation(rows[0]),left,h-10);
    text('M = '+truncation(rows.at(-1)),w-16,h-10,muted,12,'right');
    return;
  }
  if(result.multi&&!result.optimize){
    const [a,b]=result.axes;
    const slice=result.runs.filter(r=>r.point.slice(2).every((v,i)=>v===active.point[i+2]));
    const lo=Math.min(...slice.map(r=>r.score)),hi=Math.max(...slice.map(r=>r.score));
    const left=66,dx=(w-left-20)/a.count,dy=amplitude/b.count;
    text('X: '+axisName(a)+'    Y: '+axisName(b)+'    Mean '+result.metric,20,high-12,ink);
    slice.forEach((r,i)=>{
      const fraction=hi===lo ? .5 : (r.score-lo)/(hi-lo);
      const x=left+Math.floor(i/b.count)*dx,y=base-(i%b.count+1)*dy;
      c.fillStyle='hsl('+(216-49*fraction)+' 62% '+(19+48*fraction)+'%)';
      c.fillRect(x,y,Math.max(1,dx-1),Math.max(1,dy-1));
      if(dx>58&&dy>19)text((100*r.score).toFixed(2)+'%',x+dx/2,y+dy/2+4,fraction>.58?'#081c2d':ink,11,'center',dx-4);
    });
    const i=slice.indexOf(active);
    c.strokeStyle=amber;c.lineWidth=2;
    c.strokeRect(left+Math.floor(i/b.count)*dx,base-(i%b.count+1)*dy,dx,dy);
    text(fmt(b.stop),left-6,high+12,muted,11,'right',52);
    text(fmt(b.start),left-6,base,muted,11,'right',52);
    text(fmt(a.start),left,h-10);text(fmt(a.stop),w-20,h-10,muted,12,'right');
    text(pct(lo)+' to '+pct(hi),(left+w-20)/2,h-10,teal,11,'center',span*.52);
    return;
  }
  if(active){
    const rows=result.runs,first=rows[0],last=rows.at(-1);
    const low=Math.min(...rows.map(r=>r.score)),max=Math.max(...rows.map(r=>r.score));
    const pad=Math.max((max-low)*.12,1e-6);
    const x=(r,i)=>20+span*(result.multi?i/(rows.length-1):(r.x-first.x)/(last.x-first.x));
    const py=r=>base-amplitude*(r.score-low+pad)/(max-low+2*pad);
    text(result.multi?'Mean '+result.metric+' by evaluation | best so far in green':result.mode+'  |  Mean '+result.metric+' vs '+axisName(result),20,high-14,ink);
    for(const f of [0,.5,1]){
      c.fillStyle='#2b4052';c.fillRect(20,base-amplitude*f,span,1);
      text(pct(low-pad+f*(max-low+2*pad)),21,base-amplitude*f+(f===1?11:-3),muted,10);
    }
    c.strokeStyle=teal;c.lineWidth=2;c.beginPath();
    let best=first.score;
    rows.forEach((r,i)=>{
      best=result.goal==='Minimize'?Math.min(best,r.score):Math.max(best,r.score);
      c.lineTo(x(r,i),py(result.multi?{score:best}:r));
    });
    c.stroke();
    rows.forEach((r,i)=>{
      c.fillStyle=r===active?amber:result.multi?muted:teal;
      c.beginPath();c.arc(x(r,i),py(r),r===active?5:2.5,0,2*Math.PI);c.fill();
    });
    text(result.multi?'1':fmt(first.x),20,h-10);
    text((result.multi?'#'+(rows.indexOf(active)+1):fmt(active.x))+'  /  '+pct(active.score),w/2,h-10,amber,12,'center',w*.55);
    text(result.multi?String(rows.length):fmt(last.x),w-20,h-10,muted,12,'right');
    return;
  }
  const sweep=result.samples.length>1;
  const lambda=sweep&&s.optical&&view?.lambda&&selectedSchemaProjection?.label==='Power and diffraction';
  text(sweep?(lambda?'Vacuum wavelength':'Frequency')+' · Total R and T':'Propagating orders · R and T',20,high-10,ink);
  for(const t of [0,.5,1]){
    c.fillStyle='#2b4052';c.fillRect(20,base-amplitude*t,span,1);
    if(t===.5 && amplitude<40)continue;
    text((100*t)+'%',21,base-amplitude*t+(t===1?9:t===0?-3:3),muted,10);
  }
  if(sweep){
    const start=result.samples[0],end=result.samples.at(-1);
    const x=i=>20+span*(lambda?(wavelength(result.samples[i])-wavelength(end))/(wavelength(start)-wavelength(end)):i/(result.samples.length-1));
    c.fillStyle='#adb9c8';c.fillRect(x(index),high,1,amplitude);
    for(const [key,color] of [['R',amber],['T',teal]]){
      c.strokeStyle=color;c.lineWidth=2;c.beginPath();
      result.samples.forEach((v,i)=>c.lineTo(x(i),base-amplitude*v[key]));c.stroke();
    }
    text(lambda?fmt(wavelength(end))+" nm":hz(start.frequencyHz),20,h-10);
    text(lambda?fmt(wavelength(start))+" nm":hz(end.frequencyHz),w-20,h-10,muted,12,'right');
  }else{
    const orders=s.orders.filter(o=>o.reflectedOpen||o.transmittedOpen);
    const dx=span/orders.length,bw=Math.min(36,dx*.36);
    orders.forEach((o,i)=>{
      const mid=20+dx*(i+.5);
      c.fillStyle=amber;c.fillRect(mid-bw,base,bw,-o.R*amplitude);
      c.fillStyle=teal;c.fillRect(mid,base,bw,-o.T*amplitude);
      if(i%Math.ceil(29/dx)===0)text((o.n===undefined?'m=':'')+orderLabel(o),mid,h-10,ink,12,'center');
    });
  }
}
export function csvLines(result){
  const base='frequency_Hz,m,kx_rad_m,R,T,r_real,r_imag,t_real,t_imag,R_total,T_total,one_minus_R_T';
  const first=result.samples[0].orders[0],em=!!first.jonesR,fluid=!!first.velocityR;
  const complexLabels=keys=>keys.flatMap(k=>[k+'_real',k+'_imag']);
  const modes=first.modes?.map(v=>v.name);
  const extra=modes?[...(first.n===undefined?[]:['ky_rad_m']),'input_mode','output_mode',...modes.flatMap(c=>['R_'+c,'T_'+c,...complexLabels(['r_'+c,'t_'+c])])]:em?['ky_rad_m','input','Rs','Rp','Ts','Tp',...complexLabels(['r_ss','r_sp','r_ps','r_pp','t_ss','t_sp','t_ps','t_pp'])]
    :fluid?['ky_rad_m',...complexLabels(['vr_x','vr_y','vr_z','vt_x','vt_y','vt_z'])]:first.n!==undefined?['ky_rad_m']:[];
  const fields=(s,o)=>modes?[...(o.n===undefined?[]:[o.ky]),s.inputMode,s.outputMode,...o.modes.flatMap(v=>[v.R,v.T,...v.r,...v.t])]:em?[o.ky,s.polarization,o.Rs,o.Rp,o.Ts,o.Tp,...o.jonesR.flat(2),...o.jonesT.flat(2)]
    :fluid?[o.ky,...o.velocityR.flat(),...o.velocityT.flat()]:o.n!==undefined?[o.ky]:[];
  const columns=result.multi?['evaluation',...result.axes.map(axisName)]:['variable','value'];
  const planar=first.n!==undefined;
  const header=planar?base.replace('Hz,m,','Hz,m,n,Mx,My,'):base;
  const j=result.joint;
  const audit=j?'criterion,overall_status,field_m,field_n,field_output,power_limit,phase_limit_deg,field_limit,phase_floor,required_steps,max_phase_deg,max_field_change,weak_count,closed_count,step_pass,':'';
  const lines=[audit+(result.runs?'study,'+columns.join(',')+',metric,mean_power,max_change,best_tested,':'')+[header,...extra,...extraColumns(em)].join(',')];
  for(const [i,r] of (result.runs??[result]).entries()){
    const history=new Map();
    const coordinates=result.multi?[i+1,...r.point]:[axisName(result),r.x];
    const prefix=result.runs?[result.mode,...coordinates,result.metric,r.score,r.delta,
      result.optimize?Number(i===result.selected):'']:[];
    for(const s of r.samples)for(const o of s.orders)
      lines.push([...(j?[j.name,j.status,j.m,j.n,j.output,j.power,j.phase,j.field,j.floor,j.steps,r.phaseDelta,r.fieldDelta,r.undefinedCount,r.closedCount,r.passed]:[]),...prefix,s.frequencyHz,o.m,...(planar?[o.n,(s.truncation??s.orders.at(-1)).m,(s.truncation??s.orders.at(-1)).n]:[]),o.kx,o.R,o.T,...o.r,...o.t,s.R,s.T,s.absorption,...fields(s,o),...extraValues(result,s,o,history)].join(','));
  }
  return lines;
}
function download(result){
  const lines=csvLines(result);
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([lines.join('\r\n')],{type:'text/csv'}));
  const first=result.samples[0].orders[0];
  a.download=(first.modes||first.velocityR||first.jonesR?'vector-':'scalar-')+result.field+'.csv';
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
function downloadInputs(model,result,index,view){
  const run=result.runs?.[result.current??result.selected];
  const record={format:'rcwa-study-inputs/1',model,orderSign:result.orderSign,field:result.field,
    rule:result.rule,frequencyHz:result.samples[index].frequencyHz,order:view.order,output:view.output,
    evaluation:run?{number:(result.current??result.selected)+1,axes:result.axes?.map(axisName),point:run.point,
      M:result.mode==='Convergence'?run.x:model.study.order,My:run.orderY,metric:result.metric,score:run.score}:undefined};
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([JSON.stringify(record,null,2)],{type:'application/json'}));
  a.download='rcwa-inputs.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
export function mount(parent,select,toggle,selectRun,redraw){
  const box=document.createElement('section');box.className='field-settings';
  box.setAttribute('aria-label','Scalar wave results');parent.append(box);
  const add=(tag,value,host=box)=>{
    const el=document.createElement(tag);el.textContent=value;host.append(el);return el;
  };
  const inspect=orderInspector(),view={};
  let last;
  return {view,dispose:()=>box.remove(),update({model,result,index,status,running}){
    const rec=recommend(model);
    const hint=rec?(model.optics.rule==='Auto'?'Auto selects ':'Recommended: ')+rec.label+'. '+rec.reason:'';
    if(last&&last.hint===hint&&last.result===result&&last.index===index&&last.status===status&&last.wave===model.study.activeWave&&last.running===running)return;
    last={hint,wave:model.study.activeWave,result,index,status,running};box.replaceChildren();
    const row=add('div','');row.style.cssText='display:flex;align-items:center;flex-wrap:wrap;gap:8px';
    add('strong',model.study.activeWave,row);
    const button=add('button',running?'Stop':'Recalculate',row);button.type='button';button.onclick=toggle;
    if(hint)add('p',hint).className='field-info';
    if(!result){add('p',status).setAttribute('role','status');return;}
    const s=result.samples[index];
    if(result.runs){
      add('p',summaryOf(result)).setAttribute('aria-label','Study summary');
      const list=add('select','',row);list.setAttribute('aria-label','View evaluation');
      result.runs.forEach((r,i)=>{
        const delta=r.delta===null?'':' | change '+r.delta.toExponential(2);
        const label=result.multi?'#'+(i+1)+'  ['+r.point.map(fmt).join(', ')+']':result.axis+' '+(result.mode==='Convergence'?truncation(r):fmt(r.x));
        add('option',label+' | '+(r.samples.length>1?'Mean ':'')+pct(r.score)+delta,list).value=i;
      });
      list.value=result.current??result.selected;
      if(result.multi){
        list.style.maxWidth='100%';
        add('p','Selected | '+describePoint(result,result.runs[Number(list.value)].point)).className='field-info';
      }
      list.onchange=()=>selectRun(Number(list.value));
    }
    const csv=add('button','Export CSV',row);csv.type='button';csv.onclick=()=>download(result);
    const inputs=add('button','Export inputs JSON',row);inputs.type='button';inputs.onclick=()=>downloadInputs(model,result,index,view);
    const labels=powerLabels(result,index);
    if(s.indices?.length)add('p','Johnson-Christy at '+(s.indices[0].wavelengthUm*1000).toFixed(3)+' nm | '+s.indices.map(({metal,n,k})=>metal+' n = '+n.toFixed(6)+', k = '+k.toFixed(6)).join(' | '));
    if(model.study.orderY!==undefined&&s.polarization){
      const {m,n}=s.truncation??s.orders.at(-1);
      add('p',result.rule.toUpperCase().replace('INVERSE','Full').replace('MIXED','Li')+' | Mx = '+m+', My = '+n+' | '+((2*m+1)*(2*n+1))+' harmonics'+(s.truncation?' | specular only':''));
    }
    add('p',[result.field,hz(s.frequencyHz),labels.reflected,labels.transmitted].join(' · ')).setAttribute('role','status');
    if(labels.target){
      const target=add('strong',[labels.target,'at '+hz(s.frequencyHz),labels.mean].filter(Boolean).join(' | '));
      target.setAttribute('aria-label','Study target power');
    }
    analysisPanel({box,add,result,index,model,inspect,view,redraw,select});
    add('p',s.truncation?'Mapped Fourier exports the specular order only. Mx and My describe the internal grid.':'CSV includes every retained order, frequency and evaluation. Powers are fractions of incident power. Export inputs JSON for model settings and the selected evaluation.').className='field-info';
  }};
}
