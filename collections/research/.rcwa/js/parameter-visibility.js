import {units,periodScale} from './period.js';
const globalAxis=axis=>axis==='Angle (deg)'||axis==='Frequency scale';
const multi=mode=>mode==='Multi-parameter sweep'||mode==='Multi-variable optimization';

// A hidden field remains in the task and can be restored by changing the selector.
export function studyVisibility(s){
  const mode=s.mode??'Spectrum';
  const hide=[];
  if(s.points===1)hide.push('span');
  if(mode==='Spectrum')hide.push('metric','analyzer');
  const joint=mode==='Convergence'&&(s.criterion??'Power only')!=='Power only';
  if(!joint&&(mode==='Spectrum'||!s.metric?.startsWith('Order')))hide.push('targetOrder','targetY');
  if(mode!=='Convergence')hide.push('stepM','maxM','tolerance','criterion');
  if(!joint)hide.push('phaseFloor');
  if(!joint||s.criterion!=='Custom')hide.push('phaseTolerance','fieldTolerance');
  if(joint&&s.criterion!=='Custom')hide.push('tolerance');
  if(mode!=='Optimization'&&mode!=='Multi-variable optimization')hide.push('goal','rounds');
  if(mode!=='Optimization'&&mode!=='Parameter sweep')hide.push('axis','layer','start','stop','count');
  else if(globalAxis(s.axis))hide.push('layer');
  return hide;
}

export function needsVariables(model){
  // Keep the editor reachable if a saved axis needs repair before a multi-study can start.
  return model.variables&&(multi(model.study.mode)||model.variables.some(v=>
    v.axis==='Y fill'&&model.layers[v.layer-1]?.shape!=='Rectangle'));
}

export function conditionalFields(profile,m,path,draft,section){
  if(path?.[0]!=='model'||!draft)return [];
  const key=path[1];
  if(profile.branch===3){
    if(key==='study'&&section==='Study settings')return studyVisibility(draft);
    if(key==='layers'){
      const uniform=draft.shape==='Uniform';
      const hide=uniform?['fill','fillY']:draft.shape==='Circle'?['fillY']:[];
      const optical=m.study?.orderY!==undefined&&profile.catalog?.find(s=>s.ui.name===m.study.activeWave)?.planar?.layerMedia;
      if(m.study?.orderY!==undefined)for(const key of ['solid','gap']){
        const inactive=!optical||(uniform&&key==='gap');
        if(inactive)hide.push(key+'Medium');
        if(inactive||draft[key+'Medium']!=='Custom')hide.push(key+'N',key+'K');
      }
      return hide;
    }
    if(key==='variables'){
      if(draft.axis==='Disabled')return ['layer','start','stop','count'];
      if(globalAxis(draft.axis))return ['layer'];
    }
  }
  if(profile.id.startsWith('acoustic-')&&key==='study'&&draft.points===1)return ['stopHz'];
  if(profile.id==='acoustic-1d'){
    if(key==='source'&&draft.kind==='Plane')return ['width'];
    if(key==='layers'){
      if(draft.shape==='Strip')return ['slices','contours'];
      if(draft.shape==='Cylinder')return m.study.method==='Circular'?['fill','contours','slices']:['fill','contours'];
      if(draft.shape==='Polygon')return ['fill','density','speed'];
    }
  }
  return [];
}

export function parameterHint(profile,m,path,draft,section){
  if(profile.branch!==3||!draft||path?.[0]!=='model')return '';
  if(section==='Fourier orders'&&m.study?.orderY!==undefined&&profile.catalog?.find(s=>s.ui.name===m.study.activeWave)?.equation==='maxwell/1')
    return 'Spatial harmonics = (2Mx + 1)(2My + 1). Full, Li and NVF allow 1225 at normal incidence or 289 at oblique incidence. Mapped Fourier allows 2401 at normal incidence.';
  if(section==='Optical materials'&&m.study?.orderY!==undefined)
    return 'Set both exterior media and the shared solid here. Assign materials per layer under Geometry. Choose Au, Ag or Cu in Layers for Johnson-Christy dispersion. Custom n and k stay fixed.';
  if(path[1]==='layers'&&draft.shape==='Uniform')return 'Continuous film across the unit cell. Only thickness and solid material are used.';
  if(path[1]==='layers'&&draft.shape==='Circle'){
    const wave=profile.catalog.find(s=>s.ui.name===m.study.activeWave);
    const medium=m[wave?.ui.group];
    const diameter=draft.fill*Math.min(medium?.period,medium?.periodY);
    const unit=wave?.ui.period===undefined?(wave?.equation==='maxwell/1'?'µm':'m'):
      Object.keys(units).find(key=>units[key]===periodScale(wave));
    const size=unit&&Number.isFinite(diameter)?' Diameter = '+Number(diameter.toPrecision(7))+' '+unit+'.':'';
    return 'Relative diameter uses the smaller period.'+size;
  }
  if(path[1]==='layers'&&m.study?.orderY!==undefined)
    return 'Layers run from incident to exit side. Select Uniform for a continuous film.';
  if(section!=='Study settings')return '';
  if(!draft.mode)return 'This task uses a spectrum. Edit a frequency setting and apply it to enable additional study types.';
  if(multi(draft.mode))return 'Apply the study type, then edit the axes and bounds under Study variables.';
  if(draft.mode==='Convergence')return 'Set the initial Fourier orders under Solver. Check the selected power metric at every frequency.';
  if(draft.mode==='Spectrum')return 'Use one point for a single frequency. Increase the point count to set the frequency span.';
  return 'Set the scan bounds and power metric. Open Results to inspect each evaluation.';
}
