"""Move a Workspace entry, preserving logical references and interpreter resolution."""
from pathlib import Path
import json, os, posixpath as pp, re, shutil, sqlite3, tempfile
import metadata as index

ROOT = index.ROOT
LOCK = '.fullmeta-run.lock'

def require(ok, message):
    if not ok:
        raise ValueError(message)

def contains(base, path):
    return path == base or path.startswith(base + '/')

def read(path):
    return json.loads(path.read_bytes())

def check_path(path):
    require(len(path)<=2048,'Choose a Workspace item.')
    current = ROOT
    for part in path.split('/'):
        require(part and index.metadata_folder(part) and part.strip() == part and not part.endswith('.')
                and part.lower() not in {'target','node_modules'}
                and not re.search(r'[\\:*?"<>|\x00-\x1f]',part)
                and not re.fullmatch(r'(?i:con|aux|prn|nul|com\d|lpt\d)(?:\..*)?',part),
                'Choose a valid visible name without path separators.')
        current /= part
        require(not current.is_symlink(), 'Symbolic links cannot be moved.')
    return current

def plan_bindings(docs, mapping):
    """Use the same nearest-ancestor resolver as the SQLite graph, before and after."""
    after = {mapping(path): info for path, info in docs.items()}
    require(len(after) == len(docs),'Destination conflicts with another document.')
    edits = {}
    for path, info in docs.items():
        for field,parent in [('x-fullmeta-schema',False),('x-fullmeta-extends',True)]:
            if field not in info:
                continue
            entries=[index.deps.reference(info[field])] if parent else index.interpreters(info)
            updated=[]
            for key,requirement in entries:
                prior,state=index.resolve(path,key,requirement,docs,docs,parent)
                wanted=mapping(prior) if prior else None
                if wanted and pp.basename(wanted)!=pp.basename(prior):
                    key=pp.basename(wanted).rsplit('.',1)[0]
                now,status=index.resolve(mapping(path),key,requirement,after,after,parent)
                require((now,status)==(wanted,state),f'{field} would change for {path} from {wanted or state} to {now or status}.')
                updated.append(dict(requirement,name=key) if requirement else key)
            value=updated if isinstance(info[field],list) else updated[0]
            if value!=info[field]:edits.setdefault(path,{})[field]=value
    # Preserve the public import alias when a component changes its filename.
    for owner,doc in docs.items():
        if 'x-fullmeta-uses' not in doc:continue
        uses=[]
        for value in doc['x-fullmeta-uses']:
            name,key,version=index.deps.ref(value)
            prior=index.deps.lookup(pp.dirname(owner),name,docs.__contains__)
            if prior and pp.basename(mapping(prior))!=pp.basename(prior):
                value={**(value if isinstance(value,dict) else {}),'name':pp.basename(mapping(prior)).rsplit('.',1)[0],'as':key,'version':version}
            uses.append(value)
        if uses!=doc['x-fullmeta-uses']:edits.setdefault(owner,{})['x-fullmeta-uses']=uses
    future={mapping(k):dict(v,**edits.get(k,{})) for k,v in docs.items()}
    for path,doc in docs.items():
        for name,pin in index.interpreters(doc):
            owners=[path]
            schema=index.resolve(path,name,pin,docs,docs)[0]
            if schema in docs:owners.append(schema)
            try:old=index.deps.resolve(path,owners,docs)[0]
            except ValueError:continue
            if old:index.deps.resolve(mapping(path),[mapping(k) for k in owners],future)

    return edits

def rewrite(value, folder, after, mapping, known, key=''):
    if isinstance(value,dict):
        # A historical snapshot and its identity must never be rewritten.
        frozen={'snapshot','receipt','$id','$schema',
                'x-fullmeta-runtime','x-fullmeta-exports','x-fullmeta-schema','x-fullmeta-extends'}
        return {k:v if k in frozen else rewrite(v,folder,after,mapping,known,k) for k,v in value.items()}
    if isinstance(value,list):
        return [rewrite(v,folder,after,mapping,known,key) for v in value]
    if not isinstance(value,str) or not value or len(value)>8192 or '\n' in value:
        return value
    if key=='files' and ',' in value:
        return ','.join(rewrite(v,folder,after,mapping,known,key) for v in value.split(','))
    path, marker, fragment = value.partition('#')
    path, query, params = path.partition('?')
    if not path or ':' in path or key in ('title','description','label','name','text'):
        return value
    suffix = ('/' if path.endswith('/') else '') + query + params + marker + fragment
    if (path in known or path.startswith(('components/','applications/'))) and pp.normpath(pp.join(folder,path)) not in known:
        target = pp.normpath(path)
        return mapping(target)+suffix if mapping(target)!=target else value
    if path.startswith('/'):
        return value
    explicit = path.startswith(('./','../'))
    resource = key=='x-fullmeta-resources'
    if not (explicit or resource or '/' in path or pp.splitext(path)[1] or key.lower().endswith(('path','folder','directory','file','root'))):
        return value
    before = pp.normpath(pp.join(folder,path))
    if not explicit and before not in known:
        return value
    target = mapping(before)
    if target == pp.normpath(pp.join(after,path)):
        return value
    rel = pp.relpath(target,after)
    if resource:
        require('/' not in rel and rel not in ('.','..'), 'Move the document and its resource folder together.')
    if explicit and not rel.startswith('../') and rel!='..':
        rel='./'+rel
    return rel+suffix

def relocate(old,new,kind):
    src,dst=check_path(old),check_path(new)
    directory=kind=='directory'
    require(src.is_dir() if directory else src.is_file(),'Source has changed. Refresh Workspace.')
    require(dst.parent.is_dir() and not dst.exists() and not dst.is_relative_to(src),
            'Choose an unused name in an existing destination outside the selected folder.')
    if not directory:
        require(src.suffix==dst.suffix or not {src.suffix,dst.suffix}.intersection(index.deps.DOCUMENTS),'Keep the document extension on FullMeta documents.')
    if not directory and dst.suffix in index.deps.DOCUMENTS:
        require(not any(dst.with_suffix(ext).exists() for ext in index.deps.DOCUMENTS if ext!=dst.suffix),'Conflicting document stem.')
    moves=[(src,dst)]
    if not directory and src.suffix in index.deps.DOCUMENTS:
        sibling=src.with_name('.'+src.stem)
        target=dst.with_name('.'+dst.stem)
        require(not os.path.lexists(target),'The destination already has a matching hidden entry.')
        require(not sibling.is_symlink(),'Cannot transfer a linked resource folder.')
        if sibling.is_dir():
            require(index.metadata_folder(sibling.name) and index.metadata_folder(target.name) and not dst.parent.is_relative_to(sibling),
                    'Reserved hidden folders cannot be transferred as resources.')
            moves.append((sibling,target))
    pairs=[(a.relative_to(ROOT).as_posix(),b.relative_to(ROOT).as_posix()) for a,b in moves]
    def mapping(p):
        for start,end in pairs:
            if contains(start,p):return end+p[len(start):]
        return p

    require(not index.HOME.is_symlink() and not index.DB.is_symlink(),'Invalid metadata path.')
    index.HOME.mkdir(exist_ok=True)
    db=sqlite3.connect(index.DB,timeout=15)
    try:
        db.executescript(index.SCHEMA)
        index.update(db,False)
        with db:
            db.execute('BEGIN IMMEDIATE')
            paths={p for p, in db.execute('select path from files')}
            docs={p:json.loads(info) for p,info in db.execute("select path,info from files where kind IN ('.task','.method','.module')")}
            pins=ROOT/'.core/runtime-pins.json'
            adapters=index.module_origins(ROOT)
            require(new not in adapters,'The target is reserved by an installed interpreter.')
            changes={}
            packages=index.package_paths(adapters)
            for doc,alias in adapters.items():
                package=pp.dirname(index.physical(alias,packages))
                if not alias.startswith('applications/') and '/.applications/' not in alias:continue
                require(all(not contains(package,p) or p.startswith(package+'/examples/') for p in (old,new)),
                        'Installed method resources must stay with their interpreter.')
                if old==doc or mapping(package)!=package and mapping(doc)==doc:
                    require(len(pairs)==2 and pairs[1][0]==package and old==doc,
                            'Shared method resources cannot be separated. Move the enclosing folder instead.')
                    require(re.fullmatch('[a-z][a-z0-9-]{0,47}',dst.stem),'Choose a valid method filename.')
                if mapping(doc)!=doc:
                    require(old.count('/')==new.count('/') or not alias.startswith('applications/'),
                            'This package uses relative module imports. Keep its scope at the same depth.')
            for table in (pins,ROOT/'.core/module-pins.json'):
                if not table.exists():
                    continue
                entries=read(table)
                moved={mapping(k):v for k,v in entries.items()}
                require(len(moved)==len(entries),'Conflicting installed method paths.')
                if entries!=moved:
                    changes[table]=moved
            bindings=plan_bindings(docs,mapping)
            if any('x-fullmeta-schema' in change or 'x-fullmeta-extends' in change for change in bindings.values()):
                require(re.fullmatch('[a-zA-Z0-9_-]+',dst.stem),'Invalid interpreter filename.')
            for tree,_ in moves:
                if not tree.is_dir():continue
                for base,dirs,files in os.walk(tree,onerror=lambda err: (_ for _ in ()).throw(err)):
                    for name in dirs+files:
                        child=Path(base)/name
                        if name==LOCK and child.parent==src:
                            continue
                        if index.skill_discovery.managed(child) and child.parent.parent.parent.is_relative_to(tree):
                            # The link and its local resource move together.
                            continue
                        if child.is_symlink() and tree!=src:
                            # A relative library link internal to a package moves unchanged.
                            link=child.readlink()
                            require(name!=LOCK and not link.is_absolute()
                                    and Path(os.path.normpath(child.parent/link)).is_relative_to(tree)
                                    and child.resolve().is_relative_to(tree),
                                    'External resource link inside '+str(child.relative_to(ROOT)))
                            continue
                        require(name!=LOCK and not child.is_symlink() and (child.is_dir() or child.is_file()),
                                'Active operation or link inside '+str(child.relative_to(ROOT)))
            # Read the authoritative documents. Large unrelated result datasets
            # stay on disk. Run manifests only track the active document path.
            # Include document owners at every level.
            candidates=set(docs)
            candidates.update(p for p, in db.execute("select src from links where relation='result-of'"))
            candidates.update(p for p, in db.execute("select path from files where kind='.json' and bytes<=4194304")
                              if ROOT/p not in changes and '/output/' not in p and '/case-work/' not in p
                              and '/vendor/' not in p and '/mesh/' not in p and '_runs/' not in p)
            originals={}
            for path in sorted(candidates):
                f=ROOT/path
                origin=adapters.get(path,path)
                before,after=pp.dirname(origin),pp.dirname(mapping(origin))
                raw=f.read_bytes()
                if path not in bindings and before==after and all(os.fsencode(a.name) not in raw for a,_ in moves) and b'\\u' not in raw and b'../' not in raw:
                    continue
                try:
                    data=json.loads(raw)
                except (UnicodeError,ValueError):
                    require(not path.endswith(('.module','.method','.task')),'Invalid FullMeta document '+path)
                    continue
                if not isinstance(data,(dict,list)):
                    continue
                if f.name=='run.json' and isinstance(data,dict):
                    model=data.get('model',{})
                    if not isinstance(model,dict) or not isinstance(model.get('file'),str):
                        continue
                    ref=model['file']
                    obj={**data,'model':{**model,'file':mapping(ref)}}
                else:
                    obj=rewrite(data,before,after,mapping,paths) if path not in adapters else dict(data)
                    if path==old and isinstance(data,dict) and src.suffix in index.deps.COMPONENTS and path not in adapters and src.stem!=dst.stem:
                        require(re.fullmatch('[a-z][a-z0-9-]{0,47}',dst.stem),'Choose a valid method filename.')
                        require(not any(p!=path and v.get('application')==src.stem and p in bindings for p,v in docs.items()),'This unregistered method has dependent tasks.')
                        if obj.get('application')==src.stem:obj['application']=dst.stem
                        if obj.get('properties',{}).get('application',{}).get('const')==src.stem:
                            obj['properties']['application']['const']=dst.stem
                    if path in bindings:
                        obj.update(bindings[path])
                if obj!=data:
                    changes[f]=obj
                    originals[f]=raw
            apply(db,moves,changes,originals)
        return {'path':new,'folder':new if directory else pp.dirname(new) or '.','updated':len(changes)}
    finally:
        db.close()

def apply(db,moves,changes,originals):
    src,dst=moves[0]
    held={src if src.is_dir() else src.parent,dst.parent}
    owned=[]
    replaced=[]
    moved=[]
    scratch=ROOT/'.scratch'
    if any(scratch in (a,b) for a,b in moves):scratch=index.HOME
    require(not scratch.is_symlink(),'Invalid temporary directory.')
    scratch.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=scratch,prefix='relocate-') as tmp:
        try:
            for folder in sorted({p.parent for p in changes}|{src.parent,dst.parent}|{a for a,_ in moves[1:]}):
                for ancestor in (folder,*folder.parents):
                    if ancestor==ROOT:
                        break
                    if ancestor not in held:
                        require(not (ancestor/LOCK).exists(),'A related task is running. Try again after it finishes.')
                if folder not in held:
                    lock=folder/LOCK
                    with lock.open('x') as out:
                        owned.append(lock)
                        held.add(folder)
                        out.write(f'pid={os.getpid()} operation=relocate\n')
            for i,(path,obj) in enumerate(changes.items()):
                backup=Path(tmp)/str(i)
                require(not path.is_symlink() and path.resolve()==path, 'A document path changed during transfer.')
                shutil.copy2(path,backup)
                if path in originals:
                    require(originals.pop(path)==backup.read_bytes(),'A document changed during transfer. Refresh and retry.')
                temp=Path(tmp)/'next'
                temp.write_text(json.dumps(obj,indent=2,ensure_ascii=False,allow_nan=False)+'\n',encoding='utf-8')
                shutil.copymode(path,temp)
                temp.replace(path)
                replaced.append((backup,path))
            for start,end in moves:
                require(not start.is_symlink() and not os.path.lexists(end),'Entry changed during transfer.')
                start.rename(end)
                moved.append((start,end))
            index.update(db,False)
            db.commit()
        except BaseException:
            for start,end in reversed(moved):
                end.rename(start)
            moved.clear()
            for backup,path in reversed(replaced):
                backup.replace(path)
            raise
        finally:
            for lock in owned:
                for start,end in moved:
                    if lock.is_relative_to(start):lock=end/lock.relative_to(start)
                lock.unlink(missing_ok=True)
