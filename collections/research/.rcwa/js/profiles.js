import {projectScalar} from '../scalar/model.js';
import {withExpressionFields} from './definition-inputs.js';
import {migrateMaterials} from './material-regions.js';

export async function loadScenarios(read) {
  const registry=await read('registry.json');
  if(registry.format!=='fullmeta-rcwa-scenario-registry/1'||registry.packages.filter(p=>p.default).length!==1)
    throw Error('Invalid RCWA scenario registry.');
  const seen=new Set();
  return Promise.all(registry.packages.map(async entry=>{
    if(seen.has(entry.id)||entry.file!==entry.id.replaceAll('-','')+'.json'||!/^[a-z0-9]+\.json$/.test(entry.file))
      throw Error('Invalid RCWA scenario entry: '+entry.id);
    seen.add(entry.id);
    const mode=await read(entry.file);
    if(mode.physics==='vector'){
      if(mode.id!==entry.id||mode.id!=='vector-2d'||mode.dimension!==2||mode.branch!==3||mode.engine!=='scalar/worker.js')
        throw Error('Invalid vector profile');
      const shared=await read('scalar1d.json');
      const metadata=structuredClone(shared.metadata);
      metadata.properties.name.default=mode.name;
      return {...shared,...mode,metadata,default:entry.default,editor:{...shared.editor,
        overviewNote:'Choose an installed wave model. Set both periods under Geometry. Add patterned layers or uniform films in incident-to-exit order. For Maxwell waves, assign the solid and background in each layer.'}};
    }
    if(mode.physics==='scalar'){
      if(mode.id!==entry.id || mode.id!=='scalar-1d' || mode.dimension!==1 ||
        mode.branch!==3 || mode.engine!=='scalar/worker.js') throw Error('Invalid scalar profile');
      return {...mode,default:entry.default};
    }
    const acoustic=mode.physics==='acoustics';
    if(mode.id!==entry.id || ![1,2].includes(mode.dimension) ||
      mode.id!==(acoustic?'acoustic':'optical')+'-'+mode.dimension+'d' ||
      mode.branch!==(acoustic?mode.dimension:0) ||
      mode.engine!==(acoustic?'acoustic/worker.js':'rcwa-engine'))
      throw Error('Inconsistent RCWA profile: '+entry.id);
    return {...mode,default:entry.default};
  }));
}
export function opticalProfile(project) {
  return project?.model?.customGeometry?.periodYUm === undefined
    ? {id:'optical-1d',name:'Optical 1D'} : {id:'optical-2d',name:'Optical 2D'};
}
export function identifyProfile(value) {
  if(value?.model?.study?.activeWave && Array.isArray(value.model.layers)){
    const s=value.scenario;
    if(Object.hasOwn(value.model.study,'orderY')){
      if(s&&(s.physics!=='vector'||s.profileId!=='vector-2d'||s.dimension!==2))throw Error('Invalid vector task profile');
      return 'vector-2d';
    }
    if(s && (s.physics!=='scalar'||s.profileId!=='scalar-1d'||s.dimension!==1))
      throw Error('Invalid scalar task profile');
    return 'scalar-1d';
  }
  const cell=value?.model?.cell;
  let id;
  if(!cell) id=opticalProfile(value).id;
  else if ('period' in cell && !('periodX' in cell || 'periodY' in cell)) id='acoustic-1d';
  else if ('periodX' in cell && 'periodY' in cell && !('period' in cell)) id='acoustic-2d';
  else throw Error('Invalid acoustic unit cell. Specify either period or periodX and periodY.');
  const s=value?.scenario;
  if(s && (s.profileId!==id || s.dimension!==Number(id.at(-2)) ||
    s.physics!==(cell?'acoustics':'optics'))) throw Error('RCWA scenario does not match the unit cell.');
  return s?.profileId??id;
}
export function selectSchema(declaration,profile) {
  const schema={...declaration};
  schema.properties={...schema.properties,model:declaration.properties.model.oneOf[profile.branch]};
  if (profile.branch) {
    schema.properties.metadata=profile.metadata;
    schema['x-fullmeta-ui-tree']=profile.tree;
    schema['x-fullmeta-ui-modelEditor']=profile.editor;
    delete schema['x-fullmeta-ui-graphicsInterfaces'];
    delete schema['x-fullmeta-ui-behavior'];
    schema['x-fullmeta-runtime']={schema:'fullmeta-model-runtime/1',storage:schema['x-fullmeta-runtime'].storage,editorApi:{}};
  }
  if(profile.branch===3){
    if(!profile.catalog)throw Error(profile.catalogError||'Missing scalar scenario catalog');
    projectScalar(schema,profile.catalog,profile.dimension);
  }
  return schema;
}
function opticalDraft(schema,mode,projectId,preset) {
  const props=schema.properties.model.properties;
  const defaults=key=>Object.fromEntries(Object.entries(props[key].properties)
    .filter(([,v])=>Object.hasOwn(v,'default')).map(([k,v])=>[k,structuredClone(v.default)]));
  const data={parameters:[],variables:[],results:structuredClone(props.results.default)};
  if(preset){
    data.layers=[];
    const inputs=defaults('setup');
    for(const key of ['geometry','materials','excitation','study'])
      data[key]=Object.fromEntries(Object.keys(props[key].properties).filter(k=>Object.hasOwn(inputs,k)).map(k=>[k,inputs[k]]));
  }else{
    for(const key of ['customGeometry','ports','customStudy']) data[key]=defaults(key);
    for(const [key,settings] of Object.entries(mode.starterDefaults))
      data[key]={...data[key],...structuredClone(settings)};
  }
  return {application:'rcwa',format:'fullmeta-rcwa/1',
    metadata:{id:projectId,name:preset?'Tapered dielectric grating':mode.dimension===2?'RCWA 2D rectangular pillar array':'RCWA 1D layer stack'},
    model:withExpressionFields(migrateMaterials(data))};
}
export function createDraft(declaration,modes,initialize,{projectId,profileId}) {
  const aliases=new Map([['custom','optical-1d'],['vector','optical-2d'],['preset','optical-1d']]);
  const id=aliases.get(profileId)??profileId??modes.find(p=>p.default).id;
  const mode=modes.find(p=>p.id===id);
  if(!mode) throw Error('Unknown RCWA profile: '+id);
  const schema=selectSchema(declaration,mode);
  const value=mode.branch ? initialize(schema,{projectId,schemaReference:'rcwa',
    makeId:base=>base+'-'+crypto.randomUUID(),makeName:(_path,base)=>base})
    : opticalDraft(schema,mode,projectId,profileId==='preset');
  value.metadata.id=projectId;
  if(mode.branch) value.metadata.name=mode.name+' RCWA';
  value.scenario={physics:mode.physics,dimension:mode.dimension,profileId:id};
  value['x-fullmeta-schema']={name:'rcwa',id:declaration.$id,version:declaration['x-fullmeta-version']};
  identifyProfile(value);
  return value;
}
