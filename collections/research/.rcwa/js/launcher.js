import {defaultWave} from '../scalar/model.js';
import {createDraft} from './profiles.js';

const dedicated={
  'optical-1d':['Optics','Layer stack','Build a grating or film stack with a material library. Compare TE and TM over a wavelength range.'],
  'optical-2d':['Optics','Pillar array','Set x and y periods, pillar dimensions and port materials. Study diffraction orders (m, n) over a wavelength range.'],
  'acoustic-1d':['Acoustics','Layered cell','Define a periodic strip, fluid layers and the incident medium. Sweep frequency for pressure diffraction.'],
  'acoustic-2d':['Acoustics','Layered cell','Define a fluid unit cell with two periods. Sweep frequency and inspect pressure diffraction orders (m, n).']
};

// The workspace provides one selector. Keep its shortcuts separate from disk profile IDs.
export function creationChoices(modes){
  const choices=[];
  for(const mode of modes){
    const {id,dimension}=mode;
    const add=(family,label,description,wave,first=false)=>{
      choices.push({id:!wave||first?id:id+'-'+encodeURIComponent(wave),
        name:[family,dimension+'D',label].join(' · '),description,status:'available',
        profileId:id,wave,family,dimension});
    };
    if(mode.branch!==3){
      add(...(dedicated[id]??['RCWA',mode.name,mode.description]));
      continue;
    }
    const preferred=mode.catalog?.length&&defaultWave(mode.catalog,dimension);
    mode.catalog?.forEach(({ui})=>{
      const meta=ui.launcher;
      if(meta?.demoOnly) return;
      const geometry=dimension===1?'One period along x.':'Two periods with rectangular or circular pillars.';
      const hint=meta?.hint||'Set material properties under '+ui.title+'.';
      add(meta?.family||'Waves',meta?.label||ui.name,geometry+' '+hint+' Choose Study settings under Study.',ui.name,ui.name===preferred);
    });
  }
  const rank=family=>family==='Optics'?0:family==='Acoustics'?1:2;
  return choices.sort((a,b)=>rank(a.family)-rank(b.family)||a.dimension-b.dimension);
}

export function createFromChoice(choices,declaration,modes,initialize,args){
  const choice=choices.find(c=>c.id===args.profileId);
  const draft=createDraft(declaration,modes,initialize,{...args,profileId:choice?.profileId??args.profileId});
  if(choice?.wave){
    draft.model.study.activeWave=choice.wave;
    draft.metadata.name=choice.name;
  }
  return draft;
}
