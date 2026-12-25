import {nearestApplicationRegistration,scopedModelSchemaUrl} from '@fullmeta/core/components/registration.js';
const workspace=new URL('../../',import.meta.url);
export async function scopedOptimizer(document,path) {
  const location=new URL(path,workspace);
  const registration=await nearestApplicationRegistration(document.application,location,workspace);
  if(!registration?.package)throw Error('This method does not expose an optimizer adapter.');
  scopedModelSchemaUrl(document['x-fullmeta-schema'],location,workspace,registration);
  const module=await import(new URL(registration.package,workspace).href);
  const adapter=module.optimizerAdapter;
  if(!adapter||!['parameters','validate','evaluate'].every(k=>typeof adapter[k]==='function'))
    throw Error('This method does not expose an optimizer adapter.');
  return adapter;
}
