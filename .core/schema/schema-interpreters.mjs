/** Owned standalone schemas must themselves open through a confined interpreting-schema chain. */
import {access,lstat,readFile,readdir,realpath} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const defaultRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const ignored=new Set(['.git','.build','.build-environment','.runtime','.runtime-build','.scratch','node_modules','vendor','target','dist','backup','backups','archive','archives','archived','test','tests','__tests__','fixtures','test-fixtures','testfixtures']);
const exists=async file=>{try{await access(file);return true;}catch{return false;}};
const relative=(root,file)=>path.relative(root,file).replaceAll('\\','/');
function inside(root,file){const value=path.relative(root,file);if(value==='..'||value.startsWith('..'+path.sep)||path.isAbsolute(value))throw new Error('Schema interpreting references must stay inside the FullMeta workspace.');return file;}
function owned(root,file){const name=relative(root,file),parts=name.split('/');return name.endsWith('.schema.json')&&!parts.slice(0,-1).some(part=>ignored.has(part.toLowerCase()));}

export async function discoverOwnedSchemas(root=defaultRoot){
  root=path.resolve(root);const result=[];
  async function walk(directory){if(!await exists(directory))return;for(const entry of await readdir(directory,{withFileTypes:true})){if(entry.isSymbolicLink()||ignored.has(entry.name.toLowerCase()))continue;const file=path.join(directory,entry.name);if(entry.isDirectory())await walk(file);else if(entry.isFile()&&owned(root,file))result.push(file);}}
  await walk(root);
  return [...new Set(result)].sort();
}

/** Pending generated schemas are checked before publication, using the same boundary as disk sources. */
export async function checkSchemaInterpreters({root=defaultRoot,pending=new Map()}={}){
  root=path.resolve(root);const canonicalRoot=await realpath(root),sources=await discoverOwnedSchemas(root);
  pending=new Map([...pending].map(([file,content])=>[path.resolve(root,file),content]));
  for(const file of pending.keys())if(owned(root,file)&&!sources.includes(file))sources.push(file);
  const cache=new Map(),completed=new Set(),records=new Map();
  async function confined(file){
    inside(root,file);const parts=path.relative(root,file).split(path.sep);let current=root;
    for(const part of parts){current=path.join(current,part);try{if((await lstat(current)).isSymbolicLink())throw new Error('Schema interpreting references cannot use symbolic links.');}catch(error){if(error.code!=='ENOENT')throw error;}}
    if(await exists(file))inside(canonicalRoot,await realpath(file));
  }
  async function document(file){
    if(cache.has(file))return cache.get(file);await confined(file);
    let bytes;try{bytes=pending.has(file)?pending.get(file):await readFile(file);}catch(error){throw new Error(`${relative(root,file)}: interpreting schema does not exist (${error.code||error.message}).`);}
    let value;try{value=JSON.parse(Buffer.from(bytes).toString('utf8'));}catch(error){throw new Error(`${relative(root,file)}: invalid standalone schema JSON: ${error.message}`);}
    if(!value||typeof value!=='object'||Array.isArray(value))throw new Error(`${relative(root,file)}: an owned standalone schema must be an object with $schema, $id and x-fullmeta-schema.`);
    for(const key of ['$schema','$id','x-fullmeta-schema'])if(typeof value[key]!=='string'||!value[key].trim())throw new Error(`${relative(root,file)}: standalone schema requires a nonempty ${key} declaration.`);
    cache.set(file,value);return value;
  }
  async function visit(file,trail=[]){
    if(completed.has(file))return;
    if(trail.includes(file))throw new Error(`Interpreting-schema cycle: ${[...trail,file].map(value=>relative(root,value)).join(' -> ')}. Only a direct self-reference is allowed.`);
    const value=await document(file),key=value['x-fullmeta-schema'];
    // Standalone contracts live in the generated component URL tree.
    const reference=/^[A-Za-z0-9_-]+$/.test(key)
      ? relative(path.dirname(file),path.join(root,'components',key,key+'.schema.json'))
      : key;
    if(reference!==reference.trim()||reference.startsWith('/')||/[\\:?#\u0000-\u001f]/.test(reference)||!reference.toLowerCase().endsWith('.json'))throw new Error(`${relative(root,file)}: x-fullmeta-schema must be a relative local JSON reference without query or fragment.`);
    let target;try{target=fileURLToPath(new URL(reference,pathToFileURL(file)));inside(root,target);}catch(error){throw new Error(`${relative(root,file)}: invalid x-fullmeta-schema: ${error.message}`);}
    records.set(file,{path:relative(root,file),reference,interpreter:relative(root,target)});
    if(target!==file)await visit(target,[...trail,file]);completed.add(file);
  }
  for(const file of sources.sort())await visit(file);
  return {status:'passed',documents:sources.length,interpreters:records.size,bindings:[...records.values()].sort((left,right)=>left.path.localeCompare(right.path))};
}

if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){const result=await checkSchemaInterpreters();console.log(`Schema interpreters passed: ${result.documents} owned standalone schemas, ${result.interpreters} checked bindings.`);}
