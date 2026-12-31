import {angles,channel,orderLabel,spectrum} from './observables.js';

const ink='#ecf4ff',muted='#a4bdd4',amber='#ffbe71',teal='#64e1cf';
const number=n=>Number(n.toPrecision(6));
const label=(n,unit)=>Number.isFinite(n)?number(n)+unit:'—';
export const quantities={power:['Order power','%'],amplitude:['Field magnitude',''],phase:['Phase','°'],theta:['Polar angle','°']};

// The x coordinate is physical, including non-uniform wavelength spacing.
export function plotData(samples,index,view){
  const s=samples[index],sweep=samples.length>1;
  const metric=view.quantity==='phase'&&view.unwrap&&sweep?'unwrapped':view.quantity;
  const scale=metric==='power'?100:1;
  let rows;
  if(sweep){
    rows=spectrum(samples,view.order,view.output).map(v=>({
      x:view.lambda?v.lambda:v.f,index:v.index,current:v.index===index,
      R:v.R?.[metric],T:v.T?.[metric]}));
    if(view.lambda)rows.reverse();
  }else{
    rows=s.orders.filter(o=>o.reflectedOpen||o.transmittedOpen).map((o,i)=>{
      const a=angles(s,o);
      const value=side=>metric==='theta'?a['theta'+side]:channel(s,o,side,view.output)[metric];
      return {x:i,title:orderLabel(o),current:orderLabel(o)===view.order,R:value('R'),T:value('T')};
    });
  }
  if(scale!==1)for(const row of rows)for(const k of ['R','T'])if(row[k]!=null)row[k]*=scale;
  return rows;
}

export function drawAnalysis(canvas,c,w,h,samples,index,view){
  const s=samples[index],sweep=samples.length>1,rows=plotData(samples,index,view);
  const [title,unit]=quantities[view.quantity],active=rows.find(v=>v.current);
  const pol=s.polarization&&view.quantity!=='theta'?'   '+s.polarization+' → '+view.output:'';
  const caption=title+(view.quantity==='phase'&&sweep&&view.unwrap?' (unwrapped)':'')+'   ·   '+view.order+pol;
  const text=(v,x,y,color=muted,size=12,align='left',width=w-24)=>{
    c.fillStyle=color;c.textAlign=align;c.font=size+'px "Segoe UI",sans-serif';c.fillText(v,x,y,Math.max(1,width));
  };
  c.save();
  c.fillStyle='#0c1622';c.fillRect(0,0,w,h);
  canvas.setAttribute('aria-label',caption+' by '+(sweep?(view.lambda?'vacuum wavelength':'frequency'):'diffraction order'));
  canvas.graphicsTooltipAt=null;
  text(caption,16,25,ink,16,'left',w*.49);
  text('R   '+label(active?.R,unit),w*.54,25,amber,14,'left',w*.21);
  text('T   '+label(active?.T,unit),w*.77,25,teal,14,'left',w*.21);
  const valid=rows.flatMap(v=>[v.R,v.T]).filter(Number.isFinite);
  if(!valid.length||h<125||w<270){text(valid.length?'Enlarge the preview.':'No propagating data for this selection.',16,62);c.restore();return;}
  const left=76,right=w-25,top=52,bottom=h-56;
  let lo=Math.min(...valid),hi=Math.max(...valid);
  const margin=(hi-lo)*.1||Math.max(.01,Math.abs(hi)*.08);
  lo=view.quantity==='phase'?lo-margin:Math.max(0,lo-margin);
  hi+=margin;
  const min=rows[0].x,max=rows.at(-1).x;
  const x=v=>sweep?left+(right-left)*(v.x-min)/(max-min||1):left+(right-left)*(v.x+.5)/rows.length;
  const y=v=>bottom-(bottom-top)*(v-lo)/(hi-lo);
  for(let j=0;j<=4;j++){
    const v=lo+(hi-lo)*j/4;
    c.fillStyle='#263b51';c.fillRect(left,y(v),right-left,1);
    text(label(v,unit),left-8,y(v)+4,muted,11,'right',left-12);
  }
  if(active){c.fillStyle='#71879b';c.fillRect(x(active),top,1,bottom-top);}
  for(const [side,color] of [['R',amber],['T',teal]]){
    c.strokeStyle=color;c.fillStyle=color;c.lineWidth=2;c.beginPath();
    let prior;
    for(const r of rows){
      if(!Number.isFinite(r[side])){prior=null;continue;}
      if(sweep&&prior&&!(view.quantity==='phase'&&!view.unwrap&&Math.abs(prior[side]-r[side])>180))
        c.lineTo(x(r),y(r[side]));
      else c.moveTo(x(r),y(r[side]));
      prior=r;
    }
    c.stroke();
    for(const r of rows)if(Number.isFinite(r[side])){
      const offset=sweep?0:(side==='R'?-1:1)*Math.min(5,(right-left)/rows.length*.15);
      c.beginPath();c.arc(x(r)+offset,y(r[side]),r.current?4:2.6,0,2*Math.PI);c.fill();
    }
  }
  const factor=s.frequencyHz>=1e12?1e12:s.frequencyHz>=1e3?1e3:1;
  const axis=!sweep?'Diffraction order':view.lambda?'Vacuum wavelength (nm)':'Frequency ('+(factor===1e12?'THz':factor===1e3?'kHz':'Hz')+')';
  const count=Math.max(2,Math.floor((right-left)/92));
  if(sweep){
    for(let j=0;j<=count;j++){
      const t=j/count;
      text(String(number((min+(max-min)*t)/(view.lambda?1:factor))),left+t*(right-left),bottom+18,muted,11,'center',82);
    }
  }else for(const [i,r] of rows.entries())if(i%Math.ceil(rows.length/count)===0)text(r.title,x(r),bottom+18,muted,11,'center',84);
  text(axis,(left+right)/2,h-11,ink,12,'center');
  c.restore();
}
