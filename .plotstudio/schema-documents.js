const workspace=new URL('../../',import.meta.url);
const expected=new URL('./plotstudio.schema.json',import.meta.url);
let active;
export async function loadModelSchema(schemaUrl,applicationId){
 const url=new URL(schemaUrl,workspace);
 if(applicationId!=='plotstudio'||url.href!==expected.href)throw Error('Select the registered PlotStudio schema.');
 const response=await fetch(url,{cache:'no-store'});
 if(!response.ok)throw Error('Could not load the PlotStudio schema.');
 const schema=await response.json();
 if(schema.properties?.application?.const!==applicationId)throw Error('Wrong method definition.');
 return active={schema,url};
}
export async function activateModelSchema(model,location){
 return loadModelSchema(new URL(model['x-fullmeta-schema'],location),model.application);
}
export function activeModelSchema(){if(!active)throw Error('Load the schema first.');return active;}
