"""Rebuildable local FullMeta graph. Never execute indexed code or modify documents on refresh."""
from contextlib import nullcontext
import argparse, ast, hashlib, json, os, pathlib, re, sqlite3, sys, time
from pathlib import Path
from posixpath import normpath, dirname, join, basename

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'.metadata'))
import dependencies as deps
import call_index
import skill_discovery
HOME=ROOT/'.fullmeta'
DB=HOME/'metadata.db'
SCHEMA="""
CREATE TABLE IF NOT EXISTS files(path TEXT PRIMARY KEY, kind TEXT, bytes INTEGER, modified INTEGER,
    digest TEXT, info TEXT, error TEXT);
CREATE TABLE IF NOT EXISTS links(src TEXT, relation TEXT, declared TEXT, target TEXT, status TEXT,
    PRIMARY KEY(src,relation,declared));
CREATE INDEX IF NOT EXISTS targets ON links(target);
CREATE TABLE IF NOT EXISTS symbols(file TEXT, line INTEGER, kind TEXT, name TEXT);
CREATE INDEX IF NOT EXISTS symbolnames ON symbols(name);
CREATE INDEX IF NOT EXISTS owners ON symbols(file);
"""
SCHEMA+=call_index.SCHEMA
CODE={'.cjs','.py','.rs','.c','.cpp','.h','.hpp','.cs','.js','.jsx','.mjs','.ts','.tsx'}
IGNORE={'node_modules','target','__pycache__','vendor','dist','obj','bin-debug'}
NAME=re.compile(r'[\w-]{1,194}')
SYMBOL=re.compile(r'(?m)^\s*(?:(?:pub|export|async|unsafe|static|public|private|abstract|partial|default)\s+)*(fn|function|class|struct|enum|trait|interface|type|mod|def|namespace|const)\s+([a-zA-Z_]\w*)')
IMPORT=re.compile(r'''(?:from|import)\s*['"]((?:\.|@fullmeta/|/(?:components|applications)/)[^"']+)['"]''')
def metadata_folder(name):
 return not name.lower().startswith('.env') and name.lower() not in {
  '.git','.scratch','.archives','.server-control','.runtime','.runtime-build','.build','.fullmeta',
  '.fullmeta-run.lock','.ssh','.aws','.gnupg'}

def resource_path(path):
 if path.startswith('applications/'):return '.'+path[13:]
 if path.startswith('components/'):return '.'+path[11:]
 return path.replace('/.applications/','/.',1)

def resource_dir(b,name):
 if not name.startswith('.') or not metadata_folder(name):return False
 if not b.is_relative_to(ROOT) or name.startswith('..'):return False
 return any(not f.is_symlink() and f.is_file() for f in (b/(name[1:]+ext) for ext in deps.DOCUMENTS))

def module_origins(root=ROOT):
 # Public module URLs are deployment details. Schema lookup uses resolve().
 pins=root/'.core/runtime-pins.json'
 result={}
 if not pins.is_file():return result
 for key in json.loads(pins.read_bytes()):
  path=root/key
  if not path.is_relative_to(root) or path.resolve()!=path or not path.is_file():continue
  try: doc=json.loads(path.read_bytes())
  except (ValueError,OSError):continue
  if not isinstance(doc,dict):continue
  url=None
  package=(doc.get('x-fullmeta-exports') or {}).get('package','')
  if doc.get('x-fullmeta-extends') or package.startswith('./'):
   url=join(dirname(key),'.applications',path.stem,path.stem+'.schema.json')
  elif package or (doc.get('x-fullmeta-runtime') and doc.get('application')):
   url=join('applications',path.stem if package else doc['application'],path.stem+'.schema.json')
  if url:result[key]=url
 return result

def package_paths(origins):
 # Route public module paths to the sibling of the registered document.
 result={}
 for path,alias in origins.items():
  folder=dirname(resource_path(alias))
  if (alias.startswith('applications/') or '/.applications/' in alias) and basename(alias)==basename(folder)[1:]+'.schema.json':
   result[folder]=join(dirname(path),'.'+basename(path).rsplit('.',1)[0])
 return result

def physical(path,packages):
 actual=resource_path(path)
 for prefix,target in packages.items():
  if actual==prefix or actual.startswith(prefix+'/'):return target+actual[len(prefix):]
 return actual

def walk(skill_scopes=None):
 resources=set()
 for base,dirs,files in os.walk(ROOT,onerror=lambda e:(_ for _ in ()).throw(e)):
  b=Path(base)
  if skill_scopes is not None and any(d in dirs for d in skill_discovery.LOCATIONS):
   skill_scopes.add(b)
  resources.update(b/d for d in dirs if resource_dir(b,d))
  metadata_only=any(a.name.startswith('.') and a not in resources and a.name!='.applications' for a in [b,*b.parents] if a.is_relative_to(ROOT))
  dirs[:]=[d for d in dirs if d not in IGNORE and (b/d in resources or not d.startswith('.') or d=='.applications' or
          metadata_folder(d)) and not (b/d).is_symlink()]
  for name in sorted(dirs+files):
   if metadata_only and name!=".metadata.task":continue
   f=b/name
   if f.is_symlink() or f not in resources and name.startswith('.') and name not in ('.applications','.metadata.task'):continue
   try:st=f.stat()
   except FileNotFoundError:continue
   if not(f.is_file() or f.is_dir()):continue
   yield f.relative_to(ROOT).as_posix(),('folder' if name in dirs else f.suffix.lower()),st.st_size,st.st_mtime_ns

def values(obj,parents=()):
 if isinstance(obj,list):
  for item in obj:yield from values(item,parents)
 elif isinstance(obj,dict):
  for k,v in obj.items():
   if k in ('snapshot','scene','raw','values','vertices','matrix','triangles'):continue
   if isinstance(v,str):yield parents,obj,k,v
   elif isinstance(v,(list,dict)):yield from values(v,parents+(k,))

def reference_role(parents,key):
 if key=='executable':return 'program'
 if key=='handler':return None  # dispatcher identifier
 if key in ('default','initialFile') or 'template' in parents:return 'default'
 if 'expectedOutputs' in parents or ('output' in parents and key.lower().endswith('filename')):return 'output'
 if parents[-1:] in [('storage',),('storageOperation',)] and key in ('modelFile','manifest'):return 'storage'
 return 'file'

def host_program(owner,ref,docs,paths):
 # Same release layout as native_executable::for_host. No permission to execute.
 def resource(doc):
  return join(dirname(doc),'.'+basename(doc).rsplit('.',1)[0])
 if not ref or ref.startswith('/') or '\\' in ref:return None
 if resource(owner) not in paths:
  providers=[]
  uses=docs[owner].get('x-fullmeta-uses',[])
  if not isinstance(uses,list):return None
  for use in uses:
   try:name=deps.ref(use)[0]
   except ValueError:return None
   provider=deps.lookup(dirname(owner),name,docs.__contains__)
   if provider and ['program',ref] in docs[provider].get('refs',[]):providers.append(provider)
  if len(providers)!=1:return None
  owner=providers[0]
 folder=resource(owner)
 name=ref.removeprefix('./')
 if sys.platform.startswith('linux') and name.endswith('.exe'):
  name=name[:-4].replace('.runtime/x86_64-pc-windows-gnu/release/','.runtime/linux/release/',1)
 candidates=[join(folder,name)]
 if sys.platform.startswith('linux'):
  candidates.append(join(folder,'.runtime/linux/release',basename(name)))
 for path in candidates:
  f=ROOT/normpath(path)
  if f.is_relative_to(ROOT) and f.resolve()==f and f.is_file() and os.access(f,os.X_OK):return f.relative_to(ROOT).as_posix()

def declarations(data):
 # Keep structural summaries, never the payloads of the extension fields.
 def tokens(v):
  if isinstance(v,str):
   if v and len(v)<2048 and not any(c.isspace() for c in v):yield v
  elif isinstance(v,list):
   for item in v:yield from tokens(item)
  elif isinstance(v,dict):
   for item in v.values():yield from tokens(item)
 result={}
 for key,v in data.items():
  if not key.startswith('x-fullmeta-'):continue
  items=v if isinstance(v,list) else [v]
  entries=[]
  for item in items:
   if isinstance(item,dict) and isinstance(item.get('module'),str):
    entries.append([item.get('id') if isinstance(item.get('id'),str) else '',item['module']])
  spec=result[key]={'entries':entries,'tokens':sorted(set(tokens(v)))}
  # Only fields with a defined reference contract can resolve an ID.
  if key in ('x-fullmeta-ui-editor','x-fullmeta-tools'):
   spec['bindings']=[['x-fullmeta-widgets',item['widget']] for item in items
                     if isinstance(item,dict) and isinstance(item.get('widget'),str)]
 return result

SOURCE=CODE|{'.html','.css'}
def source_size(raw):
 lines=raw.splitlines()
 return {'lines':len(lines),'nonblank':sum(bool(line.strip()) for line in lines),
         'generated':raw.startswith(b'// Generated from ')}

def scan(path,kind,size):
 info={};digest=None;err=None;symbols=[];refs=set()
 try:
  limit=80<<20 if kind in deps.DOCUMENTS else 4<<20
  if size<=limit and kind in CODE|{*deps.DOCUMENTS,'.json','.html','.css'}:
   raw=(ROOT/path).read_bytes()
   digest=hashlib.sha256(raw).hexdigest()
   if kind in SOURCE:info['size']=source_size(raw)
   if kind in ('.html','.css'):
    text=raw.decode('utf-8','replace')
    if kind=='.html':
     from html.parser import HTMLParser
     class Assets(HTMLParser):
      def handle_starttag(self,tag,attrs):
       key='href' if tag=='link' else 'src'
       v=dict(attrs).get(key)
       if v and tag in ('script','link','img','iframe','source'):refs.add(('asset',v))
     Assets().feed(text)
    else:
     refs.update(('asset',v) for v in re.findall(r"""(?:url\(\s*|@import\s+)['"]?([^'"\s)]+)""",text))
   elif kind in CODE:
    text=raw.decode('utf-8','replace')
    if kind=='.py':
     for item in ast.walk(ast.parse(text)):
      if isinstance(item,(ast.FunctionDef,ast.AsyncFunctionDef,ast.ClassDef)):
       symbols.append((path,item.lineno,type(item).__name__,item.name))
    else:
     for i,s in enumerate(text.splitlines(),1):
      match=SYMBOL.match(s)
      if match:symbols.append((path,i,*match.groups()))
    if kind in ('.js','.mjs','.jsx','.ts','.tsx','.cjs'):
     refs.update(('import',v) for v in IMPORT.findall(text))
    if kind=='.rs':
     refs.update(('include',v) for v in re.findall(r'(?m)^\s*#\[\s*path\s*=\s*"([^"]+)"',text) if v)
     refs.update(('include',v) for v in re.findall(r'\binclude!\(\s*"([^"]+)"',text))
     refs.update(('root-path',v) for v in re.findall(r'\broot\.join\(\s*"([^"]+)"',text))
     refs.update(('import',v) for v in re.findall(r'include_(?:str|bytes)!\(\s*"([^"]+)"',text))
   else:
    data=json.loads(raw)
    if isinstance(data,dict):
     if kind=='.json':
      for key,v in data.items():
       if isinstance(v,str) and v.startswith(('./','../')):refs.add(('asset',v))
       if isinstance(v,dict):v=v.get('hash')
       if isinstance(v,str) and re.fullmatch('[0-9a-fA-F]{64}',v):refs.add(('pin',key))
     for k in ('x-fullmeta-uses','x-fullmeta-exports','x-fullmeta-schema','x-fullmeta-extends','x-fullmeta-version','$id','title','description','modelFormat','application','tags'):
      if k in data:info[k]=data[k]
     if kind in deps.DOCUMENTS:info['declarations']=declarations(data)
     if kind in deps.DOCUMENTS:
      info['isSchema']=kind in deps.COMPONENTS
      if info['isSchema']:
       info.setdefault('x-fullmeta-schema',kind[1:])
       info.setdefault('x-fullmeta-version',1)
     md=data.get('metadata')
     if isinstance(md,dict) and md.get('name'):info['title']=md['name']
     if basename(path)=='run.json' and isinstance(data.get('model'),dict):
      ref=data['model'].get('file')
      if isinstance(ref,str):refs.add(('result-of',ref))
     if kind in deps.DOCUMENTS:
      # Installed modules are relative to the owning resource folder.
      # A widget's validation contract is relative to its module.
      for section in ('x-fullmeta-widgets','x-fullmeta-tools'):
       entries=data.get(section)
       if not isinstance(entries,list):continue
       for item in entries:
        if not isinstance(item,dict) or not isinstance(item.get('module'),str):continue
        module=item['module']
        refs.add(('resource-file',module))
        for _,_,key,v in values(item):
         if key=='validationContract':refs.add(('resource-file',normpath(join(dirname(module),v))))
         if key=='dataSchema':refs.add(('resource-file',normpath(v)))
      for parents,obj,key,v in values(data):
       if parents and parents[0]=='x-fullmeta-exports':
        refs.add(('resource-file',normpath(v)))
        continue
       if parents and parents[0] in ('x-fullmeta-widgets','x-fullmeta-tools'):continue
       role=reference_role(parents,key)
       if not role:continue
       if key=='artifact' and all(isinstance(obj.get(k),str) for k in ('project','run')):
        info.setdefault('artifacts',[]).append([obj['project'],obj['run'],v])
        continue
       if not (0<len(v)<2048) or ':' in v or '\n' in v:continue
       for token in (v.split(',') if key=='files' else [v]):
        if re.search(r'\.(?:module|method|task|glb|csv|svg|png|npz|tsv|exe|dll|py|js|wasm|json)$',token,re.I) or key=='executable':
         refs.add((role,token))
    elif kind in deps.DOCUMENTS:raise ValueError('Expected a document')
  elif kind in deps.DOCUMENTS:err='Large document, use streaming reader'
 except (UnicodeError,ValueError,SyntaxError,RecursionError,OSError) as exc:err=str(exc)[:230]
 info['refs']=sorted(refs)
 return json.dumps(info,ensure_ascii=False),digest,err,symbols

def interpreters(doc):
 names=doc.get('x-fullmeta-schema')
 for ref in names if isinstance(names,list) else [names]:
  yield deps.reference(ref)

def resolve(path,key,required,docs,allpaths,parent=False):
 owner=dirname(path)
 if not isinstance(key,str) or not NAME.fullmatch(key):return None,'invalid'
 if parent:
  if not owner:return None,'missing'
  owner=dirname(owner)
 while True:
  found=[join(owner,key+suffix) for suffix in deps.COMPONENTS if join(owner,key+suffix) in allpaths]
  if len(found)>1:return None,'ambiguous'
  if found:
   name=found[0]
   schema=docs.get(name,{})
   if not schema.get('$id'):return name,'invalid'
   if not deps.compatible(schema,required):return name,'incompatible'
   return name,'ready'
  if not owner:return None,'missing'
  owner=dirname(owner)

def datasets(c,verify=False):
 # Only explicitly listed, local files can form a provenance boundary.
 for path, in c.execute("select path from files where path like ? and kind='.json'",('%/input-dataset.json',)):
  try:
   manifest=ROOT/path
   if manifest.resolve()!=manifest:raise ValueError()
   doc=json.loads(manifest.read_bytes())
   if not isinstance(doc,dict) or doc.get('format')!='fullmeta-input-dataset/1':raise ValueError()
   entries=doc['files']
   if not isinstance(entries,list) or not entries:raise ValueError()
   rows=[]
   for item in entries:
    ref,digest=item['path'],item['sha256']
    if not re.fullmatch('[a-f0-9]{64}',digest) or any(p in ('','.','..') for p in ref.split('/')) or any(ch in ref for ch in ('\\',':',chr(0))):raise ValueError()
    target=join(dirname(path),ref)
    status='ready' if c.execute("select 1 from files where path=? and kind!='folder'",(target,)).fetchone() else 'missing'
    if verify and status=='ready':
     f=ROOT/target
     if f.resolve()!=f or not f.is_file():status='missing'
     else:
      h=hashlib.sha256()
      with f.open('rb') as src:
       for block in iter(lambda:src.read(1048576),b''):h.update(block)
      if h.hexdigest()!=digest:status='checksum mismatch'
    rows.append((path,'dataset-member',ref,target,status))
   yield from rows
  except (OSError,ValueError,KeyError,TypeError,AttributeError,RuntimeError):
   yield path,'dataset-member','manifest',None,'invalid'

def edges(c):
 inputs=set()
 for path,relation,ref,target,status in datasets(c):
  if target:inputs.add(target)
  yield path,relation,ref,target,status
 origins=module_origins(ROOT)
 packages=package_paths(origins)
 aliases={packages[dirname(resource_path(alias))]:dirname(alias) for alias in origins.values()
          if dirname(resource_path(alias)) in packages}
 for key in (ROOT/'.core/runtime-pins.json',):
  if key.is_file():
   for name in json.loads(key.read_bytes()):
    if '/' not in name and name not in origins:aliases['.'+Path(name).stem]='components/'+Path(name).stem
 def public_origin(path):
  if path in origins:return origins[path]
  for folder in Path(path).parents:
   prefix=folder.as_posix()
   if prefix in aliases:return aliases[prefix]+path[len(prefix):]
  return path
 source_by_alias={v:k for k,v in origins.items()}
 allpaths={r[0] for r in c.execute('select path from files')}
 docs={p:json.loads(s) for p,s in c.execute("select path,info from files where kind IN ('.task','.method','.module') and error is null")}
 runs={}
 for target in allpaths:
  if basename(target)=='run.json':
   folder=dirname(target)
   runs.setdefault((dirname(dirname(folder)),basename(folder)),[]).append(folder)
 for path in allpaths:
  if dirname(path):yield path,'inside',dirname(path),dirname(path),'ready'
 for path,s in c.execute("select path,info from files where kind!='folder' and info!='{}'"):
  data=json.loads(s)
  if path in docs:
   skill=skill_discovery.skill_path(Path(path)).as_posix()
   if skill in allpaths and (ROOT/skill).is_file():
    yield path,'skill','SKILL.md',skill,'ready'
   if 'x-fullmeta-extends' in data:
    key,pin=deps.reference(data['x-fullmeta-extends'])
    target,status=resolve(path,key,pin,docs,allpaths,True)
    yield path,'extends',str(key),target,status
   for name,pin in interpreters(data):
    schema,status=resolve(path,name,pin,docs,allpaths)
    yield path,'interpreted-by',str(name),schema,status
    try:
     owners=[path]+([schema] if schema in docs else [])
     used=deps.resolve(path,owners,docs)[0]
     for key,dest in used.items():yield path,'uses',key,dest,'ready'
    except ValueError as error:
     yield path,'uses',str(error),None,'invalid'
   # Installed aliases can share a directory. Newly created packages use the sibling convention.
   package=join(dirname(path),'.'+basename(path).rsplit('.',1)[0])
   if path in origins and package not in allpaths:
    package=dirname(physical(origins[path],packages))
   if package in allpaths:
    yield path,'resources',package,package,'ready'
  for project,run,artifact in data.get('artifacts',[]):
   candidates=[join(base,artifact) for base in runs.get((normpath(join(dirname(path),project)),run),[]) if join(base,artifact) in allpaths]
   dest=candidates[0] if len(candidates)==1 else None
   yield path,'artifact',join(project,run,artifact),dest,'ready' if dest else 'missing'
  for relation,ref in data.get('refs',[]):
   if relation in ('asset','include','root-path','pin'):
    v=ref.split('?',1)[0].split('#',1)[0]
    if not v or ':' in v:continue
    base='' if relation in ('root-path','pin') or v.startswith('/') else dirname(path)
    dest=normpath(join(base,v.lstrip('/')))
    if dest.startswith('components/'):dest='.'+dest.removeprefix('components/')
    if dest in allpaths:yield path,relation,ref,dest,'ready'
    continue
   if relation=='resource-file':
    folder=join(dirname(path),'.'+basename(path).rsplit('.',1)[0])
    dest=normpath(join(folder,ref))
    valid=dest.startswith(folder+'/') and dest in allpaths
    yield path,'file',ref,dest,'ready' if valid else 'missing'
    continue
   if relation in ('default','storage','output'):
    yield path,relation,ref,None,'declared'
    continue
   if relation=='result-of' and path in inputs:continue
   # Historical receipts retain the originally recorded data-relative path.
   if relation=='result-of' and ref not in allpaths:
    # Immutable receipts can predate a collection move. Match within this run's ancestors.
    parts=ref.split('/')
    match=next((join(str(a),'/'.join(parts[i:])) for a in Path(path).parents if str(a) and a!=Path('.') for i in range(min(3,len(parts)-1)) if join(str(a),'/'.join(parts[i:])) in docs),None)
    if match:
     yield path,relation,ref,match,'ready'
     continue
   origin=public_origin(path)
   if relation=='import':
    ref=ref.split('?',1)[0].split('#',1)[0]
    if ref.startswith('@fullmeta/'):
     name,sep,tail=ref[10:].partition('/')
     if not sep:continue
     owner=deps.lookup(dirname(path),name,docs.__contains__)
     if owner:
      target=join(dirname(owner),'.'+basename(owner).rsplit('.',1)[0],tail)
      yield path,relation,ref,target,'ready' if target in allpaths else 'missing'
     else:yield path,relation,ref,None,'missing'
     continue
    ref=ref.removeprefix('/')
    # Components loaded from their module bundle keep sibling imports.
    if normpath(join(dirname(path),ref)) in allpaths:origin=path
   local=normpath(join(dirname(origin),ref));direct=normpath(ref)
   dest=direct if ref.startswith(('components/','applications/')) or (direct in allpaths and local not in allpaths) else local
   if dest.startswith(('../','/')):continue
   if dest in source_by_alias:dest=source_by_alias[dest]
   dest=physical(dest,packages).replace('/ui/widgets/catalog.json','/ui/widgets/widgets.json')
   if dest.startswith('components/'):dest='.'+dest.removeprefix('components/')
   if relation=='import' and '/node_modules/' in dest and dest not in allpaths:
    lib=ROOT/dest
    if lib.resolve()==lib and lib.is_file():
     yield path,'external-import',ref,dest,'ready'
     continue
   if relation=='program':
    program=host_program(path,ref,docs,allpaths)
    if program:
     yield path,relation,ref,program,'ready'
     continue
    # Native executable deployment can be host-dependent.
    yield path,relation,ref,dest,'missing'
   else:yield path,relation,ref,dest,('ready' if dest in allpaths else 'missing')
def update(c,rebuild):
 with (nullcontext() if c.in_transaction else c):
  if not c.in_transaction:c.execute('BEGIN IMMEDIATE')
  if rebuild:
   for tab in ['links','symbols','files']:c.execute('DELETE FROM '+tab)
  # Backfill classification and resource references once for existing SQLite indexes.
  if c.execute('PRAGMA user_version').fetchone()[0]<2:
   c.execute("UPDATE files SET modified=-1 WHERE kind IN ('.task','.method','.module')")
   c.execute('PRAGMA user_version=2')
  if c.execute('PRAGMA user_version').fetchone()[0]<3:
   c.execute("UPDATE files SET modified=-1 WHERE kind in ('.js','.mjs','.jsx','.ts')")
   c.execute('PRAGMA user_version=3')
  if c.execute('PRAGMA user_version').fetchone()[0]<4:
   c.execute("UPDATE files SET modified=-1 WHERE kind in ('.html','.css','.rs','.json')")
   c.execute('PRAGMA user_version=4')
  if c.execute('PRAGMA user_version').fetchone()[0]<5:
   c.execute("UPDATE files SET modified=-1 WHERE kind IN ('.task','.method','.module')")
   c.execute('PRAGMA user_version=5')
  if c.execute('PRAGMA user_version').fetchone()[0]<6:
   c.execute("UPDATE files SET modified=-1 WHERE kind IN ('.task','.method','.module')")
   c.execute('PRAGMA user_version=6')
  if c.execute('PRAGMA user_version').fetchone()[0]<7:
   c.execute("UPDATE files SET modified=-1 WHERE kind IN ('.task','.method','.module')")
   c.execute('PRAGMA user_version=7')
  if c.execute('PRAGMA user_version').fetchone()[0]<8:
   c.executemany('UPDATE files SET modified=-1 WHERE kind=?',[(kind,) for kind in SOURCE])
   c.execute('PRAGMA user_version=8')
  old={p:(n,t) for p,n,t in c.execute('select path,bytes,modified from files')}
  changed=0
  skill_scopes=set()
  for path,kind,n,t in walk(skill_scopes):
   if old.pop(path,None)==(n,t):continue
   changed+=1
   info,digest,error,symbols=scan(path,kind,n) if kind in CODE|{'.json',*deps.DOCUMENTS,'.html','.css'} else ('{}',None,None,[])
   c.execute('INSERT OR REPLACE INTO files VALUES(?,?,?,?,?,?,?)',(path,kind,n,t,digest,info,error))
   c.execute('DELETE FROM symbols WHERE file=?',(path,))
   c.executemany('INSERT INTO symbols VALUES(?,?,?,?)',symbols)
  for p in old:
   c.execute('DELETE FROM files WHERE path=?',(p,))
   c.execute('DELETE FROM symbols WHERE file=?',(p,))
  if changed or old or rebuild:
   c.execute('DELETE FROM links')
   c.executemany('INSERT OR REPLACE INTO links VALUES(?,?,?,?,?)',edges(c))
  call_index.update(c,ROOT,rebuild)
  skill_discovery.sync(ROOT,skill_scopes,c)
 return changed+len(old)
def card_reference(obj):
 names=[name for name,_ in interpreters(obj)]
 return names if len(names)>1 else names[0]
def cards(c):
 for p,n,t,digest,s in c.execute("select path,bytes,modified,digest,info from files where kind IN ('.task','.method','.module') and error is null"):
  obj=json.loads(s)
  f=lambda k:obj.get(k) if isinstance(obj.get(k),str) else None
  yield dict(format='fullmeta-workspace-document-info/1',path=p,bytes=n,stamp=str(t),contentHash=digest,validJson=True,isSchema=obj.get('isSchema',False),title=f('title'),application=f('application'),modelFormat=f('modelFormat'),schemaReference=card_reference(obj))
def initialize(name):
 folder=(ROOT/name).resolve(strict=True)
 if not folder.is_dir() or not folder.is_relative_to(ROOT):raise ValueError("Choose a task folder")
 path=folder.relative_to(ROOT).as_posix()
 doc=json.loads((ROOT/'.metadata.task').read_bytes())
 value={'x-fullmeta-schema':doc['x-fullmeta-schema']}
 value.update(title=folder.name,description='',tags=[])
 with (folder/'.metadata.task').open('x',encoding='utf-8') as f:json.dump(value,f,indent=2);f.write('\n')
def main():
 import sys
 parser=argparse.ArgumentParser()
 parser.add_argument('action',choices=['init','sync','rebuild','cards','check','uses','used-by','search','symbol','callers','callees'])
 parser.add_argument('value',nargs='?',default='')
 parser.add_argument('--offset',type=int,default=0)
 parser.add_argument('--limit',type=int)
 parser.add_argument('--count',action='store_true')
 args=parser.parse_args()
 if not 0<=args.offset<=sys.maxsize or (args.limit is not None and not 1<=args.limit<=sys.maxsize):
  parser.error('Use a nonnegative offset and a positive limit.')
 if (args.count or args.limit or args.offset) and args.action not in ('search','symbol','uses','used-by','callers','callees'):
  parser.error('Paging applies to search, symbol, uses, used-by, callers and callees.')
 if args.action=='init':initialize(args.value);return
 HOME.mkdir(exist_ok=True,mode=0o700)
 if HOME.is_symlink() or DB.is_symlink():raise ValueError('Database path cannot be a symbolic link')
 c=sqlite3.connect(DB,timeout=15)
 c.execute('PRAGMA journal_mode=WAL');c.executescript(SCHEMA)
 try:
  if args.action in ('sync','rebuild','cards'):
   count=update(c,args.action=='rebuild')
   if args.action=='cards':print(json.dumps(list(cards(c))));return
   print(json.dumps(dict(changed=count,**{k:c.execute('select count(*) from '+k).fetchone()[0] for k in ['files','links','symbols']})));return
  if args.action=='check':
   print(c.execute('PRAGMA integrity_check').fetchone()[0])
   for path,relation,ref,target,status in datasets(c,True):
    if status!='ready':print(json.dumps([path,relation,ref,status]))
   query=c.execute("select src,relation,declared,status from links where status not in ('ready','declared') and relation!='dataset-member' union all select path,'parse',error,'invalid' from files where error is not null and kind IN ('.task','.method','.module')")
  else:
   params=(args.value,)
   limit=args.limit or (200 if args.action in ('search','symbol') else 500)
   if args.action=='search':
    sql='SELECT path,kind FROM files WHERE instr(lower(path),lower(?))'
    order='path'
   elif args.action=='symbol':
    sql='SELECT * FROM symbols WHERE name=?'
    order='file,line,kind,rowid'
   elif args.action in ('callers','callees'):
    side='a' if args.action=='callees' else 'b'
    sql=f"""SELECT a.id,a.qualified,s.line,b.id,b.qualified FROM calls s
     JOIN functions a ON a.id=s.caller JOIN functions b ON b.id=s.callee
     WHERE {side}.id=? OR {side}.name=?"""
    params=(args.value,args.value)
    order='a.id,s.line,s.col,b.id'
   else:
    sql='SELECT * FROM links WHERE '+('src' if args.action=='uses' else 'target')+'=?'
    order='src,relation,declared,target,status'
   if args.count:
    print(c.execute('SELECT count(*) FROM ('+sql+')',params).fetchone()[0])
    return
   query=c.execute(sql+' ORDER BY '+order+' LIMIT ? OFFSET ?',(*params,limit,args.offset))
  for record in query:print(json.dumps(record))
 finally:c.close()
if __name__=='__main__':main()
