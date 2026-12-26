// Periodic single-row T matrix. exp(+i omega t), outgoing Hankel H^(2).
import {identity,solve} from '../../matrix.js';
const {PI,cos,sin,abs,sqrt}=Math;
const times=([a,b],[c,d])=>[a*c-b*d,a*d+b*c];
const phase=t=>[cos(t),sin(t)];
const plus=([a,b],[c,d])=>[a+c,b+d];
const scale=([a,b],s)=>[a*s,b*s];

function J(n,x){
  let term=1;
  for(let j=1;j<=n;j++) term*=x/(2*j);
  let value=term;
  for(let j=1;j<80;j++){
    term*=-x*x/(4*j*(n+j)); value+=term;
    if(abs(term)<1e-17*abs(value)) break;
  }
  return value;
}
function neumann(x,N){
  const log=Math.log(x/2)+0.5772156649015329;
  let s=log*J(0,x), d=J(0,x)/x-log*J(1,x),term=1,h=0;
  for(let j=1;j<80;j++){
    term*=-x*x/(4*j*j);h+=1/j;
    s-=h*term; d-=2*j*h*term/x;
  }
  const y=[2*s/PI,-2*d/PI];
  for(let j=1;j<N;j++) y.push(2*j*y[j]/x-y[j-1]);
  return y;
}
// Large argument only (kP >= 32). Seed the order recurrence.
function hankel(n,x){
  let a=[1,0],sum=a;
  for(let j=1;j<=16;j++){
    a=times(a,[0,((2*j-1)**2-4*n*n)/(8*j*x)]);
    sum=plus(sum,a);
  }
  return scale(times(sum,phase(PI*(2*n+1)/4-x)),sqrt(2/(PI*x)));
}

// Graf translation from both neighbours at distance jP. Binomial averages
// of consecutive partial sums suppress the oscillatory tail away from cutoffs.
function lattice(kP,beta,L){
  const q=Math.min(...[1,-1].map(s=>sin((kP+s*beta)/2)**2));
  const width=2*Math.ceil(20/q);
  if(width>16000) throw Error('Too close to a diffraction cutoff. Adjust the frequency slightly.');
  const w=new Float64Array(width+1);
  w[width/2]=1;
  for(let j=width/2;j>0;j--) w[width-j+1]=w[j-1]=w[j]*j/(width-j+1);
  const total=w.reduce((a,b)=>a+b);
  for(let j=width-1;j>=0;j--) w[j]+=w[j+1];
  const S=Array.from({length:2*L+1},()=>[0,0]);
  for(let j=1;j<=width+20;j++){
    const x=j*kP, weight=w[Math.max(0,j-20)]/total;
    let a=hankel(0,x),b=hankel(1,x);
    for(let n=0;n<=2*L;n++){
      S[n]=plus(S[n],scale(a,2*weight*cos(j*beta+n*PI/2)));
      [a,b]=[b,plus(scale(b,2*(n+1)/x),scale(a,-1))];
    }
  }
  return S;
}

export function cylinder(model,k,X,incident) {
  const {source,study,cell,layers:[layer]}=model;
  const x=k*layer.depth/2, z=x*source.speed/layer.speed,L=study.order;
  if(x<0.2||x>10||z>10||k*cell.period<32||layer.depth>0.55*cell.period||L>32)
    throw Error('Circular requires 0.2 ≤ ka ≤ 10, internal ka ≤ 10, kP ≥ 32, diameter ≤ 0.55P and M ≤ 32. Alternatively, use Sliced.');
  const S=lattice(k*cell.period,k*cell.period*X[L],L);
  const Y=neumann(x,L+1),N=2*L+1,A=identity(N),rhs=new Float64Array(2*N);
  for(let i=0;i<N;i++){
    const n=i-L,h=abs(n),j=J(h,x),u=J(h,z);
    const v=(h*u/z-J(h+1,z))*source.density*source.speed/(layer.density*layer.speed);
    const re=(h*j/x-J(h+1,x))*u-v*j, im=v*Y[h]-(h*Y[h]/x-Y[h+1])*u;
    const T=scale([re,-im],-re/(re*re+im*im));
    let incoming=[0,0];
    for(let m=0;m<N;m++){
      const diff=m-i;
      const coupling=times(T,S[abs(diff)]);
      const p=2*(i*N+m);
      A[p]-=coupling[0];A[p+1]-=coupling[1];
      if(abs(X[m])>=1) continue;
      const angle=Math.asin(X[m]);
      incoming=plus(incoming,times([incident[2*m],incident[2*m+1]],
        phase(-x*cos(angle)-n*(PI/2+angle))));
    }
    rhs.set(times(T,incoming),2*i);
  }
  const b=solve(A,rhs);
  function outgoing(side){
    const result=new Float64Array(2*N);
    X.forEach((s,m)=>{
      const q=1-s*s, y=q>0?[sqrt(q),0]:[0,-sqrt(-q)];
      const propagation=q>0?phase(-x*y[0]):[Math.exp(x*y[1]),0];
      let sum=[0,0];
      for(const sign of [1,-1]){
        const factor=times([0,sign],[side*y[0],side*y[1]+sign*s]);
        let power=[1,0];
        for(let h=0;h<=L;h++){
          const i=L+sign*h;
          if(h||sign===1) sum=plus(sum,times(power,[b[2*i],b[2*i+1]]));
          power=times(power,factor);
        }
      }
      const invY=q>0?[1/y[0],0]:[0,-1/y[1]];
      let value=scale(times(times(sum,invY),propagation),2/(k*cell.period));
      if(side>0) value=plus(value,times([incident[2*m],incident[2*m+1]],times(propagation,propagation)));
      result.set(value,2*m);
    });
    return result;
  }
  return {r:outgoing(-1),t:outgoing(1)};
}
