"""Read a small, navigable neighborhood from the shared SQLite index."""
from pathlib import Path
import json,sqlite3,sys

root=Path(__file__).resolve().parents[1]
document,focus,search,relation=sys.argv[1:5]
level=sys.argv[5] if len(sys.argv)>5 else 'files'
offset=int(sys.argv[6]) if len(sys.argv)>6 and sys.argv[6].isdigit() else 0
db=root/'.fullmeta/metadata.db'
if db.resolve()!=db:raise ValueError('Linked database')
c=sqlite3.connect(db.as_uri()+'?mode=ro',uri=True)
c.execute('BEGIN')
def exists(path):
    return c.execute('SELECT 1 FROM files WHERE path=?',(path,)).fetchone()
if not document.endswith(('.module','.method','.task')) or not exists(document):raise ValueError('Unknown document')
scope=document.rpartition('/')[0]
prefix=scope+'/' if scope else ''
focus=focus or document
if level in ('query','factorization','size'):
    folder=scope if focus==document else '' if focus=='.' else focus
    if folder and folder!=scope and not c.execute("SELECT 1 FROM files WHERE kind='folder' AND path=?",(folder,)).fetchone():
        raise ValueError('Unknown folder')
    key=relation.removeprefix('declaration:').removeprefix('shared:') if relation.startswith('declaration:') else ''
if level=='size':
    sys.path.insert(0,str(root/'.metadata'))
    from code_size import measure
    print(json.dumps(measure(c,folder,key)))
    sys.exit()
if level=='factorization':
    sys.path.insert(0,str(root/'.metadata'))
    from factorization import report
    print(json.dumps(report(c,folder,key)))
    sys.exit()
if level=='query':
    sys.path.insert(0,str(root/'.metadata'))
    from query import query
    try:result=query(c,search,scope,offset,folder,key)
    except ValueError as exc:result={'error':str(exc)}
    print(json.dumps(result))
    sys.exit()
if level=='lookup':
    sys.path.insert(0,str(root/'.metadata'))
    from architecture import lookup
    print(json.dumps(lookup(c,scope,relation,search,offset,focus)))
    sys.exit()
if level=='architecture':
    sys.path.insert(0,str(root/'.metadata'))
    from architecture import architecture
    print(json.dumps(architecture(c,document,focus,relation,search)))
    sys.exit()
if level=='boundaries':
    sys.path.insert(0,str(root/'.metadata'))
    from boundaries import audit
    print(json.dumps(audit(c,document,focus)))
    sys.exit()
PAGE=100

def page_info(total, size=PAGE):
    return dict(offset=offset, size=size, total=total, more=offset+size<total)

def neighborhood(in_query,out_query):
    # One ordered stream: incoming relationships first, then outgoing.
    # Counts and pages use the same distinct/grouped queries and read transaction.
    queries=(in_query,out_query)
    totals=[c.execute('SELECT count(*) FROM ('+sql+')',args).fetchone()[0]
            for sql,args,order in queries]
    remaining=PAGE
    result=[]
    for start,(sql,args,order),total in zip((offset,max(0,offset-totals[0])),queries,totals):
        page=[]
        if remaining and start<total:
            page=c.execute(sql+' ORDER BY '+order+' LIMIT ? OFFSET ?',(*args,remaining,start)).fetchall()
        result.append(page)
        remaining-=len(page)
    return (*result,dict(incomingTotal=totals[0],outgoingTotal=totals[1],page=page_info(sum(totals))))

def function_graph():
    labels={}
    source=focus.split(':')[0]
    row=c.execute('SELECT language,warning FROM indexed_sources WHERE file=?',(source,)).fetchone()
    if not row:source=''
    active=c.execute('SELECT qualified FROM functions WHERE id=?',(focus,)).fetchone()
    incoming,outgoing=[],[]
    missing=0
    extra={}
    if active:
        labels[focus]=active[0]
        def adjacent(direction,other):
            return (f'''SELECT f.id,f.qualified,min(s.line),count(*)
               FROM calls s JOIN functions f ON f.id=s.{other} WHERE s.{direction}=?
               GROUP BY f.id''',(focus,),'f.qualified,f.id')
        before,after,extra=neighborhood(adjacent('callee','caller'),adjacent('caller','callee'))
        def describe(rows):
            labels.update((key,name) for key,name,line,n in rows)
            return [(key,'Line '+str(line)+(f' · {n} sites' if n>1 else '')) for key,name,line,n in rows]
        incoming,outgoing=describe(before),describe(after)
        missing=c.execute('SELECT count(*) FROM calls WHERE caller=? AND callee IS NULL',(focus,)).fetchone()[0]
    forward=[]
    if source and not active:
        aliases=json.loads(c.execute('SELECT imports FROM indexed_sources WHERE file=?',(source,)).fetchone()[0])
        modules=set(aliases.get('#stars',[]))|{v[0] for k,v in aliases.items() if k.startswith('#export:')}
        forward=sorted({p for d,p in c.execute("SELECT declared,target FROM links WHERE src=? AND relation='import' AND status='ready'",(source,)) if d in modules})
    rows=[]
    if not active and (search or not source):
        if search:
            where,args=('file=?',[source]) if source else ('substr(file,1,length(?))=?',[prefix,prefix])
            sql=f'''SELECT id,qualified FROM functions WHERE {where}
                AND (instr(lower(qualified),lower(?)) OR instr(lower(file),lower(?)))'''
            args.extend([search,search])
            order='file,line,col,id'
        else:
            sql='SELECT file,language FROM indexed_sources WHERE substr(file,1,length(?))=?'
            args=[prefix,prefix]
            order='file'
        total=c.execute('SELECT count(*) FROM ('+sql+')',args).fetchone()[0]
        extra['page']=page_info(total,60)
        rows=c.execute(sql+' ORDER BY '+order+' LIMIT 60 OFFSET ?',(*args,offset)).fetchall()
        labels.update(rows)
    if active and relation=='lens':
        sys.path.insert(0,str(root/'.metadata'))
        from architecture import file_owners
        # Include call-site evidence only for the function pairs on this page.
        keys=[key for key,_ in incoming+outgoing]
        calls=[]
        if keys:
            marks=','.join('?'*len(keys))
            calls=c.execute(f'''SELECT a.id,a.qualified,s.line,b.id,b.qualified
                FROM calls s JOIN functions a ON a.id=s.caller JOIN functions b ON b.id=s.callee
                WHERE (s.caller=? AND s.callee IN ({marks})) OR (s.callee=? AND s.caller IN ({marks}))
                ORDER BY a.id,s.line,s.col,b.id''',(focus,*keys,focus,*keys)).fetchall()
        extra.update(sites=calls,owners=file_owners(c,{r[i].split(':')[0] for r in calls for i in (0,3)}))
    if source and not active:
        sys.path.insert(0,str(root/'.metadata'))
        from architecture import definitions
        extra.update(definitions(c,source,offset,relation=="lens"))
        if not search:
            rows=extra['definitions']
            labels.update((key,name) for key,name,line in rows)
            if relation!='lens':
                total=c.execute('SELECT count(*) FROM functions WHERE file=?',(source,)).fetchone()[0]
                extra['page']=page_info(total,60)
    print(json.dumps(dict(**extra,scope=scope,forward=forward,source=source,language=row[0] if row else '',warning=row[1] if row else '',
          active=bool(active),labels=labels,incoming=incoming,outgoing=outgoing,missing=missing,
          matches=[r[0] for r in rows],more=extra.get("page",{}).get("more",False),relations=[])))

if level=='functions':
    function_graph()
    sys.exit()
if not exists(focus):raise ValueError('Unknown node')
components=level=='components'
allowed=" AND relation IN ('uses','extends','interpreted-by')" if components else ""
if level=='links':
    sys.path.insert(0,str(root/'.metadata'))
    from architecture import diagram_item
    c.create_function('diagram_item',1,diagram_item,deterministic=True)
    allowed=' AND diagram_item(src) AND diagram_item(target)'
folder=not components and c.execute("SELECT kind FROM files WHERE path=?",(focus,)).fetchone()==('folder',)
flow=[]
if folder and relation=='import':
    sys.path.insert(0,str(root/'.metadata'))
    from boundaries import folder_map
    flow=folder_map(c,focus)
def neighbors(left,right):
    if folder and relation=='import':
        base=focus+'/'
        return (f'''SELECT DISTINCT {right},substr({left},length(?)+1) FROM links
            WHERE relation='import' AND status='ready'
              AND substr({left},1,length(?))=? AND substr({right},1,length(?))!=?''',
              (base,base,base,base,base),'2,1')
    return (f'''SELECT DISTINCT {right},relation FROM links
      WHERE {left}=? {allowed} AND status='ready' AND {right} IS NOT NULL AND (?='' OR relation=?)''',
      (focus,relation,relation),f"relation='inside', relation,length({right}),{right}")
incoming,outgoing,counts=neighborhood(neighbors('target','src'),neighbors('src','target'))
relations=[r[0] for r in c.execute("SELECT DISTINCT relation FROM links WHERE status='ready'"+allowed+" ORDER BY relation")]
# File inspection only needs the selected neighborhood. Preserve the
# complete overview response for clients of the original graph API.
result=dict(flow=flow,folder=folder,focus=focus,scope=scope,relations=relations,
    indexed=level in ('files','links') and bool(c.execute('SELECT 1 FROM indexed_sources WHERE file=?',(focus,)).fetchone()),
    incoming=incoming,outgoing=outgoing,**counts)
result['more']=result['page']['more']
if level=='links':
    print(json.dumps(result))
    sys.exit()
# Search within this workspace. A dependency can lead outside the folder.
match_sql="""SELECT path FROM files WHERE (?=0 OR kind IN ('.task','.method','.module')) AND substr(path,1,length(?))=?
 AND instr(lower(path),lower(?))>0"""
args=(components,prefix,prefix,search)
match_count=c.execute('SELECT count(*) FROM ('+match_sql+')',args).fetchone()[0]
matches=c.execute(match_sql+" ORDER BY (kind IN ('.task','.method','.module')) DESC,length(path),path LIMIT 60 OFFSET ?",(*args,offset)).fetchall()
# Legacy overview clients can request every edge in stable order.
sql=f"""SELECT DISTINCT src,target,relation FROM links WHERE status='ready' {allowed}
 AND target IS NOT NULL AND src!=target AND (substr(src,1,length(?))=? OR substr(target,1,length(?))=?)
 AND ((?='' AND relation!='inside') OR relation=?)"""
args=(prefix,prefix,prefix,prefix,relation,relation)
nodes,edges=c.execute('WITH edges AS ('+sql+'''
 ) SELECT (SELECT count(*) FROM (SELECT src FROM edges UNION SELECT target FROM edges)),count(*) FROM edges''',args).fetchone()
overview=c.execute(sql+' ORDER BY src,target,relation LIMIT ? OFFSET ?',(*args,PAGE,offset)).fetchall()
result.update(overview=overview,total=nodes,overviewPage=page_info(edges),
              matches=[r[0] for r in matches],matchesPage=page_info(match_count,60))
print(json.dumps(result))
