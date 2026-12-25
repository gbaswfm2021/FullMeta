import {register} from 'node:module';
import {readFileSync} from 'node:fs';
const root=new URL('../../',import.meta.url);
const data={root:root.href};
const adapters={};
for(const doc of Object.keys(JSON.parse(readFileSync(new URL('.core/runtime-pins.json',root))))){
  const location=new URL(doc,root);
  if(!location.href.startsWith(root.href))throw Error('Invalid package location');
  const entry=JSON.parse(readFileSync(location));
  const pkg=entry['x-fullmeta-exports']?.package;
  const name=doc.split('/').pop().replace(/\.[^.]+$/,'');
  if(pkg&&!pkg.startsWith('./')&&!entry['x-fullmeta-extends'])adapters[doc]='applications/'+name+'/'+name+'.schema.json';
}
data.aliases=Object.entries(adapters).filter(([doc,url])=>url.endsWith('/'+doc.split('/').pop().replace(/\.[^.]+$/,'')+'.schema.json')).map(([doc,url])=>[new URL(doc.replace(/([^/]+)\.(?:module|method)$/,'.$1/'),root).href,new URL('./',new URL(url,root)).href]);
register('data:text/javascript,'+encodeURIComponent(`
let root,aliases;
export function initialize(data){({root,aliases}=data)}
export async function resolve(spec,ctx,next){
 if(spec.startsWith('@fullmeta/')) {
   const key=spec.slice(10);
   if(key.includes('/'))return next(new URL('components/'+key,root).href,ctx);
   return next(new URL('components/'+key+'/index.js',root).href,ctx);
 }
 if(spec.startsWith('file:')||spec.startsWith('.')||spec.startsWith('/')){
   if(spec.startsWith('.')&&ctx.parentURL){
    const alias=aliases.find(([dir])=>ctx.parentURL.startsWith(dir));
    if(alias&&!new URL(spec,ctx.parentURL).href.startsWith(alias[0])){
     const dest=new URL(spec,ctx.parentURL.replace(alias[0],alias[1]));
     if(dest.href.startsWith(root))spec=dest.href;
    }
   }
   const url=new URL(spec,spec.startsWith('/')?root:ctx.parentURL||root);
   const path=(spec.startsWith('/')?spec.slice(1):url.href.slice(root.length)).split('?')[0];

   if(spec.startsWith('/applications/')){
     const dest=new URL(path,root);
     const binding=aliases.find(([,alias])=>dest.href.startsWith(alias));
     if(binding)return next(dest.href.replace(binding[1],binding[0]),ctx);
   }
   if(spec.startsWith('/components/'))return next(new URL(path,root).href,ctx);
 }
 return next(spec,ctx);
}
`),{data});