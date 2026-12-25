"""Read-only component audit over a consistent SQLite graph snapshot."""
import json
from collections import defaultdict, deque
from functools import lru_cache
from posixpath import dirname, basename, join
from dependencies import lookup, ref


def cycles(edges):
    """For every edge in a cycle, show a shortest return path."""
    graph=defaultdict(set)
    for a,b in edges:
        if a and b:graph[a].add(b)
    result={}
    for a,targets in graph.items():
        for b in sorted(targets):
            parent={b:None}
            queue=deque([b])
            while queue and a not in parent:
                current=queue.popleft()
                for v in sorted(graph.get(current,())):
                    if v not in parent:
                        parent[v]=current
                        queue.append(v)
            if a in parent:
                path=[a]
                while path[-1]!=b:path.append(parent[path[-1]])
                result[a,b]=[a]+path[::-1]
    return result


def resource_folders(c):
    pairs=c.execute("SELECT src,target FROM links WHERE relation='resources' AND status='ready'")
    return {d:p for p,d in pairs if d==join(dirname(p),'.'+basename(p).rsplit('.',1)[0])}


def folder_map(c,folder):
    # Group imports across a selected folder by the closest enclosing component.
    folders=resource_folders(c)
    base=folder+'/'
    groups=defaultdict(set)
    for a,b in c.execute("SELECT src,target FROM links WHERE relation='import' AND status='ready'"):
        outgoing=a.startswith(base)
        if outgoing==b.startswith(base):continue
        outside,inside=(b,a) if outgoing else (a,b)
        parent=dirname(outside)
        while parent and parent not in folders:parent=dirname(parent)
        external=folders.get(parent,dirname(outside) or '/')
        local=inside[len(base):].split('/')[0]
        groups['out' if outgoing else 'in',external,local].add((a,b))
    return [[side,external,local,sorted(pairs)] for (side,external,local),pairs in sorted(groups.items())]


def audit(c,document,focus):
    docs={p:json.loads(i) for p,i in c.execute(
        "SELECT path,info FROM files WHERE kind IN ('.task','.method','.module') AND error IS NULL")}
    resources={p:d for p,d in c.execute(
        "SELECT src,target FROM links WHERE relation='resources' AND status='ready'") if p in docs}
    # Physical pairs take precedence over aliases sharing a resource folder.
    folders=resource_folders(c)
    components=set(resources)
    declarations=defaultdict(set)
    bindings={}
    problems=[]
    for p,d in docs.items():
        uses=d.get('x-fullmeta-uses',[])
        if uses or 'x-fullmeta-extends' in d:components.add(p)
        if not isinstance(uses,list):
            problems.append((p,'Invalid uses list'))
            uses=[]
        for entry in uses:
            try:name,alias,version=ref(entry)
            except ValueError as exc:
                problems.append((p,str(exc)))
                continue
            target=lookup(dirname(p),name,docs.__contains__)
            if not target or not docs[target].get('$id') or docs[target].get('x-fullmeta-version')!=version:
                problems.append((p,'Missing or incompatible dependency · '+name))
                continue
            bindings[p,alias]=target
            declarations[p,target].add('uses')
            components.add(target)
    for p,t,status in c.execute("SELECT src,target,status FROM links WHERE relation='extends'"):
        if p not in docs:continue
        if t in docs and status=='ready':
            declarations[p,t].add('extends')
            components.add(t)
        else:problems.append((p,'Unresolved parent · '+str(t or 'unknown')))

    @lru_cache(None)
    def owner(path):
        if path in components:return path
        while path:
            if path in folders:return folders[path]
            path=dirname(path)
        return ''

    invalid=set(problems)
    prefix=dirname(document)
    selected=owner(focus) if focus!=document else ''
    def within(p):
        return not prefix or p==prefix or p.startswith(prefix+'/')
    evidence=defaultdict(dict)
    def observe(src,dst,kind):
        a,b=owner(src),owner(dst)
        if not a and not b:return
        pair=evidence[a,b]
        pair.setdefault((src,dst),set()).add(kind)
    for src,t in c.execute("SELECT src,target FROM links WHERE relation='import' AND status='ready'"):
        observe(src,t,'import')
    # Named module imports are stored by the source parser, outside the path index.
    for src,imports in c.execute("SELECT file,imports FROM indexed_sources WHERE language='javascript' AND imports LIKE '%@fullmeta/%'"):
        a=owner(src)
        if not a:continue
        for key,binding in json.loads(imports).items():
            if not binding:continue
            for module in binding if key=='#stars' else binding[:1]:
                if not module.startswith('@fullmeta/'):continue
                name=module.split('/')[1]
                try:target=bindings.get((a,name)) or lookup(dirname(a),name,docs.__contains__)
                except ValueError:target=None
                if target in components:observe(src,target,'module')
                else:problems.append((src,module))
    for src,t in c.execute("""SELECT DISTINCT a.file,b.file FROM calls
            JOIN functions a ON a.id=caller JOIN functions b ON b.id=callee
            WHERE a.file!=b.file"""):
        observe(src,t,'call')
    # Internal file links never imply a circular component dependency.
    edges=set(declarations)|{(a,b) for a,b in evidence if a and b and a!=b}
    loops=cycles(edges)
    rows=[]
    for a,b in sorted(set(evidence)|set(declarations)):
        declared=sorted(declarations.get((a,b),()))
        sites=evidence.get((a,b),{})
        if not selected and prefix:
            sites={k:v for k,v in sites.items() if within(k[0]) or within(k[1])}
        if not selected and not sites and not (within(a) or within(b)):continue
        if selected and selected not in (a,b):continue
        if not sites and not declared:continue
        state=('unowned' if not a or not b else 'internal' if a==b and not declared
               else 'declared' if declared else 'undeclared')
        rows.append(dict(src=a,dst=b,state=state,declared=declared,cycle=loops.get((a,b),[]),
                         sites=[[x,y,' + '.join(sorted(k))] for (x,y),k in sorted(sites.items())]))
    issues=[[p,msg] for p,msg in problems if (owner(p)==selected if selected else within(p))]
    for p,d in c.execute("SELECT src,declared FROM links WHERE relation='import' AND status!='ready' ORDER BY src"):
        if (owner(p)==selected if selected else within(p)):issues.append([p,d])
    matches=sorted(p for p in components if within(p) or p==selected)
    findings=[[p,msg,'invalid' if (p,msg) in invalid else 'issues',owner(p)] for p,msg in issues]
    return dict(scope=prefix,selected=selected,rows=rows,issues=issues,findings=findings,matches=matches,relations=[])

