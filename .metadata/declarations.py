"""Project top-level declarations onto the same file graph as folder focus."""
import json
from collections import defaultdict
from posixpath import basename,dirname,join,normpath
from boundaries import cycles

def paired_folders(c):
    # The same rule applies even if a document has no explicit resources link.
    folders={p for p, in c.execute("SELECT path FROM files WHERE kind='folder'")}
    pairs={}
    for p, in c.execute("SELECT path FROM files WHERE kind IN ('.task','.method','.module')"):
        d=join(dirname(p),'.'+basename(p).rsplit('.',1)[0])
        if d in folders:pairs[d]=p
    return pairs

def resource_owner(path,pairs):
    parent=dirname(path)
    while parent and parent not in pairs:parent=dirname(parent)
    return pairs.get(parent)

def include_helpers(paths,imports,declared,owner):
    """Expand a set in place, staying within each owner and stopping at declarations."""
    todo=list(paths)
    while todo:
        p=todo.pop()
        for dst in imports.get(p,{}).values():
            if dst not in paths and dst not in declared and owner(p)==owner(dst):
                paths.add(dst)
                todo.append(dst)

def diagram_item(path):
    # Exclude folder metadata before grouping, counting or detecting cycles.
    return basename(path or '') != '.metadata.task'

def scope_paths(folder):
    prefix=folder+'/' if folder else ''
    ancestors=set()
    while folder:
        folder=dirname(folder)
        ancestors.add(folder)
    return lambda p:p.startswith(prefix),ancestors

def documents(c):
    return {p:json.loads(info or '{}') for p,info in c.execute(
        "SELECT path,info FROM files WHERE kind IN ('.task','.method','.module') ORDER BY path") if diagram_item(p)}

def choices(c,folder):
    local,above=scope_paths(folder)
    return sorted({k for p,d in documents(c).items() for k,spec in d.get('declarations',{}).items()
                   if local(p) or (dirname(p) in above and spec['entries'])})

def projection(c,folder,key,show_shared=False):
    local,above=scope_paths(folder)
    docs=documents(c)
    folders=paired_folders(c)
    resources={d:p for p,d in folders.items()}
    files={p for p, in c.execute('SELECT path FROM files')}
    sources={p for p, in c.execute('SELECT file FROM indexed_sources')}
    def owner(p):
        if p in docs:return p
        parent=dirname(p)
        while parent:
            if parent in folders:return folders[parent]
            parent=dirname(parent)
        return p
    # Follow the actual interpreter of each local document and its extension
    # chain. A folder of instances can use definitions outside that folder.
    consumers={p for p in docs if local(p)}
    if folder:
        parents={}
        for src,rel,dst in c.execute("SELECT src,relation,target FROM links WHERE status='ready' AND relation IN ('interpreted-by','extends')"):
            if rel=='extends':parents[src]=dst
            elif src in docs and local(src) and not docs[src].get('isSchema'):
                consumers.add(dst)
        for doc in tuple(consumers):
            while doc in parents and parents[doc] not in consumers:
                doc=parents[doc]
                consumers.add(doc)
    def affected(src):
        return local(src) or owner(src) in consumers
    entries={}
    labels={}
    ids=defaultdict(set)
    selected={}
    for doc,info in docs.items():
        if not (local(doc) or dirname(doc) in above):continue
        base=resources.get(doc)
        for field,spec in info.get('declarations',{}).items():
            if field==key:selected[doc]=set(spec['tokens'])
            if not base:continue
            for name,rel in spec['entries']:
                p=normpath(join(base,rel))
                if not p.startswith(base+'/') or p not in files or not diagram_item(p):continue
                labels.setdefault(p,(doc,[]))
                if field==key:entries[p]=labels[p]
                if name:
                    labels[p][1].append(name)
                    ids[name].add(p)
    expanded={d for d,_ in entries.values()}
    inside=set(entries)|{p for p in selected if p not in expanded and local(p)}
    pairs=defaultdict(lambda:defaultdict(set))
    def record(a,b,src,dst,note):
        if a!=b and diagram_item(a) and diagram_item(b):
            pairs[a,b][src,dst].add(note)
    for p,(doc,names) in entries.items():
        record(doc,p,doc,p,'declares '+key)
    graph=defaultdict(lambda:defaultdict(set))
    bindings={}
    # Keep references from consumers. Importing implementation details does
    # not count as importing an entry point.
    for src,rel,ref,dst in c.execute("SELECT src,relation,declared,target FROM links WHERE status='ready' AND target IS NOT NULL AND relation!='inside'"):
        if entries and (rel in ('import','include') or dst in entries):
            graph[src][dst].add(rel)
            if rel=='import':bindings[src,ref]=dst
        if src in inside and src in selected and ref in selected[src]:
            record(src,dst,src,dst,rel)
    if entries:
        # A resolved call can point behind a public re-export. Keep the
        # actual callee in the call index but follow the imported interface
        # for declaration ownership. Direct imports remain direct edges.
        aliases=dict(c.execute("SELECT file,imports FROM indexed_sources"))
        parsed={}
        routes=set()
        for src,dst,expr in c.execute("""SELECT DISTINCT f.file,g.file,s.expression FROM calls s
            JOIN functions f ON f.id=s.caller JOIN functions g ON g.id=s.callee WHERE f.file!=g.file"""):
            if src not in parsed:parsed[src]=json.loads(aliases.get(src) or '{}')
            spec=parsed[src].get(expr.partition('.')[0])
            via=bindings.get((src,spec[0])) if spec else None
            if via in entries and via!=dst:
                graph[src][via].add('call through entry')
                routes.add((src,via,dst))
            else:
                graph[src][dst].add('call')
    shared,reached=trace(entries,graph,record,show_shared)
    inside.update(shared)
    for src in graph:
        if src in entries or src in reached:continue
        for dst,notes in graph[src].items():
            if dst in entries and owner(src)!=entries[dst][0] and (affected(src) or local(entries[dst][0])):
                for note in notes:record(owner(src),dst,src,dst,note)
    # Bind explicit references only within the document's ancestor scope.
    for doc in sorted(consumers):
        for field,spec in docs[doc].get('declarations',{}).items():
            for registry,name in spec.get('bindings',[]):
                if registry!=key:continue
                path=dirname(doc)
                while True:
                    hits=[p for p in ids.get(name,()) if p in entries and dirname(entries[p][0])==path]
                    if hits or not path:break
                    path=dirname(path)
                if len(hits)==1:record(doc,hits[0],doc,hits[0],'binding in '+field)
    # A matching ID is lexical evidence only. Never present it as a call.
    for doc,d in docs.items():
        if doc not in consumers:continue
        for other,spec in d.get('declarations',{}).items():
            for token in ids.keys() & set(spec['tokens']):
                if len(ids[token])==1:
                    dst=next(iter(ids[token]))
                    if (doc,dst) not in pairs and (other==key or (dst in entries and doc!=labels[dst][0])):
                        record(doc,dst,doc,dst,'ID match in '+other)
    # For a nested focus only include inherited entries used in this subtree.
    used={b for a,b in pairs if affected(a) or any(affected(s) for s,t in pairs[a,b])}
    if folder:
        adj=defaultdict(set)
        for a,b in pairs:adj[a].add(b)
        todo=list(used)
        while todo:
            for b in adj[todo.pop()]-used:
                used.add(b);todo.append(b)
    inside={p for p in inside if local(p) or p in used}
    pairs={k:v for k,v in pairs.items() if any(x in inside for x in k)
           and (k[0] not in entries and k[0] not in shared or k[0] in inside)}
    # A shared file next to exactly one of its consumers may be an internal
    # helper. Surface the path as evidence, never infer a missing public API.
    by_dir=defaultdict(list)
    for entry in entries:by_dir[dirname(entry)].append(entry)
    nodes=[]
    for p in sorted(inside|{x for k in pairs for x in k}):
        d=docs.get(p,{})
        title=d.get('title') if isinstance(d.get('title'),str) and d['title'] else basename(p)
        sub=''
        if p in labels:
            doc,names=labels[p]
            title=', '.join(names) or basename(p)
            sub=basename(doc).rsplit('.',1)[0]
        sibling=None
        if p in shared:
            sub='Shared by '+str(len(shared[p]))+' entries'
            nearby=by_dir[dirname(p)]
            if len(nearby)==1 and nearby[0] in shared[p] and any(
                    dirname(user)!=dirname(p) for user in shared[p]):
                sibling=nearby[0]
        nodes.append(dict(sibling=sibling,shared=p in shared,users=sorted(shared.get(p,())),path=p,title=title,sub=sub,inside=p in inside,external=p not in inside,
                          resource=resources.get(p),source=p in sources,folder=False))
    def kind_of(sites):
        notes=set().union(*sites.values())
        if all(n.startswith('ID match') for n in notes):return 'match'
        if all(n.startswith('declares ') for n in notes):return 'registration'
        return 'crossing'
    links=[k for k,v in pairs.items() if kind_of(v)=='crossing']
    loops=cycles(links)
    if entries:
        levels=dependency_levels(inside,links,loops)
        for n in nodes:
            if n['inside']:n['level']=levels[n['path']]
    edges=[]
    for (a,b),sites in sorted(pairs.items()):
        evidence=[[s,t,' + '.join(sorted(notes))] for (s,t),notes in sorted(sites.items())]
        kind=kind_of(sites)
        edges.append([a,b,kind,loops.get((a,b),[]),len(sites),evidence])
    result=dict(shared=show_shared,hasEntries=bool(entries),scope=folder,folder=folder or '.',declaration=key,nodes=nodes,edges=edges)
    if entries:
        result['routes']=[(src,via,dst) for src,via,dst in sorted(routes) if via in inside and (affected(src) or local(via))]
        # Ownership comes from the declaration, never the module's directory.
        owners={p:entries[p][0] for p in inside if p in entries}
        groups=defaultdict(list)
        for p,doc in sorted(owners.items()):groups[doc].append(p)
        collapsed={owners.get(p,p) for p in inside}
        reduced={(owners.get(a,a),owners.get(b,b)) for a,b in links}
        reduced=sorted((a,b) for a,b in reduced if a!=b)
        circular=cycles(reduced)
        ranks=dependency_levels(collapsed,reduced,circular)
        # Collapsing A and B into one component can turn A -> helper -> B
        # into a layout loop. Within one owner, report only real return paths.
        actual={(owners.get(a,a),owners.get(b,b)) for a,b in loops}
        circular={edge:chain for edge,chain in circular.items()
                  if edge in actual or len({owner(p) for p in chain})>1}
        components=[]
        for doc,members in groups.items():
            title=docs[doc].get('title')
            components.append(dict(path=doc,title=title if isinstance(title,str) and title else basename(doc).rsplit('.',1)[0],
                members=members,sub=str(len(members))+(' entry' if len(members)==1 else ' entries'),
                resource=resources.get(doc),inside=True,external=False,level=ranks[doc]))
        result['overview']=dict(components=components,levels=ranks,
            cycles=[[a,b,chain] for (a,b),chain in circular.items()])
    return result

def trace(entries,graph,record,show_shared):
    """Walk through private helpers. Entry points are always boundaries."""
    users=defaultdict(set)
    for start in entries:
        todo=[start]
        while todo:
            src=todo.pop()
            for dst in graph.get(src,()):
                if dst in entries or start in users[dst]:continue
                users[dst].add(start)
                todo.append(dst)
    # Stop at the first shared file on each path. A helper used solely
    # behind that boundary is private to the shared implementation.
    shared={}
    if show_shared:
        for start in entries:
            seen=set()
            todo=[start]
            while todo:
                for dst in graph.get(todo.pop(),()):
                    if dst in entries or dst in seen:continue
                    seen.add(dst)
                    if len(users[dst])>1:shared[dst]=users[dst]
                    else:todo.append(dst)
    stops=set(entries)|set(shared)
    for start in sorted(stops):
        seen={start}
        todo=[start]
        while todo:
            src=todo.pop()
            for dst,notes in graph.get(src,{}).items():
                if dst in stops:
                    if dst==start:continue
                    for note in notes:record(start,dst,src,dst,note)
                elif dst not in seen:
                    seen.add(dst)
                    todo.append(dst)
    return shared,users

def dependency_levels(nodes,links,loops):
    """Collapse cycles, then assign longest distance from a leaf."""
    group={p:p for p in nodes}
    for a,b in loops:
        if a in nodes and b in nodes and group[a]!=group[b]:
            old=group[b]
            for p in nodes:
                if group[p]==old:group[p]=group[a]
    deps={v:set() for v in group.values()}
    for a,b in links:
        if a in nodes and b in nodes and group[a]!=group[b]:
            deps[group[a]].add(group[b])
    levels={}
    while deps:
        ready=[p for p,targets in deps.items() if targets<=levels.keys()]
        if not ready:raise ValueError('Unresolved dependency cycle')
        for p in ready:levels[p]=max((levels[q]+1 for q in deps.pop(p)),default=0)
    return {p:levels[group[p]] for p in nodes}
