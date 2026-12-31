// Two equal-speed wave fields coupled by a restoring force.
// The sum is free and the difference has cutoff fc. Both ports are free.
export const id='coupled';
const square=d=>new Float64Array(2*d*d);
export function medium({speed,cutoff}){
  if(!Number.isFinite(speed)||speed<=0||!Number.isFinite(cutoff)||cutoff<0)
    throw Error('Require positive speed and nonnegative cutoff');
  return {speeds:[speed,speed],cutoff};
}
export function port({grid,medium,speed}){
  if(medium.cutoff!==0||medium.speeds[0]!==speed)throw Error('Use identical free ports');
  const n=grid.X.length,d=2*n,F=square(d),G=square(d),flux=new Float64Array(d);
  for(let i=0;i<d;i++){
    const j=i%n,h=2*i*(d+1),q2=1-grid.X[j]**2-grid.Y[j]**2;
    if(Math.abs(q2)<1e-12)throw Error('Grazing order. Shift frequency or angle.');
    F[h]=1;
    if(q2>0)flux[i]=G[h]=Math.sqrt(q2);
    else G[h+1]=-Math.sqrt(-q2);
  }
  return {F,G,flux};
}
export function assemble({grid,layer,r,g,frequencyHz,speed,materialMatrix}){
  if([r,g].some(m=>m.speeds[0]!==speed))throw Error('Use uniform wave speed');
  const weight=m=>[0.5*(m.cutoff/frequencyHz)**2,0];
  const C=materialMatrix(layer,grid,weight(r),weight(g));
  const n=grid.X.length,d=2*n,U=square(d),V=square(d);
  for(let i=0;i<d;i++){
    const j=i%n,h=2*i*(d+1);
    U[h]=1;
    V[h]=1-grid.X[j]**2-grid.Y[j]**2;
    for(let col=0;col<d;col++){
      const same=(i<n)===(col<n);
      V[2*(i*d+col)]+=(same?-1:1)*C[2*(j*n+col%n)];
    }
  }
  return [U,V];
}
