import {intervals,parseContours} from './geometry.js';
import {identity,zeros,solve} from '../../matrix.js';

// Split at every vertex and edge crossing. Each painted span is then
// bounded by two affine functions of x, even for overlaps and voids.
function trapezoids({rings,edges}){
  const lines=[];
  for(const {points} of rings) points.forEach(([x,y],i)=>{
    const [u,v]=points[(i+1)%points.length];
    if(x===u) return;
    const slope=(v-y)/(u-x);
    for(const l of lines){
      const t=(l.b-y+slope*x)/(slope-l.slope);
      if(t>l.left&&t<l.right&&t>Math.min(x,u)&&t<Math.max(x,u)) edges.push(t);
    }
    lines.push({left:Math.min(x,u),right:Math.max(x,u),slope,b:y-slope*x});
  });
  edges.sort((a,b)=>a-b);
  const pieces=[];
  for(let j=1;j<edges.length;j++){
    const dx=edges[j]-edges[j-1],x=edges[j]-dx/2;
    if(dx<1e-14) continue;
    const left=intervals(rings,x-dx/4),right=intervals(rings,x+dx/4);
    if(left.length!==right.length) throw Error('Unstable contour intersections. Check for overlapping edges.');
    left.forEach((a,i)=>{
      const b=right[i];
      if(a.material!==b.material) throw Error('Unstable contour intersections. Check the vertices.');
      pieces.push({material:a.material,x,dx,lo:(a.lo+b.lo)/2,hi:(a.hi+b.hi)/2,
        dlo:2*(b.lo-a.lo),dhi:2*(b.hi-a.hi)});
    });
  }
  return pieces;
}
const sinc=t=>t===0?1:Math.sin(t)/t;
const pi=Math.PI;
// Integral of exp(+2πi(mx+ny)) on one normalized trapezoid.
function integral({x,dx,lo,hi,dlo,dhi},m,n){
  const a=pi*m*dx,phase=2*pi*m*x;
  if(!n){
    const s=sinc(a),r=(hi-lo)*s;
    const t=(dhi-dlo)/2*(Math.abs(a)<1e-5?a/3:(s-Math.cos(a))/a);
    return [dx*(r*Math.cos(phase)-t*Math.sin(phase)),dx*(r*Math.sin(phase)+t*Math.cos(phase))];
  }
  const top=phase+2*pi*n*hi,bot=phase+2*pi*n*lo;
  const u=dx*sinc(a+pi*n*dhi)/(2*pi*n),v=dx*sinc(a+pi*n*dlo)/(2*pi*n);
  return [u*Math.sin(top)-v*Math.sin(bot),v*Math.cos(bot)-u*Math.cos(top)];
}

// Circular indicator transform 2 J1(t)/t. Periodic angular quadrature
// evaluates J1 without a power series at large arguments.
export function diskTransform(t){
  if(t<1e-5)return 1-t*t/8;
  let sum=0;
  const N=2*Math.ceil(t+36);
  for(let j=0;j<N;j++){
    const a=2*pi*j/N;
    sum+=Math.cos(a-t*Math.sin(a));
  }
  return 2*sum/(N*t);
}
export function coefficients(layer,{source,cell,study:{mx,my}}){
  const shape=parseContours(layer,cell),ring=shape.rings[0];
  const pieces=ring?.circle?[]:trapezoids(shape);
  const map=new Map();
  for(let m=-2*mx;m<=2*mx;m++) for(let n=-2*my;n<=2*my;n++){
    const d=Number(!m&&!n), c=[d,0,d,0];
    if(ring?.circle){
      const {x,y,r}=ring.circle,{density,speed}=ring.material;
      const u=m/cell.periodX,v=n/cell.periodY;
      const phase=2*pi*(x*u+y*v),a=source.density/density;
      const f=pi*r*r/(cell.periodX*cell.periodY)*diskTransform(2*pi*r*Math.hypot(u,v));
      for(const [j,contrast] of [[0,a-1],[2,a*(source.speed/speed)**2-1]]){
        c[j]+=contrast*f*Math.cos(phase);c[j+1]+=contrast*f*Math.sin(phase);
      }
    }
    for(const piece of pieces){
      const {density,speed}=piece.material;
      const a=source.density/density,b=a*(source.speed/speed)**2;
      const [x,y]=integral(piece,m,n);
      c[0]+=(a-1)*x;c[1]+=(a-1)*y;c[2]+=(b-1)*x;c[3]+=(b-1)*y;
    }
    map.set(m+','+n,c);
  }
  return map;
}
export function operators(map,modes,groups){
  const N=modes.length,A=zeros(N),B=zeros(N);
  modes.forEach((u,i)=>modes.forEach((v,j)=>{
    // Project onto normalized sums over the eight square symmetries.
    const t=2*(i*N+j),scale=groups?Math.sqrt(groups[i].length/groups[j].length):1;
    for(const w of groups?.[j]??[v]){
      const [a,b,c,d]=map.get((u.m-w.m)+','+(u.n-w.n));
      const dot=u.x*w.x+u.y*w.y;
      A[t]+=scale*a;A[t+1]+=scale*b;B[t]+=scale*(c-dot*a);B[t+1]+=scale*(d-dot*b);
    }
  }));
  return [solve(A,identity(N)),B];
}
