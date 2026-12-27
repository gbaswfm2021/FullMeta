import {resizeCanvasForDisplay} from '@fullmeta/module/shared/canvas-size.js';

const rad=Math.PI/180,ink='#e6f1fa',aqua='#67e4cf',blue='#92b9f2',muted='#a2bbd1',line='#30475e',gold='#ffc172';
const fmt=n=>Number(n.toPrecision(6));
const length=x=>Math.abs(x)<1e-5?fmt(x*1e9)+' nm':Math.abs(x)<.001?fmt(x*1e6)+' µm':Math.abs(x)<1?fmt(x*1e3)+' mm':fmt(x)+' m';
export function direction(theta,phi=0,alongX=false){
  const a=theta*rad,b=phi*rad,s=Math.sin(a);
  return alongX?[Math.cos(a),s,0]:[s*Math.cos(b),s*Math.sin(b),Math.cos(a)];
}
export function layerSize(layer,px,py){
  if(layer.shape==='Uniform')return {x:px,y:py,z:layer.ratio*px,circle:false};
  const circle=layer.shape==='Circle';
  const x=layer.fill*(circle?Math.min(px,py):px);
  return {x,y:circle?x:layer.fillY*py,z:layer.ratio*px,circle};
}

function painter(c){
  const text=(s,x,y,color=muted,size=12,align='center',max=500)=>{
    c.fillStyle=color;c.font=size+'px "Segoe UI", sans-serif';c.textAlign=align;
    c.fillText(s,x,y,Math.max(1,max));
  };
  function stroke(x,y,u,v,color=line,weight=1,dash=[]){
    c.strokeStyle=color;c.lineWidth=weight;c.setLineDash(dash);
    c.beginPath();c.moveTo(x,y);c.lineTo(u,v);c.stroke();c.setLineDash([]);
  }
  function arrow(x,y,u,v,color,weight=2){
    stroke(x,y,u,v,color,weight);
    const a=Math.atan2(v-y,u-x);
    c.fillStyle=color;c.beginPath();c.moveTo(u,v);
    for(const d of [-.46,.46])c.lineTo(u-9*Math.cos(a+d),v-9*Math.sin(a+d));
    c.closePath();c.fill();
  }
  function box(x,y,w,h,fill,border){
    c.fillStyle=fill;c.fillRect(x,y,w,h);
    c.strokeStyle=border;c.lineWidth=1;c.strokeRect(x,y,w,h);
  }
  function measure(x,y,u,v,label){
    const vertical=x===u;
    stroke(x,y,u,v,blue);
    for(const [a,b] of [[x,y],[u,v]])stroke(a-(vertical?4:0),b-(vertical?0:4),a+(vertical?4:0),b+(vertical?0:4),blue);
    c.save();c.translate((x+u)/2,(y+v)/2);
    if(vertical)c.rotate(-Math.PI/2);
    text(label,0,vertical?16:-6,blue);c.restore();
  }
  return {text,stroke,arrow,box,measure};
}

function incidence(c,p,left,w,h,theta,phi,vector,alongX=false){
  const {stroke,text,arrow,box}=p;
  const x=left+w/2,y=h*(alongX ? .52 : .59),r=Math.min(w*.36,h*(alongX ? .30 : .36)),a=theta*rad;
  const k=direction(theta,phi,alongX);
  text('Incidence plane',x,25,ink,15);
  const normal=alongX?'+x':'+z';
  if(alongX){
    box(x,y-r,w*.28,2*r,'#193448',line);
    arrow(x-r,y,x+r*.7,y,muted,1);text(normal,x+r*.7,y+17);
    arrow(x-r*Math.cos(a),y+r*Math.sin(a),x,y,gold,2.7);
    if(Math.abs(theta)>2){
      c.beginPath();c.arc(x,y,r*.52,Math.PI-a,Math.PI,a<0);
      c.strokeStyle=gold;c.lineWidth=1;c.stroke();
    }
    text('+y ↑',x+20,y-r+14);
  }else{
    box(x-w*.39,y,w*.78,Math.max(13,r*.26),'#193448',line);
    stroke(x-w*.39,y,x+w*.39,y,aqua);
    stroke(x,y-r-7,x,y+r*.27,muted,1,[4,4]);
    text(normal,x+7,y+r*.24,muted,11,'left');
    arrow(x-r*Math.sin(a),y-r*Math.cos(a),x,y,gold,2.7);
    if(Math.abs(theta)>2){
      c.beginPath();c.arc(x,y,r*.52,-Math.PI/2-a,-Math.PI/2,a<0);
      c.lineWidth=1;c.strokeStyle=gold;c.stroke();
    }
    text(vector?'+ρ →':'+x →',x+w*.36,y-7,muted,11,'right');
  }
  text('θ = '+fmt(theta)+'°'+(vector?'     φ = '+fmt(phi)+'°':''),x,48,gold,14);
  text('k̂  ('+k.map(v=>(Math.abs(v)<.00005?0:v).toFixed(4)).join(', ')+')',x,h-29,ink,12,'center',w-16);
  text(vector?'ρ follows the azimuth from +x toward +y':'Angle from '+normal+' toward '+(alongX?'+y':'+x'),x,h-10,muted,11,'center',w-14);
}
function compass(p,x,y,r,theta,phi){
  p.arrow(x-r,y,x+r,y,muted,1);p.arrow(x,y+r,x,y-r,muted,1);
  p.text('+x',x+r,y+16);p.text('+y',x+14,y-r+8);
  if(Math.abs(theta)>1e-9){
    const a=phi*rad,s=r*.85*Math.sign(theta);
    p.arrow(x,y,x+s*Math.cos(a),y-s*Math.sin(a),gold,2.5);
  }else{p.text('⊗',x,y+6,gold,19);}
}

export function geometryPreview(preview,model,catalog){
  const {previewCanvas:canvas,previewContext:c,selectedPath:path,selectedSchemaProjection:selection,getElement}=preview;
  if(!canvas||!c||!(path?.[1]==='layers'||['Periodicity','Incident wave','Frequency','Wavelength'].includes(selection?.label)))return false;
  const study=model.study,wave=catalog.find(s=>s.ui.name===study.activeWave),medium=model[wave?.ui.group];
  if(!medium||!model.layers?.length)return false;
  const scale=wave.ui.period==='period'?1:wave.ui.period?.[0]==='mul'&&wave.ui.period[1]==='period'?wave.ui.period[2]:NaN;
  const px=medium.period*scale,py=medium.periodY*scale,planar=study.orderY!==undefined;
  const layers=model.layers.map(l=>layerSize(l,px,py));
  const i=path?.[1]==='layers'?path[2]:0,l=layers[i];
  if(!l||!(px>0)||planar&&!(py>0)||layers.some(d=>!(d.z>0&&d.x>=0)||planar&&!(d.y>=0)))return false;
  const vector=wave.equation==='maxwell/1'||wave.equation==='fluid/1';
  const theta=study.angleDeg,phi=vector?study.azimuthDeg??0:0;
  if(!Number.isFinite(theta)||!Number.isFinite(phi)||Math.abs(theta)>=90)return false;
  const {width:w,height:h}=resizeCanvasForDisplay(canvas,c);
  if(w<480||h<207)return false;
  c.save();const p=painter(c),{text,box,measure,stroke}=p;
  c.fillStyle='#0c1622';c.fillRect(0,0,w,h);canvas.graphicsTooltipAt=null;
  const a=w/3,cx=a/2,cy=h*.49;
  stroke(a,10,a,h-8);stroke(2*a,10,2*a,h-8);
  const limit=Math.max(30,h-142);
  const scaleTop=Math.min((a-80)/px,limit/(planar?py:px*.62));
  const dx=px*scaleTop,dy=planar?py*scaleTop:limit,ww=l.x*scaleTop,hh=planar?l.y*scaleTop:dy;
  text('Top view   ·   x–y',cx,25,ink,15);
  box(cx-dx/2,cy-dy/2,dx,dy,'#14293b','#526e86');
  if(l.circle){
    c.beginPath();c.arc(cx,cy,ww/2,0,2*Math.PI);c.fillStyle='#245b61';c.fill();c.strokeStyle=aqua;c.stroke();
  }else box(cx-ww/2,cy-hh/2,ww,hh,'#245b61',aqua);
  measure(cx-dx/2,cy-dy/2-11,cx+dx/2,cy-dy/2-11,'Px  '+length(px));
  if(planar)measure(cx+dx/2+9,cy-dy/2,cx+dx/2+9,cy+dy/2,'Py  '+length(py));
  compass(p,cx,cy,Math.min(52,dy*.42,dx*.44),theta,phi);
  const label=model.layers[i].shape==='Uniform'?'Uniform film':l.circle?'D  '+length(l.x):'Wx  '+length(l.x)+(planar?'    Wy  '+length(l.y):'    invariant in y');
  text(label,cx,h-30,aqua,13,'center',a-16);
  text(Math.abs(theta)<1e-9?'Normal incidence':'Gold arrow shows in-plane direction',cx,h-10,muted,11,'center',a-16);
  const total=layers.reduce((s,v)=>s+v.z,0),sc=Math.min((a-64)/px,limit/total);
  const mid=a+cx,start=cy-total*sc/2;
  text('Central section   ·   x–z',mid,25,ink,15);
  text(wave.planar?.layerMedia&&planar?'Incident   n = '+medium.ambient:'Incident side',mid,start-16,muted,12);
  let y=start;
  layers.forEach((v,j)=>{
    const height=v.z*sc;
    box(mid-px*sc/2,y,px*sc,height,'#14293b',line);
    box(mid-v.x*sc/2,y,v.x*sc,height,j===i?'#245b61':'#33506c',j===i?aqua:blue);
    y+=height;
  });
  p.arrow(mid-px*sc/2-13,start-7,mid-px*sc/2-13,y+8,blue,1.5);
  text('+z',mid-px*sc/2-13,y+21,blue,11);
  text(wave.planar?.layerMedia&&planar?'Exit   n = '+medium.substrate:'Exit side',mid,y+19);
  text('Layer '+(i+1)+' / '+layers.length+'    h  '+length(l.z),mid,h-30,aqua,13,'center',a-16);
  text('Stack thickness  '+length(total),mid,h-10,muted,11,'center',a-16);
  incidence(c,p,2*a,a,h,theta,phi,vector);c.restore();
  canvas.setAttribute('aria-label','Unit cell. '+label+'; thickness '+length(l.z)+'; incidence '+theta+' degrees; azimuth '+phi+' degrees');
  const title=getElement?.('#preview-summary'),note=getElement?.('#geometry-note');
  if(title)title.textContent=study.activeWave+' · Input geometry';
  if(note)note.textContent='Input dimensions before sweeps or optimization. Select Results for calculated power and diffraction orders.';
  return true;
}

export function acousticIncidence(preview,source,two){
  const {previewCanvas:canvas,previewContext:c,getElement}=preview;
  if(!canvas||!c||preview.selectedSchemaProjection?.label!=='Incident wave')return false;
  const {width:w,height:h}=resizeCanvasForDisplay(canvas,c);
  if(w<400||h<190||!Number.isFinite(source.angle))return false;
  c.save();c.fillStyle='#0c1622';c.fillRect(0,0,w,h);
  const p=painter(c),phi=two?source.azimuth:0;
  incidence(c,p,0,two?w/2:w,h,source.angle,phi,two,!two);
  if(two){
    p.stroke(w/2,12,w/2,h-12);
    p.text('Top view   ·   x–y',w*.75,25,ink,15);
    compass(p,w*.75,h*.5,Math.min(w*.18,h*.3),source.angle,phi);
    p.text(source.angle?'In-plane direction':'Normal incidence',w*.75,h-14,gold);
  }
  c.restore();canvas.graphicsTooltipAt=null;
  canvas.setAttribute('aria-label','Acoustic incidence '+source.angle+' degrees from '+(two?'+z':'+x'));
  const title=getElement?.('#preview-summary'),note=getElement?.('#geometry-note');
  if(title)title.textContent='Incident wave';
  if(note)note.textContent=two?'Periodic in x and y. The stack extends along +z.':'Periodic in y. The stack extends along +x. The arrow shows the central propagation direction.';
  return true;
}
