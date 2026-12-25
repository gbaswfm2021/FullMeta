"""Review candidates from indexed evidence. No source reads or component-specific rules."""
import json
from collections import Counter, defaultdict
from itertools import combinations
from posixpath import dirname, normpath, join
from declarations import documents, paired_folders, projection, resource_owner, include_helpers

def report(c,folder='',key=''):
    docs=documents(c)
    pairs=paired_folders(c)
    bases={p:f for f,p in pairs.items()}
    sources=dict(c.execute('SELECT file,imports FROM indexed_sources'))
    # The emitted module carries imports, source locations and declaration identity.
    sources={p:a for p,a in sources.items() if not (p.endswith('.jsx') and p[:-1] in sources)}
    def owner(p):return resource_owner(p,pairs)
    providers=defaultdict(set)
    for doc,d in docs.items():
        if doc not in bases:continue
        for field,spec in d.get('declarations',{}).items():
            for _,rel in spec['entries']:
                path=normpath(join(bases[doc],rel))
                if owner(path)==doc and path in sources:providers[field].add(path)
    fields=[key] if key else sorted(providers)
    declared=set().union(*providers.values())
    public=set(declared)
    for doc,base in bases.items():
        for token in docs.get(doc,{}).get('declarations',{}).get('x-fullmeta-exports',{}).get('tokens',[]):
            public.add(normpath(join(base,token)))
    imports=defaultdict(dict)
    for src,ref,dst in c.execute("SELECT src,declared,target FROM links WHERE status='ready' AND relation='import' ORDER BY src,declared"):
        if src in sources and dst in sources:imports[src][ref]=dst
    rows=[]
    def add(kind,path,note,sites):
        rows.append(dict(category=kind,source=path,reason=note,sites=sorted(set(sites))))
    paths=set()
    # The word alone is only lexical evidence. Do not report an entry as
    # unused when a different declaration in its owner references its ID.
    referenced=set()
    for doc,info in docs.items():
        if doc not in bases:continue
        specs=info.get('declarations',{})
        for field,spec in specs.items():
            for name,rel in spec['entries']:
                if name and any(name in v['tokens'] for k,v in specs.items() if k!=field):
                    referenced.add(normpath(join(bases[doc],rel)))
    for field in fields:
        view=projection(c,folder,field,True)
        entries={n['path'] for n in view['nodes'] if n['inside'] and n['path'] in providers[field]}
        paths.update(entries)
        forwarded=defaultdict(set)
        for src,via,dst in view.get('routes',[]):
            if src in sources:forwarded[via,dst].add(src)
        for (via,dst),users in forwarded.items():
            add('Via entry',via,'Resolved call through this declared entry to '+dst+'. Inspect direct imports separately.',users)
        for n in view['nodes']:
            if not n['shared'] or not n['inside']:continue
            p=n['path']
            users=set(n['users'])&entries
            if len(users)<2:continue
            paths.add(p)
            add('Shared',p,'Reached by multiple entries. Check whether this is already a suitable shared helper.',users)
        linked=set()
        deps=defaultdict(set)
        for a,b,k,cycle,count,sites in view['edges']:
            if k!='crossing':continue
            linked.add(b)
            if a in entries:deps[a].add(b)
            if cycle and a in paths:add('Cycle',a,'Dependency returns to its consumer.',[b])
        for p in sorted(entries-linked-referenced):
            add('Usage',p,'No incoming link in this projection. Verify dynamic or external use before removal.',[])
        for a,b in combinations(sorted(entries),2):
            common=deps[a]&deps[b]
            if len(common)>=3 and len(common)*4>=3*len(deps[a]|deps[b]):
                add('Overlap',a,'At least 75% of dependencies coincide with '+b,[b,*common])
    if not key:
        paths.update(p for p in sources if not folder or p.startswith(folder+'/'))
    # Include private code behind selected entries, stopping at other declarations.
    include_helpers(paths,imports,declared,owner)
    symbols=defaultdict(set)
    private=defaultdict(set)
    for src in sorted(paths):
        for dst in imports[src].values():
            if dst not in public and owner(dst) and owner(src)!=owner(dst):
                private[dst].add(src)
        for alias,spec in json.loads(sources.get(src) or '{}').items():
            if alias.startswith('#') or not spec or len(spec)!=2:continue
            dst=imports[src].get(spec[0])
            if dst in declared and spec[1] and spec[1] not in ('default','*'):
                symbols[dst,spec[1]].add(src)
    for (p,name),users in symbols.items():
        if len(users)<2:continue
        # Distinguish a directly reused export from imports via a facade.
        aliases=json.loads(sources[p])
        via=next((imports[p][spec[0]] for alias,spec in aliases.items()
                  if spec and len(spec)==2 and spec[0] in imports[p]
                  and spec[1]==name and alias in (name,'#export:'+name)),None)
        if via and via not in declared:
            add('Exports',p,name+' is also imported here from '+via+'. Review whether consumers need a separate entry.',users)
        else:
            add('Reuse',p,name+' is shared through a declared entry.',users)
    for p,users in private.items():
        add('Boundary',p,'Imported across components outside indexed declaration entries. Verify public exports.',users)
    blocks=defaultdict(dict)
    operations=defaultdict(dict)
    for p,line,kind,digest,label in c.execute('SELECT file,line,kind,fingerprint,label FROM source_patterns ORDER BY file,line'):
        if p not in paths:continue
        if kind=='block':blocks[digest].setdefault(p,(line,label))
        else:operations[digest][p]=(line,label)
    for matches in blocks.values():
        if len(matches)<2:continue
        p=next(iter(matches))
        add('Repeated',p,'Same normalized syntax ('+matches[p][1]+' tokens). Lines '+', '.join(str(line) for line,_ in matches.values())+' in file order.',list(matches)[1:])
    similar=defaultdict(list)
    for sites in operations.values():
        for a,b in combinations(sites,2):
            similar[a,b].append((sites[a][1],sites[a][0],sites[b][0]))
    for (a,b),ops in similar.items():
        # Require two distinct operations, each matching on two or more literals.
        counts=Counter(name for name,_,_ in ops)
        if sum(n>=2 for n in counts.values())>=2:
            detail=', '.join(f'{name}() {i}/{j}' for name,i,j in sorted(ops))
            add('Pattern',a,'Matching operations and first literal arguments at paired lines. '+detail,[b])
    unique={(r['category'],r['source'],r['reason'],tuple(r['sites'])):r for r in rows}
    priority=['Cycle','Repeated','Pattern','Exports','Overlap','Boundary','Usage','Shared','Via entry','Reuse']
    # Give the grouped view the same direct import evidence as the report.
    boundaries=defaultdict(list)
    for dst,users in sorted(private.items()):
        for src in sorted(users):
            boundaries[owner(src) or src,owner(dst)].append([src,dst])
    links=[[a,b,sites] for (a,b),sites in sorted(boundaries.items())]
    return dict(scope=folder,declaration=key,files=len(paths),boundaryLinks=links,rows=sorted(unique.values(),key=lambda r:(priority.index(r['category']),-len(r['sites']),r['source'],r['reason'])))
