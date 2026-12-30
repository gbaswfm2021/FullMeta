// Fourier collocation on two mirrored, interface-fitted intervals per half-axis.
// sqrt(J) scaling makes the physical derivative skew-adjoint. The even/odd
// singular vectors diagonalize both homogeneous ports. Only the constant
// exterior mode has an exact physical order label on this mapped grid.
import {identity,zeros} from '../acoustic/matrix.js';
import {reciprocal} from './propagation.mjs';
import {mappedStack,FaceDegeneracy} from './mapped-stack.mjs';
import {propagate} from './propagation.mjs';

const list=(n,f)=>Array.from({length:n},(_,i)=>f(i));
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
function rotate(a,b,c,s){
  for(let k=0;k<a.length;k++){
    const t=a[k];a[k]=c*t-s*b[k];b[k]=s*t+c*b[k];
  }
}
export function mappedAxis(M,f,scale){
  if(M<2||!(f>0&&f<1))throw Error('Mapped Fourier requires M >= 2 and an interior rectangle');
  const N=2*M+1,edge=(Math.floor(M/2)+.5)/N;
  // Integrate the raised-cosine Jacobian over each collocation cell.
  const map=x=>x<=edge?f/2*(x/edge+Math.sin(Math.PI*x/edge)/Math.PI)
    :.5-(1-f)/2*((.5-x)/(.5-edge)+Math.sin(Math.PI*(.5-x)/(.5-edge))/Math.PI);
  const J=list(M+1,i=>N*(map((i+.5)/N)-map((i-.5)/N)));
  const D=list(M,i=>list(M+1,j=>{
    let v=0;
    for(let h=1;h<=M;h++)v+=h*Math.sin(2*Math.PI*h*(i+1)/N)*Math.cos(2*Math.PI*h*j/N);
    return v*(j?4:2*Math.SQRT2)/N/Math.sqrt(J[i+1]*J[j]);
  }));
  const O=list(M,i=>list(M,j=>Number(i===j)));
  for(let sweep=0;sweep<80;sweep++){
    let changed=false;
    for(let i=0;i<M;i++)for(let j=i+1;j<M;j++){
      const a=dot(D[i],D[i]),b=dot(D[j],D[j]),v=dot(D[i],D[j]);
      if(Math.abs(v)<1e-14*Math.sqrt(a*b))continue;
      const tau=(b-a)/(2*v),t=(tau<0?-1:1)/(Math.abs(tau)+Math.hypot(1,tau));
      const c=1/Math.hypot(1,t);
      rotate(D[i],D[j],c,t*c);rotate(O[i],O[j],c,t*c);changed=true;
    }
    if(!changed)break;
    if(sweep===79)throw Error('Mapped Fourier axis SVD failed');
  }
  const E=[J.map((v,i)=>Math.sqrt(v*(i?2:1)/N))],q=[0];
  for(const d of D){
    const norm=Math.sqrt(dot(d,d));q.push(norm*scale);E.push(d.map(x=>x/norm));
  }
  const mask=(rows,start)=>rows.map(a=>rows.map(b=>a.reduce((s,x,i)=>s+((i+start)/N<edge?x*b[i]:0),0)));
  return {q,even:mask(E,0),odd:mask(O,1)};
}

function sector(k,layers,out,A,B,cache,key){
  const modes=[],longitudinal=[];
  for(let i=0;i<A.q.length;i++)for(let j=0;j<B.q.length;j++){
    const x=A.q[i],y=B.q[j],z=longitudinal.length;
    if(i)longitudinal.push([i-1,j]);
    modes.push({i,j,z,v:x,w:-y,x,y,a:0});
    if(i&&j)modes.push({i,j,z,v:y,w:x,x,y,a:1});
  }
  const n=modes.length,L=longitudinal.length;
  function port(e){
    const Y=zeros(n);
    modes.forEach(({x,y,a},i)=>{
      const d=e-x*x-y*y;
      if(i&&d>=-1e-10)throw Error('Mapped exterior mode near cutoff');
      for(let b=0;b<2;b++){
        if(b&&(!x||!y))continue;
        Y[2*(i*n+i-a+b)+(d<0?1:0)]=((a===b?d:0)+(a?y:x)*(b?y:x))/Math.sqrt(Math.abs(d));
      }
    });
    return Y;
  }
  function operators(l){
    const U=identity(n),V=zeros(n),e=l.r.b,g=l.g.b;
    const patterned=l.fill*l.fillY<1&&e.some((x,i)=>x!==g[i]);
    const inv=zeros(L),inside=reciprocal(e),outside=reciprocal(g);
    for(let i=0;i<L;i++)for(let j=0;j<L;j++){
      const [x,y]=longitudinal[i],[u,v]=longitudinal[j];
      const h=patterned?A.odd[x][u]*B.even[y][v]:Number(i===j);
      for(let a=0;a<2;a++)inv[2*(i*L+j)+a]=(i===j?outside[a]:0)+(inside[a]-outside[a])*h;
    }
    // At collocation nodes the binary mask is idempotent, so the inverse
    // is the reciprocal material on the same nodes.

    modes.forEach((p,i)=>modes.forEach((r,j)=>{
      const h=!patterned?Number(i===j):p.a!==r.a?0:p.a?
        A.odd[p.i-1][r.i-1]*B.odd[p.j-1][r.j-1]:A.even[p.i][r.i]*B.even[p.j][r.j];
      for(let a=0;a<2;a++){
        const t=2*(i*n+j)+a;
        if(p.v&&r.v)U[t]-=p.v*r.v*inv[2*(p.z*L+r.z)+a];
        V[t]=(i===j?g[a]:0)+(e[a]-g[a])*h;
        if(!a&&p.i===r.i&&p.j===r.j)V[t]-=p.w*r.w;
      }
    }));
    return [U,V];
  }
  // The fast path eliminates uniform films exactly. Internal cutoffs or
  // singular face pivots use the original scattering formulation instead.
  const uniform=l=>l.fill*l.fillY===1||l.r.b.every((v,j)=>v===l.g.b[j]);
  if(n>=100&&!uniform(layers[0])&&layers.slice(1).every(uniform)){
    try{return mappedStack(modes,layers,k,out.b[0],port(1),()=>operators(layers[0]),cache,key);}
    catch(error){if(!(error instanceof FaceDegeneracy))throw error;}
  }
  const input=new Float64Array(2*n);input[0]=1;
  return propagate(k,layers,operators,port(1),port(out.b[0]),[input])[0];
}

export function mappedPoint({layers,out},grid,k,phi,polarization,cache){
  const {mx,my,period,periodY,X,Y}=grid,mid=(X.length-1)/2;
  if(X[mid]||Y[mid]||phi!==0||Math.max(period,periodY)*k*Math.max(1,Math.sqrt(out.b[0]))>=2*Math.PI)
    throw Error('Mapped Fourier supports normal incidence, zero azimuth and subwavelength ports only');
  if(layers.some(l=>l.shape!=='Rectangle'))throw Error('Mapped Fourier only supports rectangles and uniform films');
  const cells=layers.filter(l=>l.r.b.some((x,i)=>x!==l.g.b[i])&&l.fill*l.fillY!==1);
  const first=cells[0];
  if(!first||cells.some(l=>l.shape!=='Rectangle'||l.fill!==first.fill||l.fillY!==first.fillY))
    throw Error('Mapped Fourier requires aligned identical centred rectangles plus uniform films');
  const square=mx===my&&period===periodY&&first.fill===first.fillY;
  const A=mappedAxis(mx,first.fill,2*Math.PI/(period*k));
  const B=square?A:mappedAxis(my,first.fillY,2*Math.PI/(periodY*k));
  // Only entrance-slab faces are reusable. Ports and lower films are solved afresh.
  const key=cache?JSON.stringify([mx,my,period,periodY,k,first.fill,first.fillY,
    first.r.b,first.g.b,first.thickness]):'';
  const s=sector(k,layers,out,B,A,cache,'s'+key);
  const p=square?s:sector(k,layers,out,A,B,cache,'p'+key);
  const pair=(x,key)=>[x[key][0],x[key][1]],col=polarization==='s'?0:1;
  const o={m:0,n:0,kx:0,ky:0,reflectedOpen:true,transmittedOpen:true};
  for(const key of ['r','t']){
    const side=key.toUpperCase(),v=pair(col?p:s,key);
    o['jones'+side]=[[pair(s,key),[0,0]],[[0,0],pair(p,key)]];
    o[key]=v;o[side]=dot(v,v)*(key==='t'?Math.sqrt(out.b[0]):1);
    o[side+'s']=col?0:o[side];o[side+'p']=col?o[side]:0;
  }
  return [o];
}
