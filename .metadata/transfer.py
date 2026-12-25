"""Workspace transfers. Folder copies are independent. Move and Rename delegate to relocate."""
from pathlib import Path
import json,os,sys,posixpath as pp,shutil,tempfile
sys.path.insert(0,str(Path(__file__).resolve().parent))
ROOT=Path(__file__).resolve().parents[1]
def check(condition,reason):
 if not condition:raise ValueError(reason)
def transfer(old,new,copy):
 for path in (old,new):
  check(all(p and not p.startswith('.') and not set(p)&set('\\:*?"<>|') for p in path.split('/')),'Invalid task path')
  for parent in [Path(path),*Path(path).parents]:
   check(not (ROOT/parent).is_symlink(),'Linked directories cannot be transferred')
 src,dst=ROOT/old,ROOT/new
 check(src.is_dir() and not dst.exists() and dst.parent.is_dir() and not dst.is_relative_to(src),'Choose a new name in an existing folder outside the source')
 check(not any(Path(str(x)+ext).exists() for x in (src,dst) for ext in ('.module','.method','.task')),'Review adjacent documents before transferring this resource folder')
 files=[]
 for folder,dirs,names in os.walk(src,onerror=lambda e:(_ for _ in ()).throw(e)):
  for name in dirs+names:
   f=Path(folder)/name
   if f==src/".fullmeta-run.lock":continue
   check(not f.is_symlink() and (not name.startswith('.') or (name=='.metadata.task' and f.is_file())) and (f.is_file() or f.is_dir()),'Active operation, hidden file or link in '+str(f.relative_to(ROOT)))
   if f.is_file():files.append(f)
 def inside(v):return v==old or v.startswith(old+'/')
 def remap(v):return new+v[len(old):] if inside(v) else v
 def schema(doc,location,moved):
  key=doc.get('x-fullmeta-schema',Path(location).suffix[1:])
  if isinstance(key,dict):key=key.get('name')
  if isinstance(key,list):return [schema({'x-fullmeta-schema':item},location,moved) for item in key]
  check(isinstance(key,str) and key and '/' not in key and '\\' not in key and not key.startswith('.'),'Invalid interpreter')
  for parent in Path(location).parents:
   for ext in ('.method','.module'):
    candidate=(parent/(key+ext)).as_posix()
    if moved and (candidate==new or candidate.startswith(new+'/')):candidate=old+candidate[len(new):]
    if (ROOT/candidate).is_file():return candidate
  return None
 def change(v,folder,after):
  if isinstance(v,dict):return {k:change(x,folder,after) if k not in ('snapshot','x-fullmeta-schema','x-fullmeta-extends','$id') else x for k,x in v.items()}
  if isinstance(v,list):return [change(x,folder,after) for x in v]
  if not isinstance(v,str):return v
  if ',' in v and v.startswith(('./','../',old+'/')):return ','.join(change(x,folder,after) for x in v.split(','))
  if inside(v):return remap(v)
  if v.startswith(('./','../')):
   target=pp.normpath(pp.join(folder,v))
   if inside(target):return v
   if folder!=after and (ROOT/target).exists():
    rel=pp.relpath(target,after)
    return rel if rel.startswith('../') else './'+rel
  return v
 changes={}
 for f in files:
  if f.suffix not in ('.module','.method','.task') and f.name!='run.json':continue
  path=f.relative_to(ROOT).as_posix()
  d=json.loads(f.read_bytes())
  if f.suffix in ('.module','.method','.task'):
   check('$schema' not in d,'Transfer installed interpreters separately')
   before=schema(d,path,False)
   check(before and (not isinstance(before,list) or all(before)) and before==schema(d,remap(path),True),'Interpreter would change for '+path)
  if f.name=='run.json':
   obj=d.copy();m=d.get('model')
   if isinstance(m,dict) and isinstance(m.get('file'),str):obj['model']={**m,'file':remap(m['file'])}
  else:obj=change(d,pp.dirname(path),pp.dirname(remap(path)))
  if obj!=d:changes[f.relative_to(src)]=json.dumps(obj,indent=2,ensure_ascii=False,allow_nan=False)+'\n'
 if copy:
  with tempfile.TemporaryDirectory(dir=dst.parent,prefix='.copy-') as tmp:
   staged=Path(tmp)/'new'
   shutil.copytree(src,staged,symlinks=True,ignore=shutil.ignore_patterns(".fullmeta-run.lock"))
   for rel,content in changes.items():(staged/rel).write_bytes(content.encode())
   check(not dst.exists(),'Destination appeared')
   staged.rename(dst)
 return dict(folder=new,updated=len(changes))
if __name__=='__main__':
 try:
  action,source,target=sys.argv[1:4]
  if action=='copy':
   result=transfer(source,target,True)
  else:
   check(action in ('rename','move'),'Unknown transfer action')
   sys.path.insert(0,str(Path(__file__).resolve().parent))
   from relocate import relocate
   result=relocate(source,target,sys.argv[4] if len(sys.argv)>4 else 'directory')
  print(json.dumps(result))
 except Exception as error:
  print(str(error),file=sys.stderr);sys.exit(1)
