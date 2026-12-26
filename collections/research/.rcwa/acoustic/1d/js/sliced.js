import {zeros, identity, mul, solve, add} from '../../matrix.js';

// Integrate the same 1/rho against both pressure gradients. A strip's
// indicator has Fourier coefficient sin(pi*h*fill)/(pi*h) at order h.
// No material convolution is inverted in the transverse stiffness.
function operators({layer,fill,regions},source,X,even) {
  if(regions) return regionOperators(regions,source,X);
  const n=X.length, mass=zeros(n), stiffness=zeros(n);
  const d=source.density/layer.density, beta=d*(source.speed/layer.speed)**2;
  const f=Array.from({length:2*n},(_,h)=>h===0?fill:
    fill===1?0:Math.sin(Math.PI*h*fill)/(Math.PI*h));
  for(let i=0;i<n;i++) for(let j=0;j<n;j++){
    const p=2*(i*n+j), delta=Number(i===j);
    const c=f[Math.abs(i-j)], s=even?f[i+j]:0;
    // Normal incidence and centred geometry: pressure uses cosines,
    // its derivative uses sines. The constant has unit normalization.
    const norm=even?(i?1:Math.SQRT1_2)*(j?1:Math.SQRT1_2):1;
    const F=(c+s)*norm;
    mass[p]=delta+(d-1)*F;
    stiffness[p]=delta+(beta-1)*F-X[i]*X[j]*(delta+(d-1)*(c-s)*norm);
  }
  return [solve(mass,identity(n)),stiffness];
}

// With exp(-i ky y) the h-th coefficient uses exp(+i 2πh y/P).
// Sum the contrasts over disjoint intervals, retaining the complex phase.
function regionOperators(regions,source,X){
  const n=X.length, mass=zeros(n), stiffness=zeros(n);
  const rho=new Float64Array(2*n), beta=new Float64Array(2*n);
  rho[0]=beta[0]=1;
  for(const {lo,hi,material} of regions){
    const d=source.density/material.density,b=d*(source.speed/material.speed)**2;
    for(let h=0;h<n;h++){
      const angle=Math.PI*h*(hi+lo);
      const integral=h?Math.sin(Math.PI*h*(hi-lo))/(Math.PI*h):hi-lo;
      const re=integral*Math.cos(angle),im=integral*Math.sin(angle);
      rho[2*h]+=(d-1)*re;rho[2*h+1]+=(d-1)*im;
      beta[2*h]+=(b-1)*re;beta[2*h+1]+=(b-1)*im;
    }
  }
  for(let i=0;i<n;i++) for(let j=0;j<n;j++){
    const p=2*(i*n+j),t=2*Math.abs(i-j),sign=i>=j?1:-1;
    mass[p]=rho[t];mass[p+1]=sign*rho[t+1];
    stiffness[p]=beta[t]-X[i]*X[j]*mass[p];
    stiffness[p+1]=sign*beta[t+1]-X[i]*X[j]*mass[p+1];
  }
  return [solve(mass,identity(n)),stiffness];
}

// Backward propagation for [p, Z0 vx] has blocks [C,iD; iE,C^†].
// Scale using the product AB, not the large impedance ratio in A alone.
function slab(slice,source,X,even,k0){
  const n=X.length,I=identity(n);
  const [A,B]=operators(slice,source,X,even);
  const AB=mul(A,B);
  let norm=0;
  for(let i=0;i<n;i++){
    let row=0;
    for(let j=0;j<n;j++) row+=Math.abs(AB[2*(i*n+j)])+Math.abs(AB[2*(i*n+j)+1]);
    norm=Math.max(norm,row);
  }
  const depth=k0*slice.depth;
  const steps=Math.max(0,Math.ceil(Math.log2(depth*Math.sqrt(norm)/.5)));
  if(steps>40||!Number.isFinite(steps)) throw Error('The scale or impedance contrast is too large.');
  const h=depth/2**steps;
  let C=I,S=I,term=I;
  for(let j=1;j<=8;j++){
    term=mul(term,AB);
    let peak=0;
    for(let i=0;i<term.length;i++){
      term[i]*=-h*h/(2*j*(2*j-1));
      peak=Math.max(peak,Math.abs(term[i]));
    }
    C=add(C,term);S=add(S,term,1/(2*j+1));
    if(peak<1e-17) break;
  }
  const D=mul(S,A), E=mul(B,S);
  const P=zeros(n), Q=zeros(n);
  // Convert to (p ± Z0 vx)/2 waves, then double in scattering form.
  for(let i=0;i<n;i++) for(let j=0;j<n;j++){
    const t=2*(i*n+j),u=2*(j*n+i);
    P[t]=(C[t]+C[u]-h*(D[t+1]+E[t+1]))/2;
    P[t+1]=(C[t+1]-C[u+1]+h*(D[t]+E[t]))/2;
    Q[t]=(C[t]-C[u]-h*(D[t+1]-E[t+1]))/2;
    Q[t+1]=(C[t+1]+C[u+1]+h*(D[t]-E[t]))/2;
  }
  let T=solve(P,I),R=mul(Q,T);
  for(let j=0;j<steps;j++){
    const u=solve(add(I,mul(R,R),-1),T);
    R=add(R,mul(T,mul(R,u)));T=mul(T,u);
  }
  return {R,T};
}

function apply(m,b){
  const n=b.length/2,c=new Float64Array(2*n);
  for(let i=0;i<n;i++) for(let j=0;j<n;j++){
    const t=2*(i*n+j);
    c[2*i]+=m[t]*b[2*j]-m[t+1]*b[2*j+1];
    c[2*i+1]+=m[t]*b[2*j+1]+m[t+1]*b[2*j];
  }
  return c;
}

export function stack(parts,source,k0,X,incident,Y,onSlice){
  const even=source.angle===0&&!parts.some(s=>s.regions), M=(X.length-1)/2;
  if(even){
    X=X.slice(M);
    incident=incident.slice(2*M);
    for(let i=2;i<incident.length;i++) incident[i]*=Math.SQRT2;
    const reduced=zeros(M+1);
    for(let i=0;i<=M;i++){
      const t=2*(M+i)*(2*M+2),u=2*i*(M+2);
      reduced[u]=Y[t];reduced[u+1]=Y[t+1];
    }
    Y=reduced;
  }
  const n=X.length,I=identity(n);
  let load=solve(add(I,Y),add(I,Y,-1));
  const end=add(I,load),forward=[],cache=new Map();
  const limit=Math.floor(64*1024**2/(2*I.byteLength));
  let transmission=null;
  let done=0;
  for(const slice of parts.reverse()){
    const key=JSON.stringify([slice.layer.id,slice.regions??slice.fill,slice.depth]);
    let block=cache.get(key);
    if(!block){
      block=slab(slice,source,X,even,k0);
      if(cache.size<limit) cache.set(key,block);
    }
    const {R,T}=block;
    const u=solve(add(I,mul(R,load),-1),T);
    if(parts.length<=2*limit) forward.push(u);
    else transmission=transmission?mul(transmission,u):u;
    load=add(R,mul(T,mul(load,u)));
    if(++done%32===0) onSlice?.(done,parts.length);
  }
  const rhs=new Float64Array(2*n);
  for(let i=0;i<2*n;i++) rhs[i]=2*Y[2*Math.floor(i/2)*(n+1)]*incident[i];
  const u=solve(add(add(I,load,-1),mul(Y,add(I,load))),rhs);
  function expand(v){
    if(!even) return v;
    const full=new Float64Array(4*M+2);
    for(let i=-M;i<=M;i++) for(let j=0;j<2;j++)
      full[2*(M+i)+j]=v[2*Math.abs(i)+j]*(i?Math.SQRT1_2:1);
    return full;
  }
  return {
    r:expand(add(apply(add(I,load),u),incident,-1)),
    t:expand(apply(end,transmission?apply(transmission,u):forward.reduceRight((v,m)=>apply(m,v),u)))
  };
}
