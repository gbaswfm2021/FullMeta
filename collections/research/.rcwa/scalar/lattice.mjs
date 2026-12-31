import {identity,solve,zeros} from '../acoustic/matrix.js';
import {diskTransform} from '../acoustic/2d/js/fourier.js';
import {convolution,interval,reciprocal as inv} from './propagation.mjs';

export function harmonicLimit(maxwell,rule,angleDeg){
  if(!maxwell)return 121;
  return rule==='mapped'?2401:angleDeg===0?1225:289;
}

export function validateLattice(t,maxwell=false,rule=null){
  if(!(Number.isFinite(t.periodY)&&t.periodY>0&&Number.isInteger(t.orderY)&&t.orderY>=0))
    throw Error('Provide positive Py and nonnegative integer My');
  const mapped=maxwell&&rule==='mapped';
  if(mapped){
    if(t.angleDeg!==0||(t.azimuthDeg??0)!==0)throw Error('Mapped Fourier requires normal incidence and zero azimuth');
    if(!Number.isInteger(t.order)||t.order<2||t.orderY<2||t.order>48||t.orderY>48)
      throw Error('Mapped Fourier requires integer Mx and My between 2 and 48');
    if(t.layers.some(l=>l.shape!=='Rectangle'))throw Error('Mapped Fourier requires rectangles and uniform films');
  }
  const limit=harmonicLimit(maxwell,rule,t.angleDeg);
  if((2*t.order+1)*(2*t.orderY+1)>limit)throw Error('Use at most '+limit+' spatial harmonics (2Mx+1)(2My+1) at this incidence');
  for(const l of t.layers){
    if(!['Rectangle','Circle'].includes(l.shape))throw Error('Choose Rectangle or Circle');
    if(l.shape==='Rectangle'&&!(Number.isFinite(l.fillY)&&l.fillY>=0&&l.fillY<=1))throw Error('Y fill must lie in [0,1]');
  }
}

// Flatten (m,n) in x-major order. Zero order remains at the centre.
export function lattice(t,k,sign,x0,y0,index){
  const two=t.periodY!==undefined,mx=t.order,my=two?t.orderY:0;
  const dx=2*Math.PI/(k*t.period),dy=two?2*Math.PI/(k*t.periodY):0;
  // The complement of the retained rectangle is the union of two strips.
  // On the unrestricted axis the closest order to zero need not be order 0.
  const nearest=(offset,step,minOrder=0)=>{
    const a=Math.abs(offset);
    return a-step*Math.max(minOrder,Math.round(a/step));
  };
  const x=nearest(x0,dx),y=two?nearest(y0,dy):y0;
  const open=(u,v)=>u*u+v*v<=index*index+1e-12;
  if(open(nearest(x0,dx,mx+1),y))throw Error('Increase order Mx to include all propagating channels');
  if(two&&open(x,nearest(y0,dy,my+1)))throw Error('Increase order My to include all propagating channels');
  const X=[],Y=[],labels=[];
  for(let m=-mx;m<=mx;m++)for(let n=-my;n<=my;n++){
    X.push(x0+sign*m*dx);Y.push(y0+sign*n*dy);
    labels.push(two?{m,n}:{m});
  }
  return {X,Y,labels,mx,my,two,period:t.period,periodY:t.periodY};
}

function fractions(layer,grid){
  if(layer.shape!=='Circle')return [layer.fill,layer.fillY];
  const d=layer.fill*Math.min(grid.period,grid.periodY);
  return [d/grid.period,d/grid.periodY];
}

// Real even indicator of a centred rectangle or circular disk.
export function materialMatrix(layer,grid,a,b){
  const {labels,two,mx,my}=grid,N=labels.length;
  if(!two)return convolution(N,layer.fill,a,b);
  const [fx,fy]=fractions(layer,grid);
  const cache=Array.from({length:2*mx+1},(_,m)=>Array.from({length:2*my+1},(_,n)=>
    layer.shape==='Circle'?Math.PI*fx*fy/4*diskTransform(Math.PI*Math.hypot(m*fx,n*fy))
      :interval(m,fx)*interval(n,fy)));
  const result=zeros(N);
  labels.forEach((u,i)=>labels.forEach((v,j)=>{
    const f=cache[Math.abs(u.m-v.m)][Math.abs(u.n-v.n)];
    for(let c=0;c<2;c++)result[2*(i*N+j)+c]=(i===j?b[c]:0)+f*(a[c]-b[c]);
  }));
  return result;
}

// Li factorization: invert each normal cut before transforming along the other axis.
export function transverse(layer,grid,d){
  const {mx,my,labels}=grid,N=labels.length;
  const [fx,fy]=fractions(layer,grid),f=d?fy:fx,g=d?fx:fy;
  const m=d?my:mx,n=d?mx:my,width=2*m+1;
  const inside=layer.r.b,outside=layer.g.b;
  const blocks=Array.from({length:2*n+1},()=>zeros(width));
  function cut(fill,weight){
    const delta=solve(convolution(width,fill,inv(inside),inv(outside)),identity(width));
    for(let i=0;i<width;i++)for(let c=0;c<2;c++)delta[2*i*(width+1)+c]-=outside[c];
    blocks.forEach((block,h)=>{
      const w=weight(h);
      for(let i=0;i<block.length;i++)block[i]+=w*delta[i];
    });
  }
  if(layer.shape==='Rectangle')cut(f,h=>interval(h,g));
  else{
    // Gauss-Legendre quadrature over smooth angular chords.
    const nodes=[[.1834346424956498,.362683783378362],[.525532409916329,.3137066458778873],
      [.7966664774136267,.2223810344533745],[.9602898564975363,.1012285362903763]];
    const panels=8+m+n,half=Math.PI/(4*panels);
    for(let i=0;i<panels;i++)for(const [node,w] of nodes)for(const sign of [-1,1]){
      const t=(2*i+1+sign*node)*half,y=g*Math.sin(t);
      cut(f*Math.cos(t),h=>half*w*g*Math.cos(t)*Math.cos(Math.PI*h*y));
    }
  }
  const result=zeros(N),along=d?'n':'m',other=d?'m':'n';
  labels.forEach((u,i)=>labels.forEach((v,j)=>{
    const block=blocks[Math.abs(u[other]-v[other])];
    const offset=2*((u[along]+m)*width+v[along]+m);
    for(let c=0;c<2;c++)result[2*(i*N+j)+c]=block[offset+c]+(i===j?outside[c]:0);
  }));
  return result;
}
