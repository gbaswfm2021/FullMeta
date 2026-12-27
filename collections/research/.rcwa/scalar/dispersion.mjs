import tables from '../data/johnson-christy.json' with {type:'json'};

// Interpolate the measured indices in vacuum wavelength, never in frequency.
// The time convention exp(+i omega t) requires epsilon = epsilon0 (n - i k)^2.
export function opticalIndex(metal,hz){
  if(!Object.hasOwn(tables,metal))throw Error('Unknown dispersion table: '+metal);
  const rows=tables[metal],lo=rows[0][0],hi=rows.at(-1)[0];
  const wavelength=299792458e6/hz;
  if(!(wavelength>=lo-1e-14&&wavelength<=hi+1e-14))
    throw Error(metal+' requires vacuum wavelengths from '+lo+' to '+hi+' um. Extrapolation is disabled.');
  const x=Math.max(lo,Math.min(hi,wavelength));
  const i=rows.findIndex((r,i)=>i>0&&r[0]>=x);
  const a=rows[i-1],b=rows[i];
  const [n,k]=[1,2].map(j=>a[j]+(b[j]-a[j])*(x-a[0])/(b[0]-a[0]));
  return {metal,n,k,wavelengthUm:x};
}

export function resolveMedia(task,hz){
  const materials={...task.materials},indices={};
  for(const [key,m] of Object.entries(materials)){
    if(!m.dispersion||m.dispersion==='constant')continue;
    const {n,k}=indices[m.dispersion]??=opticalIndex(m.dispersion,hz);
    const e=8.854187812800385e-12;
    materials[key]={mu:m.mu,epsilon:[e*(n*n-k*k),-2*e*n*k]};
  }
  return {task:{...task,materials},indices:Object.values(indices)};
}
