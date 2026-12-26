import {materialColor} from '../js/polygon.js';
import {resizeCanvasForDisplay} from '@fullmeta/module/shared/canvas-size.js';
import {slices} from '../js/solver.js';

export function draw({previewCanvas:canvas,previewContext:c,getElement,selectedPath}, {model,samples,index,status}) {
  if(!canvas||!c) return;
  const {width:w,height:h}=resizeCanvasForDisplay(canvas,c);
  c.fillStyle='#0c141e';c.fillRect(0,0,w,h);
  const teal='#5ce2ca',amber='#ffb765',muted='#99b0c4',ink='#ecf5ff';
  const text=(s,x,y,color=muted,align='left',max=w-20)=>{
    c.fillStyle=color;c.textAlign=align;c.fillText(s,x,y,Math.max(1,max));
  };
  const line=(x,y,u,v,color)=>{
    c.beginPath();c.strokeStyle=color;c.moveTo(x,y);c.lineTo(u,v);c.stroke();
  };
  c.font='12px "Segoe UI",sans-serif';
  canvas.graphicsTooltipAt=null;
  const s=samples[index], spectrum=samples.length>1;
  const label=status||(spectrum?'Spectrum · Total power':'Propagating orders · Power fraction');
  canvas.setAttribute('aria-label',label);
  const summary=getElement?.('#preview-summary'), note=getElement?.('#geometry-note');
  if(summary) summary.textContent=label;
  if(note) note.textContent=s?'Select a frequency below to inspect each order. The diagram shows one period.':'';
  if(!s){text(status, w/2,h/2,amber,'center');return;}
  const split=w>535?Math.round(w*.30):0;
  const top=48,bottom=h-31,left=split+46,right=w-24;
  if(split){
    text('Cell cross-section / x–y',18,23,ink);
    const circular=model.study.method==="Circular";
    const a=circular?[]:slices(model), length=a.reduce((v,l)=>v+l.depth,0);
    const dy=Math.max(10,bottom-top), width=(split-55)*.72;
    const start=(split-width)/2;
    c.fillStyle='#13273b';c.fillRect(17,top,split-34,dy);
    for(let i=0;i<=4;i++) line(17,top+i*dy/4,split-17,top+i*dy/4,'#244257');
    if(circular){
      c.fillStyle=selectedPath?.[1]==='layers'?amber:teal;
      c.beginPath();
      c.arc(split/2,top+dy/2,Math.min(width,dy*model.layers[0].depth/model.cell.period)/2,0,2*Math.PI);
      c.fill();
    }
    let x=start;
    for(const l of a) {
      const dx=width*l.depth/length;
      c.fillStyle=selectedPath?.[1]==='layers'&&model.layers[selectedPath[2]]===l.layer?amber:teal;
      if(l.regions){
        for(const {lo,hi,material} of l.regions){
          c.fillStyle=materialColor(material.name);
          c.fillRect(x,top+(.5-hi)*dy,dx+.25,(hi-lo)*dy);
        }
      }else c.fillRect(x,top+(1-l.fill)*dy/2,dx+.25,l.fill*dy);
      x+=dx;
    }
    text('→',20,top+dy/2,ink);
    text('Ly = '+model.cell.period+' m',split/2,h-10,muted,'center',split-22);
    line(split,12,split,h-10,'#24384c');
  }
  const values=spectrum?samples:s.orders.filter(o=>o.angle!==null);
  const x=i=>left+(right-left)*(spectrum?i/(values.length-1):(i+.5)/values.length);
  const y=v=>bottom-v*(bottom-top);
  text(spectrum?'Frequency / Hz':'Diffraction order / m',left,23,ink);
  text('● R',right-82,23,amber);text('● T',right-35,23,teal);
  for(let i=0;i<=4;i++){
    const py=y(i/4);
    line(left,py,right,py,'#26394c');text(i*25+'%',left-7,py+4,muted,'right');
  }
  const step=Math.ceil(values.length*60/Math.max(1,right-left));
  values.forEach((v,i)=>{
    if(i%step===0) text(spectrum?String(+v.hz.toPrecision(5)):String(v.m),x(i),bottom+19,muted,'center',55);
  });
  if(spectrum) line(x(index),top,x(index),bottom,'#9caec0');
  for(const [key,color] of [['R',amber],['T',teal]]){
    c.fillStyle=color;c.strokeStyle=color;c.lineWidth=2;c.beginPath();
    values.forEach((v,i)=>{
      if(spectrum) c.lineTo(x(i),y(v[key]));
      else {
        const b=Math.min(22,.4*(right-left)/values.length);
        c.fillRect(x(i)+(key==='T'?0:-b),y(v[key]),b,bottom-y(v[key]));
      }
    });
    if(spectrum){c.stroke();c.beginPath();c.arc(x(index),y(s[key]),4,0,2*Math.PI);c.fill();}
    c.lineWidth=1;
  }
  canvas.graphicsTooltipAt=(px,py)=>{
    if(px<left||px>right||py<top||py>bottom) return '';
    const pos=(px-left)/(right-left);
    const v=values[spectrum?Math.round(pos*(values.length-1)):Math.min(values.length-1,Math.floor(pos*values.length))];
    return (spectrum?v.hz+' Hz':'m = '+v.m)+'   R '+(100*v.R).toFixed(3)+'%   T '+(100*v.T).toFixed(3)+'%';
  };
}
