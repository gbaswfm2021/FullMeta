import {parseContours,polygonSlices} from './polygon.js';
import {stack} from './sliced.js';
import {cylinder} from './cylinder.js';
import {zeros} from '../../matrix.js';

export function issues({cell,source,study,layers}) {
  const errors=[];
  if(study.method==='SlicedImpedance' && source.angle!==0) errors.push('Local impedance ports require zero phase shift per period. Set the incidence angle to 0°.');
  if(study.method==='Circular' && (layers.length!==1||layers[0].shape!=='Cylinder'))
    errors.push('Circular supports only a single row of cylinders. Use Sliced for multiple layers.');
  if(study.method==='Circular' && study.order>32) errors.push('Circular requires M ≤ 32.');
  if(study.points>1 && study.stopHz<=study.startHz) errors.push('The stop frequency must exceed the start frequency.');
  if(layers.some(l=>l.shape==='Cylinder' && l.depth>cell.period)) errors.push('The cylinder diameter cannot exceed the period.');
  if(new Set(layers.map(l=>l.id)).size!==layers.length) errors.push('Layer IDs must be unique.');
  const maxF=study.points===1?study.startHz:study.stopHz;
  const required=Math.floor(maxF*cell.period/source.speed*(1+Math.abs(Math.sin(source.angle*Math.PI/180)))+1e-10);
  if(study.order<required) errors.push('To retain all propagating orders, increase M to '+required+' or reduce the frequency, period or angle.');
  for(const layer of layers) if(layer.shape==='Polygon'){
    try {parseContours(layer,cell.period);}catch(error){errors.push(error.message);}
  }
  if(layers.reduce((s,l)=>s+(l.shape==='Strip'?1:l.slices),0)>2048) errors.push('The total slice count cannot exceed 2048.');
  return errors;
}

export function slices({layers,cell}) {
  return layers.flatMap(layer=>{
    if(layer.shape==='Polygon') return polygonSlices(layer,cell.period);
    const count=layer.shape==='Cylinder'?layer.slices:1;
    return Array.from({length:count},(_,i)=>{
      if(layer.shape!=='Cylinder') return {layer,depth:layer.depth,fill:layer.fill};
      // Cluster axial samples near the two vertical tangencies.
      const j=Math.min(i,count-1-i);
      const lo=Math.cos(Math.PI*j/count), hi=Math.cos(Math.PI*(j+1)/count);
      return {layer,depth:layer.depth*(lo-hi)/2,
        fill:layer.depth/cell.period*Math.sqrt(1-((lo+hi)/2)**2)};
    });
  });
}

export function sample(model,hz,onSlice) {
  const {cell,study,source}=model, M=study.order, n=2*M+1;
  const k0=2*Math.PI*hz/source.speed, sin=Math.sin(source.angle*Math.PI/180);
  const X=Array.from({length:n},(_,i)=>sin+(i-M)*2*Math.PI/(k0*cell.period));
  const Y=zeros(n), incident=new Float64Array(2*n);
  const local=study.method==='SlicedImpedance';
  let input=0;
  for(let i=0;i<n;i++){
    const q=1-X[i]**2, p=2*i*(n+1);
    if(local){
      // Local v_n=(p-2 p_inc)/Z0 projects to unit admittance for every order.
      Y[p]=1;
      let a=Number(i===M);
      if(source.kind==='Gaussian'){
        a=0;
        const count=8192,span=Math.min(1,18*source.width/cell.period);
        for(let j=0;j<count;j++){
          const u=((j+.5)/count-.5)*span;
          a+=Math.exp(-.5*(cell.period*u/source.width)**2)*Math.cos(2*Math.PI*(i-M)*u)*span/count;
        }
      }
      incident[2*i]=a;input+=a*a;
      continue;
    }
    if(Math.abs(q)<1e-12) throw Error(hz+' Hz coincides with a diffraction cutoff. Adjust the frequency slightly.');
    if(q<0){Y[p+1]=-Math.sqrt(-q);continue;}
    const y=Y[p]=Math.sqrt(q);
    const a=source.kind==='Plane'?Number(i===M):Math.sqrt(2*Math.PI)*source.width/cell.period*
      Math.exp(-.5*(2*Math.PI*(i-M)*source.width/cell.period)**2);
    const phase=-k0*y*source.distance;
    incident[2*i]=a*Math.cos(phase);incident[2*i+1]=a*Math.sin(phase);
    input+=y*a*a;
  }
  const parts=study.method==='Circular'?null:slices(model);
  if(local&&source.distance>0){
    const buffer={layer:{...source,id:'@ambient'},depth:source.distance,fill:0};
    parts.unshift(buffer);parts.push(buffer);
  }
  const {r,t}=parts?stack(parts,source,k0,X,incident,Y,onSlice):cylinder(model,k0,X,incident);
  let R=0,T=0;
  const orders=X.map((x,i)=>{
    const flux=Y[2*i*(n+1)]/input;
    const power=a=>flux*(a[2*i]**2+a[2*i+1]**2);
    R+=power(r);T+=power(t);
    return {m:i-M,angle:Math.abs(x)<1?Math.asin(x)*180/Math.PI:null,R:power(r),T:power(t),
      r:[r[2*i],r[2*i+1]],t:[t[2*i],t[2*i+1]]};
  });
  const error=Math.abs(1-R-T);
  if(!(error<1e-5)) throw Error(hz+' Hz exceeds the energy balance tolerance. Check the materials and truncation order.');
  return {hz,R,T,error,orders};
}

export function sweep(model,progress=()=>{},onSlice) {
  const errors=issues(model);
  if(errors.length) throw Error(errors[0]);
  const {startHz,stopHz,points}=model.study;
  return Array.from({length:points},(_,i)=>{
    const value=sample(model,startHz+(stopHz-startHz)*i/Math.max(points-1,1),onSlice);
    progress(i+1);return value;
  });
}
