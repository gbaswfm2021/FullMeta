import {zeros,identity,mul,solve,add} from '../acoustic/matrix.js';
import {materialMatrix} from './lattice.mjs';

// Orthonormal mirror modes for centred isotropic cells at normal incidence.
// The driven component is even/even and the other component is odd/odd.
export function sector({mx,my,X},drive){
  const basis=[],ny=2*my+1;
  for(let a=0;a<2;a++){
    const odd=Number(a!==drive);
    for(let m=odd;m<=mx;m++)for(let n=odd;n<=my;n++){
      const row=[],scale=1/Math.sqrt((m?2:1)*(n?2:1));
      for(const x of m?[1,-1]:[1])for(const y of n?[1,-1]:[1])
        row.push([a*X.length+(mx+x*m)*ny+my+y*n,scale*(odd?x*y:1)]);
      basis.push(row);
    }
  }
  return basis;
}

export function compress(A,basis){
  if(!basis)return A;
  const N=Math.sqrt(A.length/2),n=basis.length,B=zeros(n);
  for(let i=0;i<n;i++)for(let j=0;j<n;j++){
    const p=2*(i*n+j);
    for(const [u,x] of basis[i])for(const [v,y] of basis[j]){
      const q=2*(u*N+v);
      B[p]+=x*y*A[q];B[p+1]+=x*y*A[q+1];
    }
  }
  return B;
}

// Fourier coefficients of the normal projector, integrated on a quadrant.
// Match the native solver's midpoint grid and odd cross-component parity.
export function projector(l,{mx,my,period:px,periodY:py,labels},basis,minGrid=128){
  const nx=2*mx+1,ny=2*my+1,n=labels.length,g=Math.max(minGrid,4*Math.max(nx,ny));
  const xx=new Float64Array(n),xy=new Float64Array(n);
  const trig=f=>Array.from({length:g},(_,i)=>Float64Array.from({length:Math.max(nx,ny)},(_,h)=>f(Math.PI*(i+.5)*h/g)));
  const c=trig(Math.cos),s=trig(Math.sin);
  for(let j=0;j<g;j++){
    const a=new Float64Array(nx),b=new Float64Array(nx),y=(j+.5)/(2*g);
    for(let i=0;i<g;i++){
      const x=(i+.5)/(2*g);
      let u=x*px,v=y*py;
      if(l.shape==='Rectangle'){
        if(l.fillY===1){u=1;v=0;}
        else if(l.fill===1){u=0;v=1;}
        else{
          u=Math.abs(y-l.fillY/2)*py*Math.sin(2*Math.PI*x);
          v=Math.abs(x-l.fill/2)*px*Math.sin(2*Math.PI*y);
        }
      }
      const d=u*u+v*v;
      for(let h=0;h<nx;h++){
        a[h]+=(d?u*u/d:.5)*c[i][h];
        b[h]-=(d?u*v/d:0)*s[i][h];
      }
    }
    for(let h=0;h<nx;h++)for(let k=0;k<ny;k++){
      xx[h*ny+k]+=a[h]*c[j][k]/(g*g);
      xy[h*ny+k]+=b[h]*s[j][k]/(g*g);
    }
  }
  return projectReal(n,basis,(u,v)=>{
    const i=u%n,j=v%n,m=labels[i].m-labels[j].m,k=labels[i].n-labels[j].n;
    const h=Math.abs(m)*ny+Math.abs(k);
    if((u<n)!==(v<n))return xy[h]*Math.sign(m*k);
    return u<n?xx[h]:Number(i===j)-xx[h];
  });
}

// Project real symmetric operators directly into each mirror sector.
// No full (2N)^2 complex projector or duplicated indicator is materialized.
function projectReal(n,basis,entry){
  const N=basis?.length??2*n,A=zeros(N);
  for(let i=0;i<N;i++)for(let j=0;j<=i;j++){
    let value=0;
    if(basis){
      for(const [u,x] of basis[i])for(const [v,y] of basis[j])value+=x*y*entry(u,v);
    }else value=entry(i,j);
    A[2*(i*N+j)]=A[2*(j*N+i)]=value;
  }
  return A;
}

// Real symmetric cyclic Jacobi eigensolve for W = sqrt(X - X^2).
// Only binary indicator eigenvalues within roundoff of [0,1] may be clipped.
function weight(X,n){
  const A=new Float64Array(n*n),Q=new Float64Array(n*n);
  for(let i=0;i<n*n;i++){A[i]=X[2*i];Q[i]=Number(i%(n+1)===0);}
  for(let sweep=0;sweep<60;sweep++){
    let changed=false;
    for(let i=0;i<n;i++)for(let j=i+1;j<n;j++){
      const ii=i*n+i,jj=j*n+j,ij=i*n+j,b=A[ij];
      if(Math.abs(b)<2e-15)continue;
      changed=true;
      const tau=(A[jj]-A[ii])/(2*b),t=(tau<0?-1:1)/(Math.abs(tau)+Math.hypot(1,tau));
      const c=1/Math.hypot(1,t),s=c*t;
      A[ii]-=t*b;A[jj]+=t*b;A[ij]=A[j*n+i]=0;
      for(let k=0;k<n;k++){
        const p=k*n+i,q=k*n+j;
        if(k!==i&&k!==j){
          const x=A[p],y=A[q];
          A[p]=A[i*n+k]=c*x-s*y;A[q]=A[j*n+k]=s*x+c*y;
        }
        const x=Q[p],y=Q[q];
        Q[p]=c*x-s*y;Q[q]=s*x+c*y;
      }
    }
    if(!changed)break;
    if(sweep===59)throw Error('NVF indicator eigensolve failed');
  }
  const W=zeros(n);
  for(let k=0;k<n;k++){
    const a=A[k*n+k];
    if(!(a>=-1e-8&&a<=1+1e-8))throw Error('Invalid NVF indicator spectrum');
    const w=Math.sqrt(Math.max(0,a*(1-a)));
    for(let i=0;i<n;i++){
      const x=w*Q[i*n+k];
      if(x)for(let j=0;j<n;j++)W[2*(i*n+j)]+=x*Q[j*n+k];
    }
  }
  return W;
}

// Passive auxiliary-field elimination. Complex symmetry requires transpose,
// without conjugation, for the return coupling.
export function correction(l,grid,basis){
  const n=grid.X.length,N=basis?.length??2*n;
  const indicator=materialMatrix(l,grid,[1,0],[0,0]);
  const X=projectReal(n,basis,(u,v)=>(u<n)===(v<n)?indicator[2*((u%n)*n+v%n)]:0);
  const P=projector(l,grid,basis);
  const H=mul(P,mul(add(identity(N),X,-1),P)),C=mul(weight(X,N),P),Ct=zeros(N);
  for(let i=0;i<N;i++)for(let j=0;j<N;j++){
    const p=2*(i*N+j),q=2*(j*N+i),h=H[p],w=C[p];
    for(let a=0;a<2;a++){
      const delta=l.r.b[a]-l.g.b[a];
      H[p+a]=delta*h+(i===j?l.g.b[a]:0);
      Ct[q+a]=C[p+a]=delta*w;
    }
  }
  return mul(C,solve(H,Ct));
}
