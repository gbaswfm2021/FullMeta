import { evaluateQuantity, getCoreUnit, resolveParameterTable } from '../js/runtime/core-api.js';

const axes=['x','y','z'];
const fail=message=>{throw new Error(message);};
const scalar=(real,imag,part)=>part==='magnitude'?Math.hypot(real,imag):part==='imaginary'?imag:real;

export function fieldQuantityLabel(quantity={}) {
  const component=quantity.component;
  if(quantity.part==='magnitude')return `|${component}|`;
  return `${quantity.part==='imaginary'?'Im':'Re'}(${component})`;
}

/** The resolver's saved SI samples override the current parameter defaults. */
export function fieldParameterSymbols(model,resolved={}, {evaluationPolicy,parameterPolicy}={}) {
  const saved=resolved.fieldEvaluation?.parameters;
  const selected={...(resolved.selectedFilters||{}),...(resolved.caseParameters||{}),...(saved||{})};
  const parameters=(model?.model?.parameters||[]).map(parameter=>{
    if(!Object.hasOwn(selected,parameter.symbol))return parameter;
    const sample=selected[parameter.symbol];
    if(typeof sample!=='number'||!Number.isFinite(sample))fail(`Saved parameter ${parameter.symbol} is not finite.`);
    return {...parameter,expression:String(sample/getCoreUnit(parameter.unit).scale)};
  });
  return resolveParameterTable(parameters,parameterPolicy?.reservedSymbols||[],parameterPolicy?.allowedFunctions||[],parameterPolicy?.path||'parameters',evaluationPolicy);
}

export function fieldBounds(data) {
  return Array.from({length:data.dimension},(_,axis)=>data.nodes.reduce((range,point)=>({minimum:Math.min(range.minimum,point[axis]),maximum:Math.max(range.maximum,point[axis])}),{minimum:Infinity,maximum:-Infinity}));
}

export function resolveCutPlanes(data,positions={},symbols={},evaluationPolicy) {
  if(data.dimension!==3)return {};
  const bounds=fieldBounds(data);
  return Object.fromEntries(axes.map((axis,index)=>{
    const {minimum,maximum}=bounds[index],declaration=positions[axis];
    let coordinate=(minimum+maximum)/2;
    if(declaration?.mode==='explicitValues'){
      const unit=getCoreUnit(declaration.coordinate?.unit);
      if(unit.dimension.some((value,index)=>value!==(index===0?1:0)))fail(`${axis.toUpperCase()} cut plane: coordinate must have length units.`);
      coordinate=evaluateQuantity(declaration.coordinate,symbols,`${axis.toUpperCase()} cut plane coordinate`,evaluationPolicy?.allowedFunctions||[],evaluationPolicy);
    }else if(declaration!==undefined&&declaration.mode!=='midPlane')fail(`${axis.toUpperCase()} cut plane: unknown position mode.`);
    const tolerance=Math.max(1e-10,(maximum-minimum)*1e-9);
    if(!Number.isFinite(coordinate)||coordinate<minimum-tolerance||coordinate>maximum+tolerance)fail(`${axis.toUpperCase()} cut plane: coordinate ${coordinate} m is outside [${minimum}, ${maximum}] m.`);
    return [axis,{axis,index,coordinate:Math.min(maximum,Math.max(minimum,coordinate)),minimum,maximum,mode:declaration?.mode||'midPlane'}];
  }));
}

/** Percentiles count rendered triangle corners, including repeated vertices. */
export function fieldColorRange(surfaces,part) {
  const values=surfaces.flatMap(surface=>surface.faces.flatMap(face=>face.map(index=>surface.vertices[index].value))).filter(Number.isFinite).sort((a,b)=>a-b);
  if(!values.length)fail('The field has no finite drawable values.');
  const percentile=p=>values[Math.floor(p*(values.length-1))];
  let minimum=part==='magnitude'?0:percentile(.02),maximum=percentile(part==='magnitude'?.985:.98);
  if(!Number.isFinite(minimum)||!Number.isFinite(maximum)||maximum<minimum){minimum=values[0];maximum=values.at(-1);}
  if(part!=='magnitude'){
    const scale=Math.max(Math.abs(minimum),Math.abs(maximum));
    const spread=maximum-minimum;
    // Linear solves, time stepping, and field recovery can accumulate roundoff
    // across a uniform field. Give that noise a readable display range.
    const roundoffTolerance=1024*Number.EPSILON*scale;
    if(scale===0)return [-1,1];
    if(spread===0){
      // Give an exactly constant nonzero field a readable one-unit range in
      // its declared display unit (for example 293.15–294.15 K). Keep the
      // symmetric range for zero, whose sign has no meaningful direction.
      maximum=minimum+1;
    }else if(spread<=roundoffTolerance){
      const center=minimum+spread/2,padding=scale*.01;
      minimum=center-padding;maximum=center+padding;
    }
  }
  if(maximum===minimum)maximum=minimum+1;
  return [minimum,maximum];
}

function cutCell(points,values,plane) {
  const span=Math.max(...axes.map((_,axis)=>Math.max(...points.map(p=>p[axis]))-Math.min(...points.map(p=>p[axis]))));
  const epsilon=Math.max(span*1e-12,Number.EPSILON*Math.max(...points.flat().map(Math.abs))*16,Number.MIN_VALUE);
  const vertices=[];
  const add=(position,value)=>{if(!vertices.some(vertex=>Math.hypot(...position.map((v,i)=>v-vertex.position[i]))<=epsilon))vertices.push({position,value});};
  const distances=points.map(point=>point[plane.index]-plane.coordinate);
  for(let a=0;a<4;a++){
    if(Math.abs(distances[a])<=epsilon)add([...points[a]],values[a]);
    for(let b=a+1;b<4;b++)if(distances[a]<-epsilon&&distances[b]>epsilon||distances[a]>epsilon&&distances[b]<-epsilon){
      const fraction=distances[a]/(distances[a]-distances[b]);
      add(points[a].map((value,index)=>value+(points[b][index]-value)*fraction),values[a]+(values[b]-values[a])*fraction);
    }
  }
  if(vertices.length<3)return null;
  const remaining=[0,1,2].filter(index=>index!==plane.index),center=remaining.map(index=>vertices.reduce((sum,v)=>sum+v.position[index],0)/vertices.length);
  vertices.sort((a,b)=>Math.atan2(a.position[remaining[1]]-center[1],a.position[remaining[0]]-center[0])-Math.atan2(b.position[remaining[1]]-center[1],b.position[remaining[0]]-center[0]));
  const faces=[];
  for(let index=1;index<vertices.length-1;index++){
    const a=vertices[0].position,b=vertices[index].position,c=vertices[index+1].position,u=remaining[0],v=remaining[1];
    if(Math.abs((b[u]-a[u])*(c[v]-a[v])-(b[v]-a[v])*(c[u]-a[u]))>epsilon*epsilon)faces.push([0,index,index+1]);
  }
  return faces.length?{vertices,faces}:null;
}

/** Deform the checked field's exterior using real nodal displacements in SI.
 * This is a presentation transform: samples and solver geometry are unchanged.
 */
export function prepareDeformedFieldSurfaces(data,action,scale,cutPlanes=resolveCutPlanes(data,action.cutPlanePositions)) {
  if(!Number.isFinite(scale)||scale<=0)fail('Deformation scale must be a positive finite number.');
  const displacement=axes.slice(0,data.dimension).map(axis=>{
    const component=data.fields[`u${axis}`];
    if(!component||!Array.isArray(component.real)||component.real.length!==data.nodes.length)
      fail(`Deformed display requires nodal u${axis} samples.`);
    const unit=getCoreUnit(component.unit);
    if(unit.dimension.some((value,index)=>Math.abs(value-(index===0?1:0))>1e-10))
      fail(`Deformed display requires u${axis} in length units.`);
    return component.real.map(value=>{
      if(!Number.isFinite(value))fail(`Deformed display requires finite u${axis} samples.`);
      return value*unit.scale;
    });
  });
  const displayNodes=data.nodes.map((point,index)=>point.map((value,axis)=>value+scale*displacement[axis][index]));
  if(displayNodes.some(point=>point.some(value=>!Number.isFinite(value))))fail('Deformation scale produces nonfinite coordinates.');
  const component=action?.quantity?.component,part=action?.quantity?.part;
  if(!['real','imaginary','magnitude'].includes(part))fail('Unsupported field part.');
  const field=data.cellFields[component]||data.fields[component],local=Boolean(data.cellFields[component]);
  if(!field)fail(`Field component ${component} has no checked samples.`);
  const unit=data.quantities.find(value=>value.symbol===component)?.unit||field.unit;
  if(!unit)fail(`Field component ${component} is unavailable.`);
  const boundary=[];
  if(data.dimension===2){
    data.cells.forEach((nodes,cellIndex)=>boundary.push({nodes,cellIndex}));
  }else{
    const faces=new Map();
    data.cells.forEach((cell,cellIndex)=>{
      const [a,b,c,d]=cell;
      for(const nodes of [[a,b,c],[a,b,d],[a,c,d],[b,c,d]]){
        const key=[...nodes].sort((x,y)=>x-y).join(',');
        const prior=faces.get(key);
        if(prior)prior.count++;else faces.set(key,{nodes,cellIndex,count:1});
      }
    });
    for(const face of faces.values()){
      if(face.count>2)fail('Deformed display requires a manifold mesh.');
      if(face.count===1)boundary.push(face);
    }
  }
  const surfaces=boundary.map(({nodes,cellIndex})=>{
    const cell=data.cells[cellIndex];
    const values=nodes.map(node=>{
      const index=local?cell.indexOf(node):node;
      const real=local?field.real[cellIndex][index]:field.real[index];
      const imag=local?field.imag[cellIndex][index]:field.imag[index];
      const value=scalar(real,imag,part);
      if(!Number.isFinite(value))fail(`Field cell ${cellIndex} has nonfinite samples.`);
      return value;
    });
    return {vertices:nodes.map((node,index)=>({position:displayNodes[node],value:values[index]})),faces:[[0,1,2]],cellIndex};
  });
  return {surfaces,byAxis:{x:[],y:[],z:[]},range:fieldColorRange(surfaces,part),unit,
          quantity:structuredClone(action.quantity),cutPlanes,bounds:fieldBounds({...data,nodes:displayNodes}),
          displayNodes,deformationScale:scale};
}

/** Convert checked nodal or cell-local samples to the shared scalar-surface ABI. */
export function prepareFieldSurfaces(data,action,{symbols={},evaluationPolicy,cutPlanes=resolveCutPlanes(data,action.cutPlanePositions,symbols,evaluationPolicy)}={}) {
  const deformationScale=action?.deformationScale??0;
  if(typeof deformationScale!=='number'||!Number.isFinite(deformationScale)||deformationScale<0)fail('Deformation scale must be a nonnegative finite number.');
  if(deformationScale>0)return prepareDeformedFieldSurfaces(data,action,deformationScale,cutPlanes);
  const component=action?.quantity?.component,part=action?.quantity?.part;
  if(!['real','imaginary','magnitude'].includes(part))fail('Unsupported field part.');
  const field=data.cellFields[component]||data.fields[component],local=Boolean(data.cellFields[component]);
  if(!field)fail(`Field component ${component} has no checked samples.`);
  const unit=data.quantities.find(value=>value.symbol===component)?.unit||field.unit;
  if(!unit)fail(`Field component ${component} is unavailable.`);
  const surfaces=[],byAxis={x:[],y:[],z:[]};
  data.cells.forEach((cell,cellIndex)=>{
    const points=cell.map(index=>data.nodes[index]);
    const values=cell.map((node,index)=>scalar(local?field.real[cellIndex][index]:field.real[node],local?field.imag[cellIndex][index]:field.imag[node],part));
    if(values.some(value=>!Number.isFinite(value)))fail(`Field cell ${cellIndex} has nonfinite samples.`);
    if(data.dimension===2){
      const [a,b,c]=points;
      if((b[0]-a[0])*(c[1]-a[1])!==(b[1]-a[1])*(c[0]-a[0]))surfaces.push({vertices:points.map((position,index)=>({position,value:values[index]})),faces:[[0,1,2]],cellIndex});
    }
    else for(const axis of axes){const surface=cutCell(points,values,cutPlanes[axis]);if(surface){const value={...surface,cellIndex,axis};surfaces.push(value);byAxis[axis].push(value);}}
  });
  return {surfaces,byAxis,range:fieldColorRange(surfaces,part),unit,quantity:structuredClone(action.quantity),cutPlanes,bounds:fieldBounds(data),displayNodes:null,deformationScale:0};
}
