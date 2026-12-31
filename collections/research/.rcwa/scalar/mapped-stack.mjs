// Symmetric face admittance of one patterned slab. A plain transpose
// (not a Hermitian transpose) is required for reciprocal absorbing media.
import {add,identity,mul,size,solve,zeros} from '../acoustic/matrix.js';
import {apply} from '../acoustic/2d/js/slab.js';

export class FaceDegeneracy extends Error {}

const product=([a,b],[c,d])=>[a*c-b*d,a*d+b*c];
const plus=([a,b],[c,d],s=1)=>[a+s*c,b+s*d];
function divide([a,b],[c,d]){
  const q=c*c+d*d;
  if(!(q>1e-28))throw new FaceDegeneracy('Degenerate film admittance');
  return [(a*c+b*d)/q,(b*c-a*d)/q];
}

// Exact, decaying propagation through all lower uniform films. Only the
// constant mode needs a transmitted field. Higher modes terminate the brick.
function substrate(modes,films,k,exit){
  const n=modes.length,Y=zeros(n);
  let transmission;
  for(let i=0;i<n;){
    const {x,y}=modes[i],u=x*x+y*y,both=x!==0&&y!==0;
    const d=exit-u;
    if(i&&d>=-1e-10)throw Error('Mapped exterior mode near cutoff');
    const q=i?[0,-Math.sqrt(-d)]:[Math.sqrt(exit),0];
    const loads=[q,divide([exit,0],q)];
    let tr=[1,0];
    for(let j=films.length-1;j>=0;j--){
      const l=films[j],e=l.r.b;
      const a=e[0]-u,b=e[1],r=Math.hypot(a,b);
      const re=Math.sqrt(Math.max(0,(r+a)/2)),im=Math.sqrt(Math.max(0,(r-a)/2));
      // Avoid cancellation on either side of the real axis.
      const z=a>=0?[re,b/(2*re)]:[Math.abs(b)/(2*im),b>0?im:-im];
      if(!(r>1e-20)||z[1]>0)throw new FaceDegeneracy('Film at cutoff or with gain');
      const h=k*l.thickness,v=Math.exp(h*z[1]);
      const f=[v*Math.cos(h*z[0]),-v*Math.sin(h*z[0])];
      const ys=[z,divide(e,z)];
      for(let a=0;a<2;a++){
        const q=ys[a],rho=divide(plus(q,loads[a],-1),plus(q,loads[a]));
        const round=product(product(rho,f),f),den=plus([1,0],round);
        if(!i&&!a)tr=product(tr,divide(product(f,plus([1,0],rho)),den));
        loads[a]=divide(product(q,plus([1,0],round,-1)),den);
      }
    }
    if(!i)transmission=tr;
    const dim=both?2:1;
    for(let a=0;a<dim;a++)for(let b=0;b<dim;b++){
      const w=u?(a?y:x)*(b?y:x)/u:0;
      for(let c=0;c<2;c++)Y[2*((i+a)*n+i+b)+c]=(a===b?loads[0][c]:0)+w*(loads[1][c]-loads[0][c]);
    }
    i+=dim;
  }
  return {Y,transmission};
}

// Factor [A B; B^T 0] in four-pivot panels. The final lower block is
// -B^T A^-1 B. Complex symmetry requires transpose, not conjugation.
// Pad only A by a decoupled identity. Workspace belongs to one sector.
export function createSandwich(n){
  const p=4*Math.ceil(n/4),end=2*(p+n),W=new Float64Array(p*end);
  const C=zeros(n),inv=new Float64Array(8);
  return function sandwich(A,B){
    C.fill(0);
    for(let i=0;i<n;i++){
      const u=i*end,v=i*2*n;
      W.set(A.subarray(v+2*i,v+2*n),u+2*i);
      W.fill(0,u+2*n,u+2*p);
      W.set(B.subarray(v,v+2*n),u+2*p);
    }
    W.fill(0,n*end);
    for(let i=n;i<p;i++)W[i*end+2*i]=1;
    for(let k=0;k<p;k+=4){
      const a=k*end,b=a+end,c=b+end,d=c+end;
      for(let h=0;h<4;h++){
        const row=a+h*end,t=row+2*(k+h);
        const den=W[t]**2+W[t+1]**2;
        if(!(den>1e-24))throw new FaceDegeneracy('Ill-conditioned face pivot');
        const pr=inv[2*h]=W[t]/den,pi=inv[2*h+1]=-W[t+1]/den;
        for(let i=k+h+1;i<k+4;i++){
          const r=W[row+2*i],s=W[row+2*i+1],x=r*pr-s*pi,y=s*pr+r*pi;
          for(let j=2*i,u=i*end+j;j<end;j+=2,u+=2){
            const re=W[row+j],im=W[row+j+1];
            W[u]-=x*re-y*im;W[u+1]-=x*im+y*re;
          }
        }
      }
      // Fuse the four outer products while each destination is in registers.
      for(let i=k+4;i<p+n;i++){
        const t=2*i;
        const x0=W[a+t]*inv[0]-W[a+t+1]*inv[1],y0=W[a+t+1]*inv[0]+W[a+t]*inv[1];
        const x1=W[b+t]*inv[2]-W[b+t+1]*inv[3],y1=W[b+t+1]*inv[2]+W[b+t]*inv[3];
        const x2=W[c+t]*inv[4]-W[c+t+1]*inv[5],y2=W[c+t+1]*inv[4]+W[c+t]*inv[5];
        const x3=W[d+t]*inv[6]-W[d+t+1]*inv[7],y3=W[d+t+1]*inv[6]+W[d+t]*inv[7];
        const dst=i<p?W:C;
        for(let j=t,u=i<p?i*end+t:2*(i-p)*(n+1);j<end;j+=2,u+=2){
          let r=dst[u],s=dst[u+1];
          r-=x0*W[a+j]-y0*W[a+j+1];s-=x0*W[a+j+1]+y0*W[a+j];
          r-=x1*W[b+j]-y1*W[b+j+1];s-=x1*W[b+j+1]+y1*W[b+j];
          r-=x2*W[c+j]-y2*W[c+j+1];s-=x2*W[c+j+1]+y2*W[c+j];
          r-=x3*W[d+j]-y3*W[d+j+1];s-=x3*W[d+j+1]+y3*W[d+j];
          dst[u]=r;dst[u+1]=s;
        }
      }
    }
    for(let i=0;i<n;i++)for(let j=i;j<n;j++){
      const u=2*(i*n+j),v=2*(j*n+i);
      C[v]=C[u]=-C[u];C[v+1]=C[u+1]=-C[u+1];
    }
    return C;
  };
}

function faces(U,V,depth,sandwich){
  const n=size(U),UV=mul(U,V);
  let norm=0;
  for(let i=0;i<n;i++){
    let r=0;
    for(let j=2*n*i;j<2*n*(i+1);j++)r+=Math.abs(UV[j]);
    norm=Math.max(r,norm);
  }
  const steps=Math.max(0,Math.ceil(Math.log2(depth*Math.sqrt(norm)/.012)));
  if(!(steps<=40))throw Error('Invalid face scale');
  const h=depth/2**steps,h2=h*h;
  // D = -i U^-1 sqrt(UV) cot(h sqrt(UV)), S = D + F
  //   = i U^-1 sqrt(UV) tan(h sqrt(UV)/2). Keep S separately to
  // avoid losing the small symmetric excitation in a thin section.
  const W=mul(V,UV),Z=mul(W,UV);
  let D;
  try{D=solve(U,identity(n));}
  catch(error){
    if(error.message.startsWith('Singular matrix'))throw new FaceDegeneracy('Singular constitutive block');
    throw error;
  }
  const S=zeros(n);
  for(let i=0;i<D.length;i+=2){
    const r=D[i],s=D[i+1];
    D[i]=s/h-h*(V[i+1]/3+h2*(W[i+1]/45+h2*2*Z[i+1]/945));
    D[i+1]=-r/h+h*(V[i]/3+h2*(W[i]/45+h2*2*Z[i]/945));
    S[i]=-h*(V[i+1]/2+h2*(W[i+1]/24+h2*Z[i+1]/240));
    S[i+1]=h*(V[i]/2+h2*(W[i]/24+h2*Z[i]/240));
  }
  for(let j=0;j<steps;j++){
    const C=sandwich(D,S);
    for(let i=0;i<D.length;i++){
      S[i]=2*S[i]-C[i];
      D[i]=(D[i]+S[i])/2;
    }
  }
  return [D,add(S,D,-1)];
}

export function mappedStack(modes,layers,k,exit,top,operators,cache,key){
  const {Y,transmission}=substrate(modes,layers.slice(1),k,exit);
  const sandwich=createSandwich(modes.length);
  let pair=cache?.get(key);
  if(!pair){
    pair=faces(...operators(),k*layers[0].thickness,sandwich);
    if(cache){
      if(cache.size>=2)cache.delete(cache.keys().next().value);
      cache.set(key,pair);
    }
  }
  const [D,F]=pair;
  const bottom=add(D,Y);
  const H=add(add(D,top),sandwich(bottom,F),-1);
  const rhs=new Float64Array(2*modes.length);rhs[0]=2;
  const u=solve(H,rhs),b=solve(bottom,apply(F,u));
  const r=[u[0]-1,u[1]],t=product(transmission,[-b[0],-b[1]]);
  if(![...r,...t].every(Number.isFinite))throw Error('Non-finite face field');
  return {r,t};
}
