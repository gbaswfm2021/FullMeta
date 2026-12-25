"""Convert a checked extracted release into one method declaration and resources."""
import hashlib,json,os,sys,tempfile
from pathlib import Path

def encode(obj):
    return (json.dumps(obj,indent=2,ensure_ascii=False)+'\n').encode()

def replace(path,data):
    with tempfile.NamedTemporaryFile(dir=path.parent,delete=False) as f:
        f.write(data)
    os.replace(f.name,path)

def install(root,stage,key,upgrade):
    sys.path.insert(0,str(Path(__file__).resolve().parent))
    owner=root
    target=owner/('.'+key)
    declaration=owner/(key+'.method')
    if any(p.is_symlink() for p in (owner,target,declaration,root/'.core',stage)):
        raise ValueError('Linked installation paths are not supported')
    permissions=root/'.core/runtime-pins.json'
    original={permissions:permissions.read_bytes()}
    pins=json.loads(original[permissions])
    descriptor=stage/'catalog.json'
    reg=json.loads(descriptor.read_bytes())
    if reg['id']!=key or reg['format']!='fullmeta-application/1':
        raise ValueError('Unexpected method identity')
    alias=reg.get('schema',f'applications/{key}/{key}.schema.json')
    if alias!=f'applications/{key}/{key}.schema.json':
        raise ValueError('Expected the method definition at the package root')
    schema=stage/(key+'.schema.json')
    doc=json.loads(schema.read_bytes())
    source=declaration.relative_to(root).as_posix()
    if not doc.get('$id') or not doc.get('$schema'):
        raise ValueError('Missing schema identity')
    if declaration.exists() or target.exists():
        if not upgrade or source not in pins:
            raise ValueError('An unrelated document or resource folder already exists')
        if declaration.exists() and json.loads(declaration.read_bytes()).get('$id')!=doc['$id']:
            raise ValueError('Existing schema identity differs')
    doc.pop('x-fullmeta-schema',None)
    doc.update({'title':reg['name'],'description':reg.get('description','')})
    doc.setdefault('x-fullmeta-version',1)
    doc['x-fullmeta-exports']={k:f for k,f in [('package','package.js'),('schemaLoader','schema-documents.js')] if (stage/f).is_file()}
    if reg.get('version'):doc['x-fullmeta-release']=reg['version']
    fields=[doc['$id'],doc.get('x-fullmeta-runtime'),doc['x-fullmeta-exports'],doc.get('x-fullmeta-ui-graphicsInterfaces',{}).get('catalogs')]
    digest=hashlib.sha256(json.dumps(fields,ensure_ascii=False,separators=(',',':'),sort_keys=True).encode()).hexdigest()
    pins[source]={'hash':digest}
    descriptor.unlink()
    schema.unlink()
    widgets=stage/'ui/widgets/catalog.json'
    if widgets.exists() and not widgets.with_name('widgets.json').exists():
        widgets.rename(widgets.with_name('widgets.json'))
    if any(stage.rglob('catalog.json')) or any(stage.rglob('.applications')):
        raise ValueError('Nested registrations must be installed separately')
    backup=Path(tempfile.mkdtemp(prefix='previous-',dir=root/'applications'))
    moved=[]
    try:
        for p in (declaration,target):
            if p.exists():
                p.rename(backup/p.name)
                moved.append(p)
        stage.rename(target)
        replace(permissions,encode(pins))
        replace(declaration,encode(doc))
    except Exception:
        for p,data in original.items():replace(p,data)
        if not stage.exists():target.rename(stage)
        for p in moved:(backup/p.name).rename(p)
        raise
    if not moved:backup.rmdir()

if __name__=='__main__':
    install(Path(__file__).resolve().parents[2],Path(sys.argv[1]),sys.argv[2],sys.argv[3]=='true')
