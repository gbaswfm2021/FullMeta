import {zeros,identity,solve,mul,add} from '../../matrix.js';
import {coefficients,operators} from './fourier.js';
import {parseContours} from './geometry.js';
import {slab,apply} from './slab.js';
const rad=Math.PI/180;
function squareSymmetry({cell,study,source,layers}){
  return source.angle===0&&cell.periodX===cell.periodY&&study.mx===study.my&&layers.every(l=>{
    const {rings}=parseContours(l,cell);
    return !rings.length||rings[0].circle?.x===cell.periodX/2&&rings[0].circle?.y===cell.periodY/2;
  });
}
export function issues({cell,study,source,layers}){
  const errors=[];
  if(study.points>1&&study.stopHz<=study.startHz) errors.push('The stop frequency must exceed the start frequency.');
  if(study.port==='Impedance'&&source.angle!==0)errors.push('Local impedance ports require normal incidence.');
  const f=study.points>1?study.stopHz:study.startHz;
  const tilt=Math.sin(source.angle*rad);
  if(study.mx+1<=f*cell.periodX/source.speed*(1+Math.abs(tilt*Math.cos(source.azimuth*rad)))||
     study.my+1<=f*cell.periodY/source.speed*(1+Math.abs(tilt*Math.sin(source.azimuth*rad))))
    errors.push('Increase the truncation orders to include all propagating orders.');
  if(new Set(layers.map(l=>l.id)).size!==layers.length) errors.push('Layer IDs must be unique.');
  for(const layer of layers) try{parseContours(layer,cell);}catch(e){errors.push(e.message);}
  if(!errors.length&&(2*study.mx+1)*(2*study.my+1)>225&&(!squareSymmetry({cell,study,source,layers})||study.mx>19))
    errors.push('General cells support up to 225 harmonics. At normal incidence, square cells with only centred circles or empty layers support M = N ≤ 19.');
  return errors;
}

export function sample(model,hz,maps=model.layers.map(l=>coefficients(l,model)),progress=()=>{}){
  const {source,cell,study,layers}=model;
  const k=2*Math.PI*hz/source.speed, tilt=Math.sin(source.angle*rad);
  const x0=tilt*Math.cos(source.azimuth*rad),y0=tilt*Math.sin(source.azimuth*rad);
  const full=[],local=study.port==='Impedance';
  for(let m=-study.mx;m<=study.mx;m++) for(let n=-study.my;n<=study.my;n++){
    const x=x0+m*source.speed/(hz*cell.periodX),y=y0+n*source.speed/(hz*cell.periodY);
    const q=1-x*x-y*y;
    if(!local&&Math.abs(q)<1e-12) throw Error(hz+' Hz is at cutoff. Adjust the frequency slightly.');
    full.push({m,n,x,y,q});
  }
  let modes=full,groups;
  if(full.length>225){
    if(!squareSymmetry(model)||study.mx>19)throw Error('The requested truncation exceeds the supported range.');
    const orbits=new Map();
    for(const v of full){
      const a=Math.abs(v.m),b=Math.abs(v.n),key=Math.max(a,b)*100+Math.min(a,b);
      if(!orbits.has(key))orbits.set(key,[]);
      orbits.get(key).push(v);
    }
    groups=[...orbits.values()];
    modes=groups.map((g,i)=>{for(const v of g)v.index=i;return g[0];});
  }
  const N=modes.length,I=identity(N),Y=local?I:zeros(N),center=modes.findIndex(o=>!o.m&&!o.n);
  if(!local)modes.forEach(({q},i)=>{Y[2*i*(N+1)+(q<0?1:0)]=q>0?Math.sqrt(q):-Math.sqrt(-q);});
  const total=layers.reduce((s,l)=>s+l.depth,0),z=total*study.plane;
  const parts=[];
  let start=0;
  layers.forEach((l,i)=>{
    const end=start+l.depth;
    if(z>start+1e-12*total&&z<end-1e-12*total){
      parts.push({i,start,end:z},{i,start:z,end});
    }else parts.push({i,start,end});
    start=end;
  });
  // Terminate the stack in the outgoing half-space. Retain the load only
  // at the requested section to reconstruct its total complex pressure.
  let load=solve(add(I,Y),add(I,Y,-1)),atPlane=null;
  const exit=add(I,load),forward=[];
  for(let j=parts.length-1;j>=0;j--){
    const p=parts[j];
    const [A,B]=operators(maps[p.i],modes,groups);
    const {R,T}=slab(A,B,k*(p.end-p.start));
    const U=solve(add(I,mul(R,load),-1),T);
    forward[j]=U;
    load=add(R,mul(T,mul(load,U)));
    if(Math.abs(z-p.start)<=1e-12*total) atPlane={index:j,pressure:add(I,load)};
    progress(parts.length-j,parts.length);
  }
  const inc=Math.sqrt(modes[center].q),rhs=new Float64Array(2*N);
  rhs[2*center]=2*inc;
  let u=solve(add(add(I,load,-1),mul(Y,add(I,load))),rhs);
  const r=apply(add(I,load),u);
  r[2*center]-=1;
  let field;
  forward.forEach((U,j)=>{
    if(j===atPlane?.index) field=apply(atPlane.pressure,u);
    u=apply(U,u);
  });
  const t=apply(exit,u);
  field??=t;
  let R=0,T=0;
  const orders=full.map(({m,n,x,y,q,index},j)=>{
    const i=index??j,size=groups?.[i].length??1;
    const pair=v=>[v[2*i]/Math.sqrt(size),v[2*i+1]/Math.sqrt(size)];
    const power=v=>(local?1:q>0?Math.sqrt(q)/inc:0)*(v[2*i]**2+v[2*i+1]**2)/size;
    const a=power(r),b=power(t);R+=a;T+=b;
    return {m,n,kx:k*x,ky:k*y,angle:q>0?Math.acos(Math.sqrt(q))/rad:null,
      azimuth:q>0&&x*x+y*y>1e-24?Math.atan2(y,x)/rad:null,R:a,T:b,r:pair(r),t:pair(t),p:pair(field)};
  });
  const error=Math.abs(1-R-T);
  if(!(error<1e-5)||!field.every(Number.isFinite)) throw Error('Numerical error exceeds tolerance. Check the materials and truncation orders.');
  return {hz,R,T,error,z,orders};
}
export function pressure(s,x,y){
  let re=0,im=0;
  for(const {kx,ky,p:[a,b]} of s.orders){
    const phi=kx*x+ky*y,c=Math.cos(phi),d=Math.sin(phi);
    re+=a*c+b*d;im+=b*c-a*d;
  }
  return [re,im];
}
export function sweep(model,done=()=>{},progress){
  const errors=issues(model);
  if(errors.length) throw Error(errors[0]);
  const maps=model.layers.map(l=>coefficients(l,model));
  const {startHz,stopHz,points}=model.study;
  return Array.from({length:points},(_,i)=>{
    const s=sample(model,startHz+(stopHz-startHz)*i/Math.max(1,points-1),maps,progress);
    done(i+1);return s;
  });
}
