// Optional glTF extras. Only declarative, axis-aligned transforms are accepted.
// Use original local coordinates on every update, including undo and reset.
export function geometryParameters(model){
 const metadata=model.userData?.plotstudio
 if(metadata?.version!==1||!metadata.parameters)return null
 const parameters=new Map(Object.entries(metadata.parameters))
 for(const [name,p] of parameters){
  if(!/^[A-Za-z_]\w*$/.test(name)||!Number.isFinite(p?.base)||p.base<=0||
     (p.unit!=null&&typeof p.unit!=='string')||(p.maxParameter&&!parameters.has(p.maxParameter)))
   throw Error('Invalid GLB dimension '+name)
 }
 const axes=[]
 model.traverse(node=>{
  const binding=node.userData?.plotstudio
  if(!binding?.scale)return
  for(const [axis,name] of Object.entries(binding.scale)){
   const i=['x','y','z'].indexOf(axis),pivot=binding.pivot?.[i]??0
   if(i<0||!parameters.has(name)||!Number.isFinite(pivot))throw Error('Invalid GLB scale binding')
   axes.push({node,axis,name,pivot,origin:node.position[axis],size:node.scale[axis]})
  }
 })
 function values(variables){
  const result=new Map()
  for(const [name,p] of parameters){
   const variable=variables.find(o=>o.symbol===name&&o.parameter)
   const value=variable?Number(variable.expression):p.base
   if(!Number.isFinite(value)||value<=0)throw Error(name+' must be a positive number in '+(p.unit||'model units')+'.')
   if(variable?.unit&&variable.unit!==p.unit)throw Error(name+' must use '+p.unit+'.')
   result.set(name,value)
  }
  for(const [name,p] of parameters)if(p.maxParameter&&result.get(name)>result.get(p.maxParameter))
   throw Error(name+' cannot exceed '+p.maxParameter+'.')
  return result
 }
 function apply(variables){
  const v=values(variables)
  for(const {node,axis,name,pivot,origin,size} of axes){
   const ratio=v.get(name)/parameters.get(name).base
   node.scale[axis]=size*ratio
   node.position[axis]=pivot+(origin-pivot)*ratio
  }
 }
 return {parameters,values,apply}
}
