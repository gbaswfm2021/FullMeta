import {plot1dColor} from '@fullmeta/module/shared/plots/style.js';

// Complex Plot1D points preserve the dataset's traversal order, including loops.
export function complexSeries(series) {
  return series.map((s,i)=>{
    if(!Array.isArray(s.points)||s.points.some(p=>!Array.isArray(p)||p.length!==3||!p.every(Number.isFinite)))
      throw Error('Complex Plot1D needs finite [x, real, imaginary] samples.');
    return {...s,color:s.color||plot1dColor(i),label:s.label||'Series '+(i+1)};
  }).filter(s=>s.points.length);
}
const listeners=new WeakMap();
export function releasePointer(canvas){
  const previous=listeners.get(canvas);
  if(previous){
    canvas.removeEventListener('pointermove',previous.move);
    canvas.removeEventListener('pointerleave',previous.leave);
    listeners.delete(canvas);
  }
}
const fmt=v=>Number(v.toPrecision(4)).toString();
const ticks=(lo,hi,n)=>Array.from({length:n+1},(_,i)=>lo+(hi-lo)*i/n);
function limits(series,k,bounds={}){
  let lo=Infinity,hi=-Infinity;
  for(const s of series)for(const p of s.points){lo=Math.min(lo,p[k]);hi=Math.max(hi,p[k]);}
  const pad=hi===lo?Math.abs(lo)*.08||1:(hi-lo)*(k===0?0:.08);
  const min=bounds.minimum??(lo-pad),max=bounds.maximum??(hi+pad);
  if(!(min<max))throw Error('Invalid complex plot limits.');
  return [min,max];
}

export function drawComplex(canvas,input){
  const series=complexSeries(input.series||[]);
  const rect=canvas.getBoundingClientRect(),w=rect.width,h=rect.height,dpr=globalThis.devicePixelRatio||1;
  canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
  const c=canvas.getContext('2d');
  if(!c||!w||!h)return [];
  c.setTransform(dpr,0,0,dpr,0,0);
  const grid='#27394c',ink='#dce9f5',muted='#9fb4c9',accent='#7590a8';
  function label(value,x,y,align='left',color=muted,bold=false,width=w){
    c.font=bold?'600 12px system-ui':'10.5px system-ui';c.fillStyle=color;c.textAlign=align;
    c.fillText(value,x,y,width);
  }
  function line(x,y,u,v,color=grid){
    c.strokeStyle=color;c.lineWidth=1;c.beginPath();c.moveTo(x,y);c.lineTo(u,v);c.stroke();
  }
  const clear=()=>{c.fillStyle=input.background||'#0c141e';c.fillRect(0,0,w,h)};
  clear();
  if(!series.length||w<360||h<158){
    label(series.length?'Enlarge the plot to see all three panels.':'No complex data.',12,26);return series;
  }
  const [x0,x1]=limits(series,0,input.xAxis);
  const visible=series.map(s=>({...s,points:s.points.filter(p=>p[0]>=x0&&p[0]<=x1)})).filter(s=>s.points.length);
  if(!visible.length){label('No samples in the selected range.',12,24);return series;}
  const compact=h<246,gap=compact?23:34;
  const left=w<560?47:60,right=Math.round(w*.54),top=compact?25:36,base=h-(compact?32:43),ph=(base-top-gap)/2;
  const side=Math.min(w-right-78,base-top),cx=(w+right+34)/2,cy=(top+base)/2;
  const X=x=>left+(right-left)*(x-x0)/(x1-x0);
  const panels=[1,2].map((k,i)=>{
    const [lo,hi]=limits(visible,k,input.yAxes?.left);
    const end=top+ph+i*(ph+gap),Y=v=>end-(v-lo)*ph/(hi-lo);
    return {k,lo,hi,end,Y};
  });
  const [a,b]=limits(visible,1),[u,v]=limits(visible,2),scale=side/Math.max(b-a,v-u);
  const U=z=>cx+(z-(a+b)/2)*scale,V=z=>cy-(z-(u+v)/2)*scale;
  const frame=[cx-side/2,cy-side/2,side,side];
  function trace(s,map,clip){
    c.save();c.beginPath();c.rect(...clip);c.clip();c.strokeStyle=s.color;c.lineWidth=1.8;
    c.setLineDash(s.style==='dashed'?[6,4]:s.style==='dotted'?[2,3]:[]);
    c.beginPath();s.points.forEach((p,i)=>{const [x,y]=map(p);if(i)c.lineTo(x,y);else c.moveTo(x,y)});
    c.stroke();c.restore();
  }
  function dot(x,y,color,r=3){
    c.fillStyle=color;c.beginPath();c.arc(x,y,r,0,2*Math.PI);c.fill();
  }
  function paint(active){
    clear();
    for(const {k,lo,hi,end,Y} of panels){
      label(k===1?'Real':'Imaginary',left,end-ph-7,'left',ink,true);
      for(const z of ticks(lo,hi,ph>105?4:ph<50?1:2)){
        line(left,Y(z),right,Y(z));label(fmt(z),left-6,Y(z)+3,'right',muted,false,left-9);
      }
      if(lo<0&&hi>0)line(left,Y(0),right,Y(0),accent);
      for(const x of ticks(x0,x1,Math.max(2,Math.floor((right-left)/80)))){
        line(X(x),end-ph,X(x),end);
        if(k===2)label(fmt(x),X(x),end+16,'center');
      }
      for(const s of visible)trace(s,p=>[X(p[0]),Y(p[k])],[left-1,end-ph,right-left+2,ph]);
      if(active)line(X(active.p[0]),end-ph,X(active.p[0]),end,accent);
    }
    label(input.xAxis?.label||'x',(left+right)/2,h-5,'center',ink);
    label('Complex plane',cx,frame[1]-10,'center',ink,true);
    label('Im',frame[0]-8,frame[1]-9,'right');
    label('Re',cx,frame[1]+side+27,'center',ink);
    for(const t of ticks(-.5,.5,side>210?4:2)){
      const x=cx+t*side,y=cy-t*side;
      line(x,frame[1],x,frame[1]+side);line(frame[0],y,frame[0]+side,y);
      label(fmt((a+b)/2+t*side/scale),x,frame[1]+side+16,'center',muted,false,48);
      label(fmt((u+v)/2+t*side/scale),frame[0]-6,y+3,'right',muted,false,44);
    }
    if(Math.abs(U(0)-cx)<side/2)line(U(0),frame[1],U(0),frame[1]+side,accent);
    if(Math.abs(V(0)-cy)<side/2)line(frame[0],V(0),frame[0]+side,V(0),accent);
    for(const s of visible){
      trace(s,p=>[U(p[1]),V(p[2])],frame);
      const p=active?.s===s?active.p:s.points[0];
      dot(U(p[1]),V(p[2]),s.color,active?.s===s?4:2.8);
      for(const panel of panels){
        const y=panel.Y(p[panel.k]);
        if(y<=panel.end&&y>=panel.end-ph)dot(X(p[0]),y,s.color,active?.s===s?4:2.8);
      }
    }
    if(active){
      const {p,s}=active;
      label(s.label+'    '+(input.xAxis?.label||'x')+' = '+fmt(p[0])+'    Re '+fmt(p[1])+'    Im '+fmt(p[2]),right-4,13,'right',s.color,false,right-left-65);
    }
  }
  paint(null);
  if(canvas.addEventListener){
    const move=e=>{
      const box=canvas.getBoundingClientRect(),x=e.clientX-box.left,y=e.clientY-box.top;
      const panel=panels[y<top+ph+gap/2?0:1];
      let best=Infinity,active;
      for(const s of visible)for(const p of s.points){
        const distance=x<right+24?Math.abs(x-X(p[0]))+Math.abs(y-panel.Y(p[panel.k]))*.04:Math.hypot(x-U(p[1]),y-V(p[2]));
        if(distance<best){best=distance;active={s,p}}
      }
      paint(active);
    };
    const leave=()=>paint(null);
    listeners.set(canvas,{move,leave});
    canvas.addEventListener('pointermove',move);canvas.addEventListener('pointerleave',leave);
  }
  return series;
}
