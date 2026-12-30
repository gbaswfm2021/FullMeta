import {dimensionPanel} from './dimensions.js';
import {conditionalFields,needsVariables,parameterHint} from './parameter-visibility.js';
const stages=['Physics','Geometry','Materials','Excitation','Solver','Study','Results'];
const groups=(...children)=>stages.map((title,i)=>({title,children:children[i].filter(Boolean)}));
const node=(key,title,role='objectRoot')=>({role,title,path:['model',key]});
// Different views of one settings object share the original draft and validation.
function view(label,key,fields,except=false){
  return {role:'schemaDeclarations',projection:[{label,path:key?['model',key]:['metadata'],
    sourcePointer:'/rcwa/'+label,rcwa:{fields,except}}]};
}
const numerical=['order','orderY','method','mx','my'];
const incidence=['angleDeg','azimuthDeg','polarization'];
const sample=['frequency','wavelength'];
const periods=['period','periodY'];
const opticalSolver=['fourierOrder','fourierOrderY','convolution','sliceThicknessUm','bottomSliceCount','middleSliceCount','topSliceCount'];
const output=()=>view('Power and diffraction','study',[]);

export function workflowTree(doc,profile,tree){
  const m=doc?.model;
  if(!m||!tree||profile.branch===3&&!m.study)return tree;
  const physics=view(profile.name,null,[]);
  if(profile.branch===3){
    const wave=profile.catalog.find(s=>s.ui.name===m.study.activeWave);
    const ui=wave?.ui;
    const maxwell=wave?.equation==='maxwell/1';
    const angles=maxwell?incidence:(wave?.equation==='fluid/1'||m.study.orderY!==undefined)?incidence.slice(0,2):['angleDeg'];
    const available=ui&&m[ui.group];
    const hasPeriod=available&&periods.some(k=>Object.hasOwn(available,k));
    const hasSource=available&&sample.some(k=>Object.hasOwn(available,k));
    const hasRule=available&&ui.rules&&Object.hasOwn(available,'rule');
    return {...tree,children:groups(
      [view('Wave model','study',['activeWave'])],
      [hasPeriod&&view('Periodicity',ui.group,periods),node('layers','Layers','collection')],
      [available&&view(ui.title,ui.group,[...periods,...sample,'rule'],true)],
      [hasSource&&view(m[ui.group].wavelength!==undefined?'Wavelength':(ui.sourceLabel??'Frequency'),ui.group,sample),
        view('Incident wave','study',angles)],
      [view('Fourier orders','study',numerical),hasRule&&view('Factorization',ui.group,['rule'])],
      [view('Study settings','study',['activeWave',...numerical,...incidence,...(maxwell?[]:['analyzer'])],true),needsVariables(m)&&node('variables','Study variables','collection')],
      [output()])};
  }
  if(profile.branch){
    const fluid=['density','speed'],solver=[...numerical,'port'];
    return {...tree,children:groups([physics],[node('cell','Unit cell'),node('layers','Layers','collection')],
      [view('Ambient fluid','source',fluid)],[view('Incident wave','source',fluid,true)],
      [view('Fourier orders','study',solver)],[view('Frequency sweep','study',solver,true)],[output()])};
  }
  const find=title=>tree.children.find(c=>c.title===title);
  const study=m.customStudy?'customStudy':m.study?'study':'setup';
  const geometry=tree.children.find(c=>c.title==='Geometry'&&m[c.children[0].path[1]]);
  const media=['airIndex','silicaIndex','titaniaIndex','incidentIndex','exitIndex'];
  const light=['incidenceAngleDeg','polarization'];
  const scan=['wavelengthStartUm','wavelengthStepUm','wavelengthEndUm','transmittedOrder'];
  const children=groups([physics,...find('Definitions').children],
    geometry?.children??[view('Grating parameters','setup',[...media,...light,...scan,...opticalSolver],true),node('layers','Layers','collection')],
    [m.materials&&node('materials','Refractive indices'),m.setup&&view('Refractive indices','setup',media)],
    m.excitation?find('Input').children:[view('Incident wave','setup',light)],
    [view('Fourier settings',study,opticalSolver)],
    [study==='setup'?view('Wavelength sweep',study,scan):view('Wavelength sweep',study,opticalSolver,true)],find('Results').children);
  // Keep the optical material collection itself as the right-click target.
  if(m.materialLibrary)children[2]=find('Materials');
  return {...tree,children};
}

export function withWorkflow(editor,profile){
  let sync;
  return {...editor,
    settingsFieldChange(args){
      const change=editor.settingsFieldChange?.(args);
      if(!profile.id.startsWith('acoustic-'))return args.selectedPath?.[1]==='customGeometry'?{...change,redrawPreview:true}:change;
      // Older strips may omit the optional contour text. Materialize it in the draft only.
      if(profile.id==='acoustic-1d'&&args.selectedPath?.[1]==='layers'&&args.path.at(-1)==='shape'
        &&args.value==='Polygon'&&!Object.hasOwn(args.draft,'contours')){
        args.draft.contours='';
        return {...change,refreshSettings:true,redrawPreview:true};
      }
      return {...change,redrawPreview:true};
    },
    treeDescriptorForModel:(doc,tree)=>workflowTree(doc,profile,tree),
    mountEditorPanels(args){
      const {settingsView}=args;
      const doc=settingsView.ownerDocument;
      const sizes=dimensionPanel(args,profile);
      const results=doc.createElement('div');
      const info=doc.createElement('p');
      info.className='field-info';
      settingsView.prepend(info);
      results.hidden=true;
      if(profile.branch)settingsView.append(results);
      const dispose=editor.mountEditorPanels({...args,settingsView:profile.branch?results:settingsView});
      const style=doc.createElement('style');
      settingsView.append(style);
      sync=({selectedSchemaProjection:selection,selectedPath:path,model,settingsDraft})=>{
        // A collection or overview selection may clear the path before the projection.
        if(!path||selection?.path?.join('/')!==path.join('/'))selection=null;
        const spec=selection?.rcwa;
        const isOutput=selection?.label==='Power and diffraction';
        const overview=spec&&path?.[0]==='metadata';
        const solver=selection?.label==='Fourier settings';
        const hidden=overview||isOutput;
        const stale=profile.branch===3&&spec&&path?.[0]==='model'&&path[1]!=='study'&&
          path[1]!==profile.catalog.find(s=>s.ui.name===model?.model?.study?.activeWave)?.ui.group;
        const draft=settingsDraft??path?.reduce((obj,k)=>obj?.[k],model);
        sizes.update(model?.model,stale?null:path,draft,selection?.label);
        const extra=conditionalFields(profile,model?.model,path,draft,selection?.label);
        const hint=parameterHint(profile,model?.model,path,draft,selection?.label);
        const message=stale?'The wave model changed. Select the updated item in the tree.'
          :!path?'Start with Physics, then define the geometry, materials and excitation. Review Solver and Study before opening Results.'
          :selection?.label==='Wave model'?'Apply a wave change to refresh the material and excitation entries in the tree.'
          :hint?hint
          :overview?profile.description+' Configure geometry, materials and excitation before choosing a study.'
          :isOutput?'Results update after valid edits. Choose a frequency or evaluation to inspect diffraction orders.'
          :selection?.label==='Ambient fluid'?'Set the exterior fluid here. Edit each layer under Geometry for its material properties.':'';
        info.hidden=!message;
        info.textContent=message;
        results.hidden=!isOutput;
        const rules=[];
        if(hidden||stale)rules.push('#settings-table');
        else for(const {fields,except} of [spec??{},{fields:extra,except:true}]){
          if(!fields?.length)continue;
          // Expression-backed optical inputs have paths such as ["fourierOrder","expression"].
          const match=fields.map(k=>'[data-setting-path^='+JSON.stringify(JSON.stringify([k]).slice(0,-1))+']').join(',');
          rules.push('#settings-table tbody tr:has([data-setting-path])'+(except?':has('+match+')':':not(:has('+match+'))'));
        }
        if(solver||path?.[1]==='setup'&&selection?.label!=='Wavelength sweep')rules.push('#rcwa-study-panel','#rcwa-customStudy-panel','#rcwa-setup-panel');
        const css=rules.length?'#settings-view :is('+rules.join(',')+'){display:none!important}':'';
        if(style.textContent!==css)style.textContent=css;
      };
      return ()=>{sync=null;sizes.dispose();dispose?.();results.remove();info.remove();style.remove();};
    },
    renderPreview(args){sync?.(args);return editor.renderPreview(args);}
  };
}
