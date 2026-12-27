import {sector,compress,correction} from './nvf.mjs';
import {zeros,identity,solve,add} from '../acoustic/matrix.js';
import {materialMatrix,transverse} from './lattice.mjs';
import {propagate,reciprocal as inv} from './propagation.mjs';

const norm=([a,b])=>a*a+b*b;

// State (Ex,Ey), Z_in (Hy,-Hx). Eliminate Ez and Hz, retaining
// the off-diagonal coupling of all orders for nonzero ky.
function operators(layer,grid,rule,basis){
  const {r,g}=layer,{X,Y}=grid;
  const n=X.length,N=2*n,I=identity(n),U=zeros(N),V=zeros(N);
  const eps=materialMatrix(layer,grid,r.b,g.b);
  const li=rule==='mixed';
  // Li changes only the component normal to the vertical strip boundary.
  const zInv=solve(eps,I);
  const [ex,ey]=!li?[eps,eps]:grid.two?[transverse(layer,grid,0),transverse(layer,grid,1)]
    :[solve(materialMatrix(layer,grid,inv(r.b),inv(g.b)),I),eps];
  for(let i=0;i<n;i++)for(let j=0;j<n;j++){
    const p=2*(i*n+j);
    const ki=[X[i],Y[i]],kj=[X[j],Y[j]],perp=[-Y[i],X[i]];
    for(let a=0;a<2;a++)for(let b=0;b<2;b++){
      const h=2*((a*n+i)*N+b*n+j);
      for(let c=0;c<2;c++){
        U[h+c]=Number(a===b&&i===j&&c===0)-ki[a]*zInv[p+c]*kj[b];
        V[h+c]=(a===b?(a===0?ex:ey)[p+c]:0)-(i===j&&c===0?perp[a]*perp[b]:0);
      }
    }
  }
  const projected=compress(V,basis);
  const contrast=r.b.some((x,i)=>x!==g.b[i]);
  const nvf=rule==='nvf'&&contrast&&layer.fill>0&&(layer.shape==='Circle'||layer.fillY>0&&layer.fill*layer.fillY<1);
  return [compress(U,basis),nvf?add(projected,correction(layer,grid,basis),-1):projected];
}

// Tangential p points along the transverse wavevector on both sides.
// For m=0 continue the azimuthal basis through normal incidence.
function port(e,X,ky,M,phi){
  const n=X.length,N=2*n,Y=zeros(N);
  const modes=X.map((x,i)=>{
    const y=ky[i],d=e-x*x-y*y;
    if(Math.abs(d)<1e-12)throw Error('Port cutoff. Shift frequency or angle slightly.');
    const q=Math.sqrt(Math.abs(d)),open=d>0,K=[x,y];
    const h=Math.hypot(x,y);
    const [u,v]=i===M||h<1e-14?[Math.cos(phi),Math.sin(phi)]:[x/h,y/h];
    for(let a=0;a<2;a++)for(let b=0;b<2;b++){
      const offset=2*((a*n+i)*N+b*n+i);
      // qz is positive real or negative imaginary, using exp(+i omega t).
      Y[offset+(open?0:1)]=((a===b?d:0)+K[a]*K[b])/q;
    }
    function project(field){
      const dot=(a,b)=>[0,1].map(c=>a*field[2*i+c]+b*field[2*(n+i)+c]);
      const s=dot(-v,u),[pr,pi]=dot(u,v),f=Math.sqrt(e)/q;
      return [s,open?[pr*f,pi*f]:[-pi*f,pr*f]];
    }
    return {open,flux:open?q:0,u,v,project};
  });
  return {Y,modes};
}

export function maxwellPoint({layers,out},grid,k,phi,rule,polarization){
  const {X,Y,labels}=grid;
  const n=X.length,M=(n-1)/2;
  const left=port(1,X,Y,M,phi),right=port(out.b[0],X,Y,M,phi);
  const {u,v,flux}=left.modes[M];
  const inputs=[[-v,u],[u*flux,v*flux]].map(([ex,ey])=>{
    const a=new Float64Array(4*n);
    a[2*M]=ex;a[2*(n+M)]=ey;
    return a;
  });
  let responses;
  if(grid.two&&X[M]===0&&Y[M]===0){
    responses=inputs.map(()=>({r:new Float64Array(4*n),t:new Float64Array(4*n)}));
    for(let a=0;a<2;a++){
      const basis=sector(grid,a),source=new Float64Array(2*basis.length);
      source[2*basis.findIndex(row=>row[0][0]===a*n+M)]=1;
      const [solution]=propagate(k,layers,l=>operators(l,grid,rule,basis),
        compress(left.Y,basis),compress(right.Y,basis),[source]);
      for(const key of ['r','t'])for(let j=0;j<2;j++){
        const scale=inputs[j][2*(a*n+M)];
        basis.forEach((row,i)=>{
          for(const [u,w] of row)for(let c=0;c<2;c++)
            responses[j][key][2*u+c]+=scale*w*solution[key][2*i+c];
        });
      }
    }
  }else responses=propagate(k,layers,l=>operators(l,grid,rule),left.Y,right.Y,inputs);
  const col=polarization==='s'?0:1;
  return X.map((x,i)=>{
    const l=left.modes[i],h=right.modes[i];
    function output(mode,key){
      const [a,b]=responses.map(r=>mode.project(r[key]));
      const jones=[[a[0],b[0]],[a[1],b[1]]];
      const power=jones.map(row=>mode.flux/flux*norm(row[col]));
      return {jones,power};
    }
    const r=output(l,'r'),t=output(h,'t');
    return {...labels[i],kx:k*x,ky:k*Y[i],reflectedOpen:l.open,transmittedOpen:h.open,
      r:r.jones[col][col],t:t.jones[col][col],jonesR:r.jones,jonesT:t.jones,
      Rs:r.power[0],Rp:r.power[1],Ts:t.power[0],Tp:t.power[1],
      R:r.power[0]+r.power[1],T:t.power[0]+t.power[1]};
  });
}
