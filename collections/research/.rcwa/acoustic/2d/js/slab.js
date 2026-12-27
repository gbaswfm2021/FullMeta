import {zeros,identity,mul,solve,add,size} from '../../matrix.js';
// Backward propagation for [p, Z0 vz] has blocks [C,iD; iE,C^†].
// Scale using the product AB, not the large impedance ratio in A alone.
// Hermitian operators use the adjoint. Complex symmetric operators
// (centred, possibly lossy strips) require the plain transpose instead.
export function slab(A,B,depth,complexSymmetric=false){
  const n=Math.sqrt(A.length/2),I=identity(n);

  const AB=mul(A,B);
  let norm=0;
  for(let i=0;i<n;i++){
    let row=0;
    for(let j=0;j<n;j++) row+=Math.abs(AB[2*(i*n+j)])+Math.abs(AB[2*(i*n+j)+1]);
    norm=Math.max(norm,row);
  }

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
    const imagAdjoint=complexSymmetric ? -C[u+1] : C[u+1];
    P[t]=(C[t]+C[u]-h*(D[t+1]+E[t+1]))/2;
    P[t+1]=(C[t+1]-imagAdjoint+h*(D[t]+E[t]))/2;
    Q[t]=(C[t]-C[u]-h*(D[t+1]-E[t+1]))/2;
    Q[t+1]=(C[t+1]+imagAdjoint+h*(D[t]-E[t]))/2;
  }
  let T=solve(P,I),R=mul(Q,T);
  for(let j=0;j<steps;j++){
    const u=solve(add(I,mul(R,R),-1),T);
    R=add(R,mul(T,mul(R,u)));T=mul(T,u);
  }
  return {R,T};
}

export function apply(m,b){
  const n=b.length/2,c=new Float64Array(2*n);
  for(let i=0;i<n;i++) for(let j=0;j<n;j++){
    const t=2*(i*n+j);
    c[2*i]+=m[t]*b[2*j]-m[t+1]*b[2*j+1];
    c[2*i+1]+=m[t]*b[2*j+1]+m[t+1]*b[2*j];
  }
  return c;
}

// d[field;flux]/dz = -ik [0 U; V 0] [field;flux].
// Each port relates outgoing flux to its field by a matrix admittance.
// Build the stack once and solve all incident columns in one factorization.
export function propagate(k,layers,operators,left,right,inputs,
  {complexSymmetric=true,section=-1,progress}={}){
  let atSection;
  const n=size(left),I=identity(n);
  let load=solve(add(I,right),add(I,right,-1));
  const exit=add(I,load),forward=[];
  for(let i=layers.length-1;i>=0;i--){
    const l=layers[i],[U,V]=operators(l);
    const {R,T}=slab(U,V,k*l.thickness,complexSymmetric);
    forward[i]=solve(add(I,mul(R,load),-1),T);
    load=add(R,mul(T,mul(load,forward[i])));
    if(i===section)atSection=add(I,load);
    progress?.(layers.length-i,layers.length);
  }
  const entry=add(I,load),count=inputs.length;
  const rhs=new Float64Array(2*n*count);
  inputs.forEach((input,j)=>{
    const f=apply(left,input);
    for(let i=0;i<n;i++)for(let c=0;c<2;c++)rhs[2*(i*count+j)+c]=2*f[2*i+c];
  });
  const solution=solve(add(add(I,load,-1),mul(left,entry)),rhs);
  return inputs.map((input,j)=>{
    let u=new Float64Array(2*n);
    for(let i=0;i<n;i++)for(let c=0;c<2;c++)u[2*i+c]=solution[2*(i*count+j)+c];
    const r=add(apply(entry,u),input,-1);
    let field;
    for(let i=0;i<forward.length;i++){
      if(i===section)field=apply(atSection,u);
      u=apply(forward[i],u);
    }
    const t=apply(exit,u);
    if(!r.every(Number.isFinite)||!t.every(Number.isFinite))throw Error('Non-finite outgoing field');
    return {r,t,field:field??t};
  });
}
