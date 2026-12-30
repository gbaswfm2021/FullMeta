export const units={nm:1e-9,'µm':1e-6,mm:1e-3,m:1};
export function periodScale(wave){
  const p=wave?.ui.period;
  if(p==='period')return 1;
  return p?.[0]==='mul'&&p[1]==='period'&&p.length===3?p[2]:NaN;
}
