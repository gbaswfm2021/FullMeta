import {checkModalCapacity} from './operators.mjs';
import {identity,mul,solve} from '../acoustic/matrix.js';
import {apply,propagate} from '../acoustic/2d/js/slab.js';
import {lattice,validateLattice,materialMatrix} from './lattice.mjs';

const positive=x=>Number.isFinite(x)&&x>0;
function check(ok,msg){if(!ok)throw Error(msg);}
function matrix(a,n){
  check(a instanceof Float64Array&&a.length===2*n*n&&a.every(Number.isFinite),'Invalid vector matrix');
  return a;
}

// Channel-major columns. F maps outgoing amplitudes to even fields,
// G to odd fields for +z. Reversing z changes only the odd block.
export function vectorSpectrum(s,t){
  const a=s.channels,p=s.physics;
  check(p,'Bind the installed vector operator before solving');
  check(Array.isArray(a)&&a.length>=2&&a.length<=8&&new Set(a).size===a.length&&
    a.includes(t.inputMode)&&a.includes(t.outputMode),'Invalid vector channels');
  check(s.factorization==='direct'&&[1,-1].includes(s.orderSign),'Invalid vector definition');
  check(positive(t.period)&&Number.isInteger(t.order)&&t.order>=0&&t.order<=96&&
    Number.isFinite(t.angleDeg)&&Math.abs(t.angleDeg)<90,'Invalid vector lattice');
  const two=t.periodY!==undefined,az=two?t.azimuthDeg??0:0;
  check(Array.isArray(t.layers)&&t.layers.length<=128&&Number.isFinite(az),'Invalid stack or azimuth');
  if(two||t.orderY!==undefined){
    check(s.planar&&two,'Unsupported planar vector model');
    validateLattice(t);
  }
  checkModalCapacity(s,t);
  const u=Math.sin(t.angleDeg*Math.PI/180),phi=az*Math.PI/180;
  function point(frequencyHz){
    check(positive(frequencyHz),'Invalid frequency');
    const media=new Map();
    function medium(id){
      check(Object.hasOwn(t.materials,id),'Unknown material '+id);
      if(!media.has(id)){
        const m=p.medium(t.materials[id],frequencyHz);
        check(m.speeds?.length===a.length&&m.speeds.every(positive),'Invalid modal speeds');
        media.set(id,m);
      }
      return media.get(id);
    }
    const incident=medium(t.incident),exit=medium(t.exit);
    const input=a.indexOf(t.inputMode),output=a.indexOf(t.outputMode);
    const speed=incident.speeds[input],k=2*Math.PI*frequencyHz/speed;
    const grid=lattice(t,k,s.orderSign,u*Math.cos(phi),u*Math.sin(phi),
      speed/Math.min(...incident.speeds,...exit.speeds));
    const n=grid.X.length,d=n*a.length,src=input*n+(n-1)/2;

    const ctx={grid,k,speed,frequencyHz,incident,materialMatrix};
    function port(m){
      const {F,G,flux}=p.port({...ctx,medium:m});
      check(flux?.length===d&&flux.every(x=>Number.isFinite(x)&&x>=0),'Invalid modal flux');
      const inv=solve(matrix(F,d),identity(d));
      return {F,inv,flux,Y:mul(matrix(G,d),inv)};
    }
    const left=port(incident),right=port(exit),norm=left.flux[src];
    check(positive(norm),'Closed input mode');
    function assemble(layer){
      check(positive(layer.thickness)&&Number.isFinite(layer.fill)&&layer.fill>=0&&layer.fill<=1,'Invalid layer');
      const pair=p.assemble({...ctx,layer,r:medium(layer.ridge),g:medium(layer.groove)});
      check(Array.isArray(pair)&&pair.length===2,'Invalid vector operator pair');
      return pair.map(m=>matrix(m,d));
    }
    const excitation=new Float64Array(2*d);
    excitation[2*src]=1;
    const [out]=propagate(k,t.layers,assemble,left.Y,right.Y,[apply(left.F,excitation)]);
    const r=apply(left.inv,out.r),tr=apply(right.inv,out.t);
    let R=0,T=0;
    const orders=grid.labels.map((label,i)=>{
      const modes=a.map((name,j)=>{
        const h=j*n+i,pair=v=>[v[2*h],v[2*h+1]];
        const power=(v,b)=>b.flux[h]/norm*(v[2*h]**2+v[2*h+1]**2);
        const x=power(r,left),y=power(tr,right);
        R+=x;T+=y;
        return {name,r:pair(r),t:pair(tr),R:x,T:y,reflectedOpen:left.flux[h]>0,transmittedOpen:right.flux[h]>0};
      });
      const {name,...selected}=modes[output];
      return {...label,...selected,modes,kx:k*grid.X[i],...(two?{ky:k*grid.Y[i]}:{})};
    });
    const absorption=1-R-T;
    check(Number.isFinite(absorption)&&Math.abs(absorption)<1e-6,'Vector flux balance failed');
    return {frequencyHz,orders,R,T,absorption,inputMode:t.inputMode,outputMode:t.outputMode,
      angleDeg:t.angleDeg,azimuthDeg:az,kIn:k*speed/incident.speeds[output],kOut:k*speed/exit.speeds[output]};
  }
  return {format:'vector-spectrum/1',field:s.field,samples:t.frequenciesHz.map(point)};
}
