"""One-level folder diagrams and their underlying file evidence."""
from collections import defaultdict
from posixpath import dirname, basename
import json
from boundaries import resource_folders
from declarations import diagram_item, paired_folders, choices, projection

def architecture(c,document,focus,relation,query):
    scope=dirname(document)

    if relation=='inspect':
        path=next((d for d,p in paired_folders(c).items() if p==focus),focus)
        if c.execute("SELECT 1 FROM files WHERE path=? AND kind='folder'",(path,)).fetchone():
            return dict(mode='architecture',path=path)
        indexed=c.execute("SELECT 1 FROM indexed_sources WHERE file=?",(path,)).fetchone()
        return dict(mode='functions' if indexed else 'files',path=path)
    if relation=='function-pair':
        rows=c.execute('''SELECT a.id,a.qualified,s.line,b.id,b.qualified
            FROM calls s JOIN functions a ON a.id=s.caller JOIN functions b ON b.id=s.callee
            WHERE s.caller=? AND s.callee=? ORDER BY s.line''',(focus,query))
        return dict(calls=rows.fetchall())
    if relation=='call-pair':
        rows=c.execute('''SELECT DISTINCT a.id,a.qualified,s.line,b.id,b.qualified
            FROM calls s JOIN functions a ON a.id=s.caller JOIN functions b ON b.id=s.callee
            WHERE a.file=? AND b.file=? ORDER BY a.id,s.line''',(focus,query))
        return dict(calls=rows.fetchall())
    folder=bool(c.execute("SELECT 1 FROM files WHERE path=? AND kind='folder'",(focus,)).fetchone())
    if relation=='files':
        folders=paired_folders(c)
        roots=[f+'/' for f,d in folders.items() if d==focus]
        if folder:roots=[focus+"/"]
        files=[]
        for base in roots:
            for path,lang in c.execute('SELECT file,language FROM indexed_sources WHERE substr(file,1,?)=? ORDER BY file',(len(base),base)):
                parent=dirname(path)
                while parent and parent not in folders:parent=dirname(parent)
                if folder or folders.get(parent)==focus:files.append([path,lang])
        return dict(files=files)
    # Only the document determines the default focus. An explicit focus
    # selects another folder without changing the document being edited.
    path=scope if focus==document else '' if focus=='.' else focus
    if path and not (folder or focus==document):
        raise ValueError('Unknown folder')
    if relation.startswith('declaration:'):
        key=relation.split(':',1)[1]
        diagram=projection(c,path,key.removeprefix('shared:'),key.startswith('shared:'))
        diagram['choices']=choices(c,path)
        return diagram
    diagram,pairs=crossing(c,path,relation=='lens')
    if not relation:diagram['choices']=choices(c,path)
    def evidence(edge):
        return [[a,b,' + '.join(sorted(k))] for (a,b),k in sorted(pairs.get(edge,{}).items())]
    if relation=='lens':
        for edge in diagram['edges']:
            edge.append(evidence(tuple(edge[:2])))
    if relation!='evidence':
        return diagram
    sites=evidence(tuple(json.loads(query)))
    calls=[]
    for a,b,kind in sites:
        if 'call' in kind:
            calls.extend(c.execute('''SELECT DISTINCT f.id,f.qualified,s.line,g.id,g.qualified
              FROM calls s JOIN functions f ON f.id=s.caller JOIN functions g ON g.id=s.callee
              WHERE f.file=? AND g.file=? ORDER BY f.id,s.line''',(a,b)))
    return dict(sites=sites,calls=calls)

def crossing(c,folder,lens=False):
    """Group paths by immediate child inside the focus and by component outside and retain file evidence."""
    from boundaries import cycles
    from functools import lru_cache
    owners=paired_folders(c)
    resources={p:d for d,p in owners.items()}
    prefix=folder+'/' if folder else ''
    # When magnifying a paired box, keep declaration evidence alongside the resources.
    declaration=owners.get(folder) if lens else None
    def local(p):
        return p.startswith(prefix) or p==declaration
    @lru_cache(None)
    def owner(p):
        if p==declaration:return p
        if p.startswith(prefix):
            child=prefix+p[len(prefix):].split('/',1)[0]
            return owners.get(child,child)
        if p.endswith(('.module','.method','.task')):return p
        parent=p if p in owners else dirname(p)
        while parent:
            if parent in owners:return owners[parent]
            parent=dirname(parent)
        return dirname(p) or p
    pairs=defaultdict(lambda:defaultdict(set))
    def record(a,b,kind):
        if not diagram_item(a) or not diagram_item(b):return
        if folder not in (a,b) and (local(a) or local(b)) and owner(a)!=owner(b):
            pairs[owner(a),owner(b)][a,b].add(kind)
    for a,b,k in c.execute("SELECT src,target,relation FROM links WHERE status='ready' AND relation IN ('import','external-import','asset','root-path','include','pin','file','program','artifact','uses','extends','interpreted-by')"):
        record(a,b,k)
    for a,b in c.execute("""SELECT DISTINCT f.file,g.file FROM calls s JOIN functions f ON f.id=s.caller
         JOIN functions g ON g.id=s.callee WHERE f.file!=g.file"""):
        record(a,b,'call')
    children={p:k for p,k in c.execute("SELECT path,kind FROM files WHERE substr(path,1,?)=? AND instr(substr(path,?),'/')=0",(len(prefix),prefix,len(prefix)+1)) if diagram_item(p)}
    for resource in owners:children.pop(resource,None)
    if declaration:children[declaration]='.'+declaration.rsplit('.',1)[-1]
    # Paths in excluded build caches have no indexed child to display.
    pairs={edge:sites for edge,sites in pairs.items()
           if all(not p.startswith(prefix) or p in children for p in edge)}
    # Pin manifests describe packaging, not execution.
    def pinned(sites):
        return all(kinds=={'pin'} for kinds in sites.values())
    loops=cycles([edge for edge,sites in pairs.items() if not pinned(sites)])
    paths=sorted(set(children)|{x for pair in pairs for x in pair})
    nodes=[]
    components=set(resources)
    for p in paths:
        inside=local(p)
        isdir=children.get(p)=='folder' if inside else bool(c.execute("SELECT 1 FROM files WHERE path=? AND kind='folder'",(p,)).fetchone())
        title=basename(p)+('/' if isdir else '')
        if p.endswith(('.module','.method','.task')):
            row=c.execute('SELECT info FROM files WHERE path=?',(p,)).fetchone()
            info=json.loads(row[0] or '{}') if row else {}
            if p in resources or info.get('isSchema'):
                components.add(p)
                title=info.get('title') or basename(p).rsplit('.',1)[0]
        nodes.append(dict(path=p,title=title,resource=resources.get(p),external=not inside,
                          folder=isdir,inside=inside,source=bool(c.execute('SELECT 1 FROM indexed_sources WHERE file=?',(p,)).fetchone())))
    nodes.sort(key=lambda n:n['inside'] or n['path'] not in components)
    edges=[[a,b,'pins' if pinned(sites) else 'crossing',loops.get((a,b),[]),len(sites)] for (a,b),sites in sorted(pairs.items())]
    return dict(scope=folder,folder=folder or '.',nodes=nodes,edges=edges),pairs

def lookup(c,scope,kind,query,offset,focus):
    """Search all indexed objects in scope, including isolated definitions."""
    prefix=scope+'/' if scope else ''
    q=query.strip().lower().rstrip('/')
    parts=[]
    if kind=='sources':
        parts.append("SELECT file path,'sources' category,file id,language title,1 source FROM indexed_sources WHERE substr(file,1,length(:prefix))=:prefix")
    if kind=='local':
        parts.append("SELECT file path,'functions' category,id,qualified title,1 source FROM functions WHERE file=:sourceFile")
    if kind in ('','components','folders','files'):
        parts.append("""SELECT path, CASE WHEN kind='folder' THEN 'folders'
             WHEN kind IN ('.task','.method','.module') AND (json_extract(info,'$.isSchema')=1 OR EXISTS
             (SELECT 1 FROM links WHERE src=path AND relation='resources')) THEN 'components'
             ELSE 'files' END category, path id, coalesce(json_extract(info,'$.title'),'') title,
             EXISTS(SELECT 1 FROM indexed_sources WHERE file=path) source
             FROM files WHERE substr(path,1,length(:prefix))=:prefix""")
    if kind in ('','functions'):
        parts.append("""SELECT file path,'functions' category,id,qualified title,1 source FROM functions
            WHERE substr(file,1,length(:prefix))=:prefix""")
    if not parts:return dict(items=[],more=False)
    sql=' UNION ALL '.join(parts)
    rows=c.execute(f"""SELECT *,count(*) OVER () FROM ({sql})
        WHERE (:kind IN ('','local') OR category=:kind)
          AND (instr(lower(id),:q) OR instr(lower(title),:q))
        ORDER BY CASE WHEN lower(title)=:q OR lower(path)=:q OR lower(path) LIKE '%/'||:q THEN 0
                   WHEN instr(lower(title),:q) THEN 1 WHEN category='functions' THEN 3 ELSE 2 END,
                   length(path),path,id LIMIT 60 OFFSET :offset""",
        dict(prefix=prefix,q=q,kind=kind,offset=offset,sourceFile=focus.split(':')[0])).fetchall()
    total=rows[0][-1] if rows else 0
    return dict(items=[row[:-1] for row in rows],total=total,more=offset+len(rows)<total)

def file_owners(c,files):
    resources=resource_folders(c)
    owners={}
    for file in files:
        parent=dirname(file)
        while parent and parent not in resources:parent=dirname(parent)
        if parent:owners[file]=resources[parent]
    return owners

def definitions(c,path,offset,lens=False):
    if lens:
        # Take the whole file so a boundary call beyond the first page is visible.
        rows=c.execute('SELECT id,qualified,line FROM functions WHERE file=? ORDER BY line,col',(path,)).fetchall()
        calls=c.execute('''SELECT a.id,a.qualified,a.file,b.id,b.qualified,b.file,min(s.line),count(*)
            FROM calls s JOIN functions a ON a.id=s.caller JOIN functions b ON b.id=s.callee
            WHERE a.file=? OR b.file=?
            GROUP BY a.id,b.id ORDER BY a.file,b.file,a.line,b.line''',(path,path)).fetchall()
        owners=file_owners(c,{row[i] for row in calls for i in (2,5)})
        return dict(definitions=rows,calls=calls,owners=owners)

    rows=c.execute("SELECT id,qualified,line FROM functions WHERE file=? ORDER BY line,col,id LIMIT 60 OFFSET ?",(path,offset)).fetchall()
    ids=[r[0] for r in rows]
    calls=[]
    if ids:
        marks=','.join('?'*len(ids))
        calls=c.execute(f"""SELECT a.id,a.qualified,a.file,b.id,b.qualified,b.file,min(s.line),count(*)
            FROM calls s JOIN functions a ON a.id=s.caller JOIN functions b ON b.id=s.callee
            WHERE s.caller IN ({marks}) OR s.callee IN ({marks})
            GROUP BY a.id,b.id ORDER BY a.file,b.file,a.line,b.line,a.id,b.id""",ids+ids).fetchall()
    return dict(definitions=rows,calls=calls)

