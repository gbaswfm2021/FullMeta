import {editFieldUiBehavior} from './annotation-language.js';
import {reserved,resolveParameters} from '@fullmeta/core/data/definitions.js';
export {resolveParameters,compileDefinitions} from '@fullmeta/core/data/definitions.js';

export function withDefinitions(base,schema,names=[]){
 const props=schema.properties.model.properties;
 const definitionCollections={
  parameters:{addLabel:'parameter',emptyLabel:'parameters',invalidatePreview:true,reservedSymbols:'parameter',showResolvedValue:true,symbolRole:'parameter',tableLabel:'Global parameters'},
  variables:{addLabel:'variable',emptyLabel:'variables',invalidatePreview:true,reservedSymbols:'expression',symbolRole:'globalVariable',tableLabel:'Global variables'}
 };
 return {
  modelEditorSchema:{...base.modelEditorSchema,
   resolveModelEditorSchema(...args){
    const node=base.modelEditorSchema.resolveModelEditorSchema(...args);
    if(node?.properties?.parameters && node.properties.variables){
     const properties={...node.properties};
     for(const key of ['parameters','variables']){
      const field=structuredClone(properties[key]);
      editFieldUiBehavior(field,body=>{body.presentation||={};body.presentation.hidden=true;});
      properties[key]=field;
     }
     return {...node,properties};
    }
    return node;
   },
   modelUnitChoices:props.parameters.items.properties.unit.enum},
  modelEditorUi:{...base.modelEditorUi,definitionCollections,roles:{...base.modelEditorUi.roles,parameter:['model','parameters'],globalVariable:['model','variables']}},
  editorDomain:{...base.editorDomain,resolveModelParameters:rows=>resolveParameters(rows,names),
   reservedExpressionSymbolsForModel:()=>reserved(names),reservedParameterSymbolsForModel:()=>reserved(names)},
  prepareModelForEditor(source){
   const result=base.prepareModelForEditor(source);
   result.model={...result.model,model:{parameters:[],variables:[],...result.model.model}};
   return result;
  },
  treeActionPlans(ctx){
   const plans=base.treeActionPlans(ctx);
   return {...plans,defaultArrayItem(path){
    const key=path[1];
    if(path.length!==2||path[0]!=='model'||!Object.hasOwn(definitionCollections,key))return plans.defaultArrayItem(path);
    const m=ctx.model.model,used=new Set([...(m.parameters||[]),...(m.variables||[])].map(r=>r.symbol));
    const prefix=key==='parameters'?'p':'v';
    let n=1;while(used.has(prefix+n)||names.includes(prefix+n))n++;
    const symbol=prefix+n;
    return {id:prefix+crypto.randomUUID().replaceAll('-',''),symbol,name:symbol,unit:'1',expression:key==='parameters'?'1':'0',description:''};
   }};
  }
 };
}
