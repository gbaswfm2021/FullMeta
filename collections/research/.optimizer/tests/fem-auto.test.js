import test from 'node:test';
import assert from 'node:assert/strict';
import {runFemEvaluation} from '../fem-auto.js';
import {archiveFemGeometry} from '../mesh-archive.js';

function harness({sweep=false,changeSource=false,switchAt=null,invalidRaw=false}={}) {
  const modelPath='projects/example/fem_model.json',sourceHash='a'.repeat(64),candidateHash='b'.repeat(64);
  const settings={femModel:modelPath,studyId:'heat',objective:'meanT',objectiveUnit:'K',variables:[{name:'right',unit:'K'}]};
  const source={application:'fem',metadata:{id:'source'},scenario:{profileId:'thermal-2d'},model:{
    parameters:[{symbol:'right',expression:'400',unit:'K'}],variables:[{symbol:'meanT',unit:'K'}],
    study:[{id:'heat',type:'stationary',...(sweep?{parameterSweep:{parameters:[]}}:{})}]}};
  const state={document:{path:modelPath,model:structuredClone(source),contentHash:sourceHash},selection:{path:[]}};
  const candidateName=`bo-${'c'.repeat(32)}-e1.json`,candidatePath=`projects/example/${candidateName}`;
  const kinds=['cache','gmshLog','map','mesh','msh','report','source'];
  const geometry={geometryHash:'1'.repeat(64),files:Object.fromEntries(kinds.map(kind=>[kind,{
    path:`../mesh/${kind}.bin`,bytes:1,sha256:'6e340b9cffb37a989ca544e6bb780a2c78901d3fb33738768511a30617afa01d'}]))};
  let revision=0,filename='',draft,reads=0,nativeCalls=0,lastCommand='',switched=false;const commands=[];
  const editor={
    async waitUntilVisible(){if(!switched&&((switchAt==='field.set'&&lastCommand==='document.fileDialog.submit')
      ||(switchAt==='draft.apply'&&lastCommand==='field.set')
      ||(switchAt==='document.save'&&lastCommand==='draft.apply'))){switched=true;revision++;state.document={path:modelPath,model:structuredClone(source),contentHash:sourceHash};}},
    async inspect(){return {revision,document:{path:state.document.path},selection:structuredClone(state.selection),transactions:{unsaved:false},nativeOperations:{actions:[{id:'fem.runStudy',execution:{operation:'fem.studyRun'}}]}};},
    async snapshot(){return {revision,state:structuredClone(state)};},
    async dispatch(name,args,expected){assert.equal(expected,revision);revision++;lastCommand=name;commands.push({name,path:state.document.path});
      if(name==='document.fileDialog.update')filename=args.fields.file;
      else if(name==='document.fileDialog.submit'){assert.equal(filename,candidateName);state.document.path=candidatePath;state.document.model.metadata.id='ModelCopy_1';}
      else if(name==='field.set')draft={index:args.path[2],value:args.value};
      else if(name==='draft.apply'){state.document.model.model.parameters[draft.index].expression=draft.value;
        state.drafts={settingsDirty:false,jsonDirty:false,fields:[['expression',{error:invalidRaw?'Invalid expression':''}]]};}
      else if(name==='document.save')state.document.contentHash=candidateHash;
      else if(name==='selection.select')state.selection.path=args.path;
      else assert.equal(name,'document.saveAsDialog');
      return {revision};},
    async nativeAction(action,expected){assert.equal(action,'fem.runStudy');assert.equal(expected,revision);nativeCalls++;
      const dir='projects/example/fem_runs/study-1',identity={id:'fem.studyRun',version:1,digest:'d'.repeat(64)};
      const terminal={type:'complete',state:'success',runId:'study-1',runDirectory:dir,csv:'output/heat.csv',completedPoints:1,totalPoints:1,
        operationContract:identity,outputFiles:[`${dir}/run.json`,`${dir}/request.json`,`${dir}/output/heat.csv`]};
      return {terminal,operationId:'op-1',document:{path:candidatePath},selection:structuredClone(state.selection),
        model:structuredClone(state.document.model),modelHash:candidateHash};},
  };
  const readDocument=async path=>{if(path===modelPath){reads++;return {model:structuredClone(source),contentHash:changeSource&&reads>1?'e'.repeat(64):sourceHash};}
    assert.equal(path,candidatePath);return {model:structuredClone(state.document.model),contentHash:candidateHash};};
  const readArtifact=async path=>{const dir='projects/example/fem_runs/study-1',candidate=structuredClone(state.document.model),identity={id:'fem.studyRun',version:1,digest:'d'.repeat(64)};
    const values={
      [`${dir}/run.json`]:{schema:'fullmeta-run/1',kind:'study',state:'completed',runId:'study-1',operationId:'op-1',operationContract:identity,
        geometry,
        model:{file:candidatePath,sha256:'e'.repeat(64),snapshot:candidate},study:{id:'heat',type:'stationary',snapshot:candidate.model.study[0]},
        artifacts:{csv:'output/heat.csv',csvBytes:'case,meanT\n0,350\n'.length},progress:{completedPoints:1,totalPoints:1}},
      [`${dir}/request.json`]:{schema:'fem-solver-request/1',studyId:'heat',solver:'thermal-2d',modelFile:'model.json',outputDirectory:'output',csvFilename:'heat.csv'},
      [`${dir}/model.json`]:candidate,[`${dir}/output/heat.csv`]:'case,meanT\n0,350\n'};
    assert.ok(Object.hasOwn(values,path));const value=values[path],text=typeof value==='string'?value:JSON.stringify(value);
    return {text,bytes:text.length,sha256:'f'.repeat(64)};};
  const archived=new Map();
  const archiveGeometry=async ({receipt,runDirectory})=>archiveFemGeometry({receipt,runDirectory,
    prefix:`projects/example/optimizer-geometry-${'c'.repeat(32)}-e1`,
    readBytes:async()=>new Uint8Array([0]),
    writeDocument:async(path,value)=>{archived.set(path,structuredClone(value));return {contentHash:'a'.repeat(64)};},
    readDocument:async path=>({model:structuredClone(archived.get(path)),contentHash:'a'.repeat(64)})});
  const archivePrefix=`projects/example/optimizer-geometry-${'c'.repeat(32)}-e1`;
  return {args:{editor,settings,proposal:{index:1,parameters:{right:400}},sourceHash,candidateName,archivePrefix,readDocument,readArtifact,archiveGeometry},source,commands,getNativeCalls:()=>nativeCalls};
}

test('uses a copied visible FEM candidate and records the matching stationary global',async()=>{
  const {args,source,getNativeCalls}=harness();let savedCandidate;
  const {result,evidence}=await runFemEvaluation({...args,onCandidate:async value=>{savedCandidate=value;}});
  assert.equal(result.value,350);assert.equal(result.operationId,'op-1');assert.equal(getNativeCalls(),1);
  assert.equal(savedCandidate.path,evidence.candidatePath);assert.equal(evidence.model.metadata.id,'ModelCopy_1');
  assert.equal(evidence.geometryArchive.geometryHash,'1'.repeat(64));
  assert.equal(evidence.geometryArchive.files.length,7);
  assert.equal(source.metadata.id,'source');assert.equal(source.model.parameters[0].expression,'400');
});

test('rejects an archive index that does not match the receipt',async()=>{
  const item=harness(),original=item.args.archiveGeometry;
  item.args.archiveGeometry=async args=>{const result=await original(args);result.files[3].sha256='2'.repeat(64);return result;};
  await assert.rejects(runFemEvaluation(item.args),/archive does not match/i);
});

test('does not accept a FEM observation if its mesh cannot be archived',async()=>{
  const item=harness();
  await assert.rejects(runFemEvaluation({...item.args,archiveGeometry:async()=>{throw new Error('mesh changed');}}),/mesh changed/);
  assert.equal(item.getNativeCalls(),1);
});

test('rechecks source and candidate after the geometry archive completes',async()=>{
  for(const changed of ['source','candidate']){
    const item=harness(), originalRead=item.args.readDocument, originalArchive=item.args.archiveGeometry;
    let archived=false;
    item.args.readDocument=async path=>{
      const result=await originalRead(path);
      if(archived&&changed==='source'&&path===item.args.settings.femModel)result.contentHash='9'.repeat(64);
      if(archived&&changed==='candidate'&&path.endsWith(item.args.candidateName))result.model.model.parameters[0].expression='399';
      return result;
    };
    item.args.archiveGeometry=async value=>{const result=await originalArchive(value);archived=true;return result;};
    await assert.rejects(runFemEvaluation(item.args),/source FEM model changed|candidate changed while/i);
  }
});

test('rechecks the saved source after waiting for the FEM editor to become visible',async()=>{
  const item=harness(), originalRead=item.args.readDocument, originalArchive=item.args.archiveGeometry;
  const originalWait=item.args.editor.waitUntilVisible;
  let archived=false, changed=false;
  item.args.archiveGeometry=async value=>{const result=await originalArchive(value);archived=true;return result;};
  item.args.editor.waitUntilVisible=async()=>{await originalWait();if(archived)changed=true;};
  item.args.readDocument=async path=>{
    const result=await originalRead(path);
    if(changed&&path===item.args.settings.femModel)result.contentHash='9'.repeat(64);
    return result;
  };
  await assert.rejects(runFemEvaluation(item.args),/source FEM model changed/i);
});

test('never edits or saves the source if the visible document switches during an evaluation',async()=>{
  for(const switchAt of ['field.set','draft.apply','document.save']){
    const item=harness({switchAt});await assert.rejects(runFemEvaluation(item.args),/visible FEM document changed/i);
    assert.equal(item.getNativeCalls(),0);
    assert.equal(item.commands.some(command=>command.path==='projects/example/fem_model.json'&&['field.set','draft.apply','document.save'].includes(command.name)),false);
    assert.equal(item.source.model.parameters[0].expression,'400');
  }
});

test('accepts a retained valid raw field but rejects an invalid field before saving',async()=>{
  const item=harness({invalidRaw:true});await assert.rejects(runFemEvaluation(item.args),/visible FEM draft/i);
  assert.equal(item.commands.some(command=>command.name==='document.save'),false);assert.equal(item.getNativeCalls(),0);
});

test('halts before a native run if the source changes or the Study has a sweep',async()=>{
  for(const options of [{changeSource:true},{sweep:true}]){
    const item=harness(options);await assert.rejects(runFemEvaluation(item.args));assert.equal(item.getNativeCalls(),0);
  }
});
