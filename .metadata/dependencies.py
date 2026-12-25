"""One document context for the browser, native build tools, SQLite and relocation."""
from pathlib import Path
import json,hashlib,sys,re,posixpath as pp
ROOT=Path(__file__).resolve().parents[1]
NAME=re.compile(r'[A-Za-z0-9_-]{1,194}')
COMPONENTS=('.module','.method')
DOCUMENTS=(*COMPONENTS,'.task')

def reference(value):
    if isinstance(value,str):return value,None
    if not isinstance(value,dict):return None,None
    return value.get('name'),value

def compatible(target,pin):
    if pin is None:return True
    return isinstance(pin,dict) and ('id' not in pin or pin['id']==target.get('$id')) and ('version' not in pin or type(pin['version']) is int and pin['version']>0 and pin['version']==target.get('x-fullmeta-version',1))

def ref(entry):
    item={'name':entry} if isinstance(entry,str) else entry
    if not isinstance(item,dict):raise ValueError('Invalid component reference.')
    name=item.get('name')
    key=item.get('as',name)
    version=item.get('version',1)
    if not all(isinstance(n,str) and NAME.fullmatch(n) for n in (name,key)) or type(version)!=int or version<1:
        raise ValueError('Invalid dependency name, alias or version.')
    return name,key,version

def read(path):
    f=ROOT/path
    if not f.is_relative_to(ROOT) or f.resolve()!=f or not f.is_file() or f.stat().st_size>80<<20:
        raise ValueError('Invalid component file '+path)
    return f.read_bytes()

def lookup(folder,name,exists):
    if not isinstance(name,str) or not NAME.fullmatch(name):raise ValueError('Invalid dependency name.')
    while True:
        found=[pp.join(folder,name+ext) for ext in COMPONENTS if exists(pp.join(folder,name+ext))]
        if len(found)>1:raise ValueError('Ambiguous component '+name)
        if found:return found[0]
        if not folder:return None
        folder=pp.dirname(folder)

def resolve(active,owners,docs=None):
    """owners includes the active document and its actual interpreting schema layers."""
    files={} if docs is None else docs
    def exists(f):
        return f in files or (docs is None and ((ROOT/f).exists() or (ROOT/f).is_symlink()))
    def load(f):
        if f not in files:files[f]=json.loads(read(f))
        if not isinstance(files[f],dict):raise ValueError('Invalid component '+f)
        return files[f]
    visiting=[];resolved={};bindings={};edges=[]
    def visit(f):
        if f in visiting:raise ValueError('Circular dependency: '+' -> '.join(visiting+[f]))
        if f in resolved:return
        if len(visiting)>=64 or len(resolved)>=512:raise ValueError('Dependency graph too large.')
        visiting.append(f)
        doc=load(f)
        parent=None
        if 'x-fullmeta-extends' in doc:
            owner=pp.dirname(f)
            name,pin=reference(doc['x-fullmeta-extends'])
            parent=lookup(pp.dirname(owner),name,exists) if owner else None
            if not parent:raise ValueError('Missing parent for '+f)
            if not compatible(load(parent),pin):
                raise ValueError('Incompatible parent for '+f)
            visit(parent)
        uses=doc.get('x-fullmeta-uses',[])
        if not isinstance(uses,list):raise ValueError('Expected a list in x-fullmeta-uses: '+f)
        for item in uses:
            name,key,version=ref(item)
            path=lookup(pp.dirname(active),name,exists)
            if not path:raise ValueError('Missing dependency '+name+' required by '+f)
            target=load(path)
            if not target.get('$id') or target.get('x-fullmeta-version',1)!=version or (isinstance(item,dict) and not compatible(target,item)):
                raise ValueError('Incompatible dependency '+path+' required by '+f)
            if bindings.setdefault(key,path)!=path:raise ValueError('Conflicting dependency alias '+key)
            edges.append((f,key,path))
            visit(path)
        visiting.pop()
        resolved[f]=parent
    for f in owners:visit(f)
    return bindings,resolved,edges,files

def bundle(active,chain):
    imports,parents,_,files=resolve(active,[active,*chain])
    pins=json.loads(read('.core/module-pins.json'))
    modules={};sources={}
    def component(f):
        parent=component(parents[f]) if parents[f] else None
        exports=files[f].get('x-fullmeta-exports',{})
        if 'default' not in exports:return parent
        spec=[exports['default']]+[v for k,v in exports.items() if k!='default']
        if f in modules:return f
        names=[spec] if isinstance(spec,str) else spec
        if not isinstance(names,list) or not names:raise ValueError('Invalid module list '+f)
        folder=pp.join(pp.dirname(f),'.'+pp.basename(f).rsplit('.',1)[0])
        for name in names:
            if not isinstance(name,str) or not re.fullmatch(r'(?:[\w-]+/)*[\w.-]+\.js',name):raise ValueError('Invalid module file for '+f)
            path=pp.join(folder,name)
            content=read(path)
            if hashlib.sha256(content).hexdigest()!=pins.get(path):
                raise ValueError('Unapproved or modified module '+path)
            sources[path]=content.decode('utf-8')
        modules[f]={'entry':pp.join(folder,names[0]),'parent':parent}
        return f
    entries={k:component(f) for k,f in imports.items()}
    return dict(bindings=imports,entries=entries,modules=modules,sources=sources)

if __name__=='__main__':
    try:print(json.dumps(bundle(Path(sys.argv[1]).as_posix(),sys.argv[2:])))
    except Exception as e:sys.exit(str(e))
