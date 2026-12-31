import {external,operatorFile,vector} from './operators.mjs';
import {recommend} from './recommend.mjs';
import {opticalIndex} from './dispersion.mjs';
import {solveWave} from './engine.mjs';

const own=(obj,key)=>Object.hasOwn(obj,key);
const positive=x=>Number.isFinite(x)&&x>0;
const identifier=k=>typeof k==='string' && /^[A-Za-z][A-Za-z0-9_]{0,47}$/.test(k)
  && !own(Object.prototype,k);
const validRule=r=>['direct','inverse','mixed','nvf','mapped'].includes(r);
const validChoice=(s,r)=>validRule(r)||(r==='auto'&&s.equation==='maxwell/1'&&
  s.ui.name==='Vector Maxwell'&&s.ui.periodY!==undefined&&!!s.planar?.layerMedia);
function assert(ok,message){if(!ok)throw Error(message);}

// Small arithmetic trees, never executable input or arbitrary property paths.
function evaluate(expr,params,depth=0){
  assert(depth<=16,'Expression too deep');
  if(Number.isFinite(expr))return expr;
  if(typeof expr==='string'){
    assert(own(params,expr)&&Number.isFinite(params[expr]),'Unknown numeric input: '+expr);
    return params[expr];
  }
  assert(Array.isArray(expr)&&expr.length>=3&&expr.length<=17,'Invalid expression');
  const [op,...args]=expr;
  const v=args.map(x=>evaluate(x,params,depth+1));
  assert(v.every(Number.isFinite),'Expected real operands');
  const [x,y]=v;
  if(op==='pair'&&v.length===2)return v;
  let value;
  if(op==='mul')value=v.reduce((a,b)=>a*b);
  if(op==='add')value=v.reduce((a,b)=>a+b);
  if(op==='sub'&&v.length===2)value=x-y;
  if(op==='div'&&v.length===2)value=x/y;
  assert(Number.isFinite(value),'Invalid or non-finite operation: '+op);
  return value;
}

function mapInputs(s,params){
  const ui=s.ui;
  for(const [key,f] of Object.entries(ui.fields)){
    const v=params[key];
    assert(f.type==='string'?f.enum.includes(v):Number.isFinite(v)&&
      v>=(f.minimum??-Infinity)&&v<=(f.maximum??Infinity)&&
      (f.type!=='integer'||Number.isInteger(v)), 'Invalid value for '+f.title);
  }
  const period=evaluate(ui.period,params),frequency=evaluate(ui.frequency,params);
  assert(positive(period)&&positive(frequency),'Period and frequency must be positive');
  assert(ui.materials&&own(ui.materials,'ambient')&&own(ui.materials,'bar'),'Provide ambient and bar materials');
  const materials={};
  for(const region of Object.keys(ui.materials)){
    assert(['ambient','bar','exit'].includes(region),'Invalid region');
    const entries=Object.entries(ui.materials[region]);
    const material=Object.fromEntries(entries.map(([k,expr])=>{
      assert(identifier(k),'Invalid material key');
      return [k,evaluate(expr,params)];
    }));
    for(const key of external(s)?[]:[...Object.keys(s.A),...Object.keys(s.B)])
      assert(own(material,key),'Missing material property '+key);
    materials[region]=material;
  }
  const rule=ui.rules?ui.rules.choices[params[ui.rules.field]]:s.factorization;
  assert(validChoice(s,rule),'Invalid factorization');
  const periodY=ui.periodY===undefined?undefined:evaluate(ui.periodY,params);
  assert(periodY===undefined||positive(periodY),'Invalid Y period');
  return {period,periodY,frequency,materials,rule};
}

function validateEntry(s,names,groups){
  const u=s.ui;
  assert(u&&typeof u.name==='string'&&u.name.trim()&&!names.has(u.name),'Invalid or duplicate wave name: '+u?.name);
  assert(u.sourceLabel===undefined||(typeof u.sourceLabel==='string'&&u.sourceLabel.trim()),'Invalid source label');
  assert(u.position===undefined||Number.isFinite(u.position),'Invalid menu position');
  assert(identifier(u.group)&&!['layers','study','variables'].includes(u.group)&&typeof u.title==='string'&&u.title,'Invalid material group');
  if(external(s)){
    operatorFile(s);
    if(vector(s)){
      const a=s.channels;
      assert(Array.isArray(a)&&a.length>=2&&a.length<=8&&a.every(identifier)&&new Set(a).size===a.length,'Invalid vector channels');
      for(const key of ['inputMode','outputMode'])
        assert(u.fields[key]?.type==='string'&&JSON.stringify(u.fields[key].enum)===JSON.stringify(a),'Invalid '+key);
      assert(s.factorization==='direct'&&!u.rules,'Vector plugins require direct assembly');
    }
    assert(s.A===undefined&&s.B===undefined&&!s.planar?.layerMedia,'Operator defines its own coefficients');
  }else assert(s.operator===undefined,'Unexpected physics operator');
  assert((external(s)||['scalar-divergence/1','maxwell/1','fluid/1'].includes(s.equation))&&[1,-1].includes(s.orderSign)&&validRule(s.factorization)&&
    typeof s.field==='string'&&s.field.length,'Invalid scalar definition: '+u.name);
  for(const rule of external(s)?[]:[s.A,s.B]){
    assert(rule&&typeof rule==='object'&&!Array.isArray(rule),'Invalid coefficient');
    for(const [key,power] of Object.entries(rule))
      assert(identifier(key)&&Number.isInteger(power)&&Math.abs(power)<=4,'Invalid coefficient term');
  }
  for(const [key,f] of Object.entries(u.fields)){
    assert(identifier(key)&&typeof f.title==='string'&&f.title&&
      Object.keys(f).every(k=>['type','title','description','enum','default','minimum','maximum'].includes(k)),'Invalid field '+key);
    if(f.type==='string')assert(Array.isArray(f.enum)&&f.enum.every(x=>typeof x==='string'),'Invalid choices');
    else assert(['number','integer'].includes(f.type)&&[f.minimum,f.maximum].every(x=>x===undefined||Number.isFinite(x)),'Invalid numeric field');
  }
  if(u.rules)assert(own(u.fields,u.rules.field)&&u.fields[u.rules.field].enum?.every(v=>
    own(u.rules.choices,v)&&validChoice(s,u.rules.choices[v])),'Incomplete rule mapping');
  const signature=JSON.stringify([u.title,u.fields]);
  assert(!groups.has(u.group)||groups.get(u.group)===signature,'Conflicting group: '+u.group);
  mapInputs(s,defaults(u));
  // Commit only fully validated entries, so a bad definition cannot reserve a name.
  groups.set(u.group,signature);
  names.add(u.name);
}

// Tests and programmatic callers fail fast. File discovery can isolate invalid entries.
function collect(entries,onInvalid,project){
  const names=new Set(),groups=new Map(),catalog=[];
  for(const entry of entries){
    try{
      const s=project?project(entry):entry;
      validateEntry(s,names,groups);
      catalog.push(s);
    }catch(error){
      if(!onInvalid)throw error;
      onInvalid(entry,error);
    }
  }
  assert(catalog.length,'No valid wave scenarios found');
  return catalog.sort((a,b)=>(a.ui.position??100)-(b.ui.position??100));
}
export function catalogOf(entries,onInvalid){
  return collect(entries,onInvalid);
}
const defaults=u=>Object.fromEntries(Object.entries(u.fields).map(([k,f])=>[k,f.default]));

// Reuse the 1D constitutive parameters and add the scenario's planar inputs.
export function planarCatalog(catalog,onInvalid){
  const entries=catalog.filter(s=>s.planar);
  return collect(entries,onInvalid,entry=>{
    const s=structuredClone(entry),{ui,planar}=s;
    assert(planar.periodY!==undefined,'Missing planar Y period mapping');
    if(!['maxwell/1','fluid/1'].includes(s.equation))
      assert(s.factorization==='direct'&&!ui.rules&&!planar.layerMedia,'Scalar 2D requires direct factorization');
    ui.fields={...ui.fields,...planar.fields};
    ui.materials={...ui.materials,...planar.materials};
    ui.periodY=planar.periodY;
    if(planar.layerMedia){
      ui.fields.rule.enum.push(...Object.keys(planar.factorizations??{}));
      Object.assign(ui.rules.choices,planar.factorizations);
      ui.fields.ambient.title='Incident index n';
      ui.fields.index.title='Default solid index n';
      ui.fields.loss.title='Default solid extinction k';
    }
    for(const field of Object.values(ui.fields))field.title=field.title.replace('Period (','X period (').replace('Strip ','Pillar ').replace('TM factorization','Maxwell factorization');
    return s;
  });
}

// Keep legacy project identities independent of plugin menu order.
export function defaultWave(catalog,dimension){
  const preferred=dimension===2?'Vector Maxwell':'Pressure acoustics';
  const visible=catalog.filter(s=>!s.ui.launcher?.demoOnly);
  return (visible.find(s=>s.ui.name===preferred)??visible[0]??catalog[0]).ui.name;
}

// Generate a per-task projection. Keep the shared method declaration immutable.
export function projectScalar(schema,catalog,dimension=1){
  const model=structuredClone(schema.properties.model),tree=structuredClone(schema['x-fullmeta-ui-tree']);
  const wave=model.properties.study.properties.activeWave;
  const study=model.properties.study;
  const sp=study.properties,layers=model.properties.layers,lp=layers.items.properties;
  const vars=model.properties.variables;
  if(dimension===2){
    Object.assign(sp.order,{title:'Fourier order Mx',default:2,maximum:48});
    Object.assign(sp.maxM,{title:'Convergence limit Mx',default:5,maximum:48});
    sp.stepM.default=1;
    study.required.push('orderY','targetY');
    lp.fill.title='X fill or relative diameter';
    lp.ratio.title='Thickness / X period';
    layers.items.title='Layer';
    lp.shape.title='Layer shape';
    lp.shape.enum.push('Uniform');
    const optical=catalog.find(s=>s.planar?.layerMedia);
    const media=optical?.planar.layerMedia;
    if(media){
      for(const [key,label,initial] of [['solid','Solid','Default solid'],['gap','Background','Incident']]){
        Object.assign(layers.default[0],{[key+'Medium']:initial,[key+'N']:1,[key+'K']:0});
        lp[key+'Medium']={type:'string',title:label+' material',enum:[...Object.keys(media),'Custom',...(optical.planar.dispersion??[])],default:initial};
        lp[key+'N']={...optical.ui.fields.index,title:label+' index n',default:1};
        lp[key+'K']={...optical.ui.fields.loss,title:label+' extinction k',default:0};
      }
    }
    layers.items.required.push('shape','fillY');
    lp.name.default='Pillar';
    Object.assign(layers.default[0],{shape:'Rectangle',fillY:.6,name:'Pillar'});
    Object.assign(vars.default[1],{axis:'Y fill',start:.2,stop:.8});
    for(const menu of tree.actionMenus)for(const e of menu.entries)e.label=e.label.replace('scalar layer','layer');
  }else{
    delete sp.orderY;delete sp.targetY;delete lp.shape;delete lp.fillY;
    for(const a of [sp,vars.items.properties])a.axis.enum=a.axis.enum.filter(x=>x!=='Y fill');
  }
  study.default=Object.fromEntries(Object.entries(study.properties).map(([k,v])=>[k,v.default]));
  study.default.activeWave=defaultWave(catalog,dimension);
  wave.enum=catalog.map(s=>s.ui.name);wave.default=study.default.activeWave;
  for(const {ui:u} of catalog){
    if(own(model.properties,u.group))continue;
    model.properties[u.group]={type:'object',properties:u.fields,required:Object.keys(u.fields),
      additionalProperties:false,default:defaults(u)};
    tree.children.push({role:'objectRoot',path:['model',u.group],title:u.title});
  }
  schema.properties.model=model;
  schema['x-fullmeta-ui-tree']=tree;
}
export function settings(model,catalog){
  const study=model.study,s=catalog.find(x=>x.ui.name===study.activeWave);
  assert(s,'Select a scalar wave model. Missing scenario: '+study.activeWave);
  const params={...defaults(s.ui),...model[s.ui.group]};
  const {period,periodY,frequency,materials,rule}=mapInputs(s,params);
  assert((periodY!==undefined)===(study.orderY!==undefined),'Missing or mismatched planar scenario');
  assert(Number.isInteger(study.points)&&study.points>=1&&study.points<=201,'Invalid point count');
  if(study.points>1 && !(study.span>0))throw Error('Set a positive frequency span for multiple points.');
  const frequenciesHz=Array.from({length:study.points},(_,i)=>frequency*
    (1+(study.points===1?0:(i/(study.points-1)-0.5)*study.span/100)));
  // Preserve legacy links for tasks written before per-layer media were available.
  function region(l,i,key,fallback){
    const links=periodY && s.planar?.layerMedia;
    const choice=l[key+'Medium'];
    if(!links||choice===undefined)return fallback;
    if(s.planar.dispersion?.includes(choice)){
      const id='metal'+choice;
      if(!materials[id]){
        for(const hz of frequenciesHz)opticalIndex(choice,hz);
        materials[id]={mu:materials.bar.mu,dispersion:choice};
      }
      return id;
    }
    if(choice==='Custom'){
      const id=key+i;
      // Use the scenario's n,k mapping and validation, including its time convention.
      materials[id]=mapInputs(s,{...params,index:l[key+'N']??1,loss:l[key+'K']??0}).materials.bar;
      return id;
    }
    assert(own(links,choice)&&own(materials,links[choice]),'Invalid material in layer '+(i+1));
    return links[choice];
  }
  function layer(l,i){
    const ridge=region(l,i,'solid','bar'),thickness=l.ratio*period;
    if(periodY && l.shape==='Uniform')
      return {shape:'Rectangle',fill:1,fillY:1,thickness,ridge,groove:ridge};
    return {...(periodY?{shape:l.shape,fillY:l.fillY}:{}),thickness,fill:l.fill,ridge,groove:region(l,i,'gap','ambient')};
  }
  const resolved=rule==='auto'?recommend({...model,optics:params}).rule:rule;
  return {scenario:{...s,factorization:resolved},task:{
    ...(vector(s)?{inputMode:params.inputMode,outputMode:params.outputMode}:{}),
    azimuthDeg:study.azimuthDeg??0,polarization:study.polarization??'s',
    ...(periodY!==undefined?{periodY,orderY:study.orderY}:{}),
    period,frequenciesHz,angleDeg:study.angleDeg,order:study.order,materials,incident:'ambient',exit:materials.exit?'exit':'ambient',
    layers:model.layers.map(layer)
  }};
}
export function solveModel(model,catalog){
  return solveSettings(settings(model,catalog));
}
export function solveSettings({scenario,task}){
  return {...solveWave(scenario,task),orderSign:scenario.orderSign,rule:scenario.factorization,period:task.period,periodY:task.periodY};
}
