// Plane strain. Traction is divided by -i k rho_ref c_ref^2.
// Even state [ux, tzz], odd state [txz, uz]. exp(+i omega t).
import {zeros} from '../../acoustic/matrix.js';
export const id='psv';
export function medium({rho,cp,cs}){
  if(![rho,cp,cs].every(x=>Number.isFinite(x)&&x>0)||cp**2<=4*cs**2/3)
    throw Error('Require positive density, shear modulus and bulk modulus');
  return {rho,speeds:[cp,cs]};
}
function constants(m,ref,c){
  const rho=m.rho/ref.rho,[cp,cs]=m.speeds;
  const C=rho*(cp/c)**2,mu=rho*(cs/c)**2,L=1-2*mu/C;
  return {rho,mu,L,D:4*mu*(1-mu/C),invC:1/C,invMu:1/mu};
}
export function port({medium,incident,speed,grid}){
  if(grid.two)throw Error('Plane strain requires a single periodic axis');
  const {rho,mu}=constants(medium,incident,speed);
  const n=grid.X.length,d=2*n,F=zeros(d),G=zeros(d),flux=new Float64Array(d);
  grid.X.forEach((x,i)=>{
    const q=medium.speeds.map(v=>{
      const h=(speed/v)**2-x*x;
      return h>=0?[Math.sqrt(h),0]:[0,-Math.sqrt(-h)];
    });
    const h=rho-2*mu*x*x;
    function put(M,row,col,f,z=[1,0]){
      const j=2*(row*d+col);
      M[j]=f*z[0];M[j+1]=f*z[1];
    }
    put(F,i,i,x);put(F,i+n,i,h);
    put(F,i,i+n,1,q[1]);put(F,i+n,i+n,-2*mu*x,q[1]);
    put(G,i,i,2*mu*x,q[0]);put(G,i+n,i,1,q[0]);
    put(G,i,i+n,h);put(G,i+n,i+n,-x);
    flux[i]=rho*q[0][0];flux[i+n]=rho*q[1][0];
  });
  return {F,G,flux};
}
export function assemble({incident,speed,grid,layer,r,g,materialMatrix}){
  const [a,b]=[r,g].map(m=>constants(m,incident,speed));
  const conv=key=>materialMatrix(layer,grid,[a[key],0],[b[key],0]);
  const [rho,D,L,H,J]=['rho','D','L','invMu','invC'].map(conv);
  const X=grid.X,n=X.length,d=2*n,U=zeros(d),V=zeros(d);
  for(let i=0;i<n;i++)for(let j=0;j<n;j++){
    const h=2*(i*n+j),p=2*(i*d+j),col=2*n,row=2*n*d;
    U[p]=H[h];U[p+row+col]=rho[h];
    U[p+col]=U[p+row]=i===j?-X[i]:0;
    V[p]=rho[h]-X[i]*D[h]*X[j];V[p+row+col]=J[h];
    V[p+col]=-X[i]*L[h];V[p+row]=-L[h]*X[j];
  }
  return [U,V];
}
