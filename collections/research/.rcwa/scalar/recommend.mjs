import {harmonicLimit} from './lattice.mjs';

// One conservative decision for the entire study. No change to manual inputs.
export function recommend(model){
  const s=model.study,o=model.optics;
  if(s?.activeWave!=='Vector Maxwell'||s.orderY===undefined||!o)return null;
  const layers=(model.layers??[]).filter(l=>l.shape!=='Uniform');
  const axes=['Multi-parameter sweep','Multi-variable optimization'].includes(s.mode)?
    (model.variables??[]):['Parameter sweep','Optimization'].includes(s.mode)?[s]:[];
  const angular=axes.some(v=>v.axis==='Angle (deg)');
  const step=s.stepM??1;
  const delta=s.mode==='Convergence'?Math.floor((s.maxM-s.order)/step)*step:0;
  const count=(2*(s.order+delta)+1)*(2*(s.orderY+delta)+1);
  function choice(rule,label,reason){
    const limit=harmonicLimit(true,rule,angular?1:s.angleDeg);
    const warning=count>limit?' Requested '+count+' harmonics exceed the '+limit+' limit. Reduce the orders.':'';
    return {rule,label,reason:reason+warning};
  }
  if(!layers.length)return choice('inverse','Full','Uniform films only.');
  function metal(l,key){
    const medium=l[key+'Medium']??(key==='solid'?'Default solid':'Incident');
    if(medium==='Custom')return l[key+'K']>(l[key+'N']??1);
    if(medium==='Default solid')return o.loss>o.index;
    return ['Au','Ag','Cu'].includes(medium);
  }
  if(!layers.some(l=>metal(l,'solid')||metal(l,'gap')))
    return choice('mixed','Li','Dielectric pattern. Check convergence near resonances.');
  const fallback=reason=>choice('nvf','NVF',reason);
  if(s.angleDeg!==0||(s.azimuthDeg??0)!==0||angular)
    return fallback('Incidence is not fixed at normal with zero azimuth.');
  const usesTarget=(s.mode??'Spectrum')!=='Spectrum'&&(s.metric?.startsWith('Order')||
    (s.mode==='Convergence'&&(s.criterion??'Power only')!=='Power only'));
  if(usesTarget&&((s.targetOrder??0)!==0||(s.targetY??0)!==0))
    return fallback('A nonzero diffraction order is configured.');
  if(!(s.order>=2&&s.orderY>=2))return fallback('Mapped Fourier needs both orders at least 2.');
  const a=layers[0];
  if(layers.some(l=>l.shape!=='Rectangle'||l.fill!==a.fill||l.fillY!==a.fillY||
    !(l.fill>0&&l.fill<1&&l.fillY>0&&l.fillY<1))||
    axes.some(v=>['Fill fraction','Y fill'].includes(v.axis)&&(layers.length>1||v.start<=0||v.stop>=1)))
    return fallback('The study needs a general geometry or fill range.');
  if(!layers.some(l=>['Au','Ag'].includes(l.solidMedium)&&
    ['Incident','Exit','Default solid'].includes(l.gapMedium??'Incident')))
    return fallback('Metal pattern outside the Au/Ag brick benchmarks.');
  const scale=axes.find(v=>v.axis==='Frequency scale')?.stop??1;
  const shortest=o.wavelength/(s.points>1?1+s.span/200:1)/scale;
  if(!(Math.max(o.period,o.periodY)*Math.max(o.ambient,o.substrate??1)<shortest*(1-1e-12)))
    return fallback('A port may reach a diffraction threshold in this study.');
  return choice('mapped','Mapped Fourier','Aligned Au/Ag rectangles at normal incidence with only specular ports.');
}
