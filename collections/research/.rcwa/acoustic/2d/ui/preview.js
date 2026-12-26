import {materialColor,parseContours} from '../js/geometry.js';
import {resizeCanvasForDisplay} from '@fullmeta/module/shared/canvas-size.js';
import {pressure} from '../js/solver.js';

export function draw({previewCanvas:canvas,previewContext:c,selectedPath},{model,samples,index,status}){
  if(!canvas||!c) return;
  const {width:w,height:h}=resizeCanvasForDisplay(canvas,c);
  c.fillStyle='#0c141e';c.fillRect(0,0,w,h);
  c.font='12px "Segoe UI", sans-serif';c.textAlign='center';
  const text=(t,x,y,color='#c3d9ec')=>{c.fillStyle=color;c.fillText(t,x,y,w/3-10);};
  const s=samples[index],cell=model?.cell;
  if(!cell||!model.layers?.length||w<50||h<70) return;
  const {periodX:a,periodY:b}=cell;
  if(!(a>0&&b>0)) return;
  let depth=0;
  const active=model.layers.find(l=>(depth+=l.depth)>=(s?.z||0));
  const layer=(selectedPath?.[1]==='layers'&&model.layers[selectedPath[2]])||active||model.layers.at(-1);
  const scale=Math.min((w/3-26)/a,(h-66)/b),dx=a*scale,dy=b*scale;
  const y=(h+dy)/2,x=(w/3-dx)/2,u=x+w/3;
  text(layer.name,w/6,19,'#69dbc5');
  text('x →  '+a+' m    ·    y ↑  '+b+' m',w/6,h-10);
  c.fillStyle='#24354b';c.fillRect(x,y-dy,dx,dy);
  let rings;
  try{rings=parseContours(layer,cell).rings;}catch{return;}
  for(const {points,material} of rings){
    c.beginPath();
    for(const [i,j] of points)c.lineTo(x+i*dx,y-j*dy);
    c.closePath();c.fillStyle=material?materialColor(material.name):'#24354b';c.fill('evenodd');
  }
  c.strokeStyle='#93adc6';c.strokeRect(x,y-dy,dx,dy);
  if(!s){text(status,w/2,h/2);return;}
  text('|p|  ·  z = '+Number(s.z.toPrecision(5))+' m',w/2,19,'#69dbc5');
  const n=64,v=[];
  for(let j=0;j<n;j++) for(let i=0;i<n;i++)
    v.push(Math.hypot(...pressure(s,a*i/n,b*j/n)));
  const min=Math.min(...v),max=Math.max(...v);
  const color=t=>'hsl('+(224-186*t)+' 80% '+(26+38*t)+'%)';
  v.forEach((p,k)=>{
    c.fillStyle=color(max-min<1e-10?.5:(p-min)/(max-min));
    c.fillRect(u+k%n*dx/n,y-(1+Math.floor(k/n))*dy/n,dx/n+.5,dy/n+.5);
  });
  for(let i=0;i<n;i++){
    c.fillStyle=color(i/(n-1));c.fillRect(u+i*dx/n,h-27,dx/n+.5,4);
  }
  text(min.toPrecision(4)+'  –  '+max.toPrecision(4)+' Pa',w/2,h-8);
  const left=2*w/3+15,width=w/3-30,mid=5*w/6;
  const sweep=samples.length>1;
  const rows=sweep?samples:s.orders.filter(o=>o.angle!==null);
  text(sweep?'Frequency response · Hz':'Propagating orders · (m, n)',mid,19);
  const pitch=width/rows.length;
  rows.forEach((o,i)=>{
    const X=left+(i+.5)*pitch;
    if(sweep&&i===index){c.fillStyle='#263953';c.fillRect(X-pitch/2,30,pitch,h-70);}
    for(const [value,color,offset] of [[o.R,'#ffb765',-.36],[o.T,'#5ce2ca',0]]){
      c.fillStyle=color;c.fillRect(X+offset*pitch,h-42,pitch*.36,-(h-76)*Math.sqrt(value));
    }
    if(i%Math.ceil(40/pitch)===0) text(sweep?String(+o.hz.toFixed(1)):o.m+','+o.n,X,h-27);
  });
  text('√R',mid-24,h-8,'#ffb765');text('√T',mid+24,h-8,'#5ce2ca');
}
