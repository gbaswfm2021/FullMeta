import {zeros,identity,mul,solve,add} from '../../matrix.js';
// Backward propagation for [p, Z0 vz] has blocks [C,iD; iE,C^†].
// Scale using the product AB, not the large impedance ratio in A alone.
export function slab(A,B,depth){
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

export function apply(m,b){
  const n=b.length/2,c=new Float64Array(2*n);
  for(let i=0;i<n;i++) for(let j=0;j<n;j++){
    const t=2*(i*n+j);
    c[2*i]+=m[t]*b[2*j]-m[t+1]*b[2*j+1];
    c[2*i+1]+=m[t]*b[2*j+1]+m[t+1]*b[2*j];
  }
  return c;
}
