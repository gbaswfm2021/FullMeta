"""Current physical source sizes from one read-only index snapshot."""
import json
from collections import defaultdict
from posixpath import join, normpath
from declarations import documents, paired_folders, projection, resource_owner, include_helpers
from metadata import SOURCE

def measure(c,folder='',key=''):
    pairs=paired_folders(c)
    def owner(p):return resource_owner(p,pairs)
    files={p:(size,json.loads(info or '{}').get('size'))
           for p,kind,size,info in c.execute('SELECT path,kind,bytes,info FROM files ORDER BY path')
           if kind in SOURCE}
    def authored(p):
        # Only replace a generated output if the authoring file is present.
        if p.endswith('.js') and (files[p][1] or {}).get('generated') and p+'x' in files:
            return p+'x'
        return p
    if key:
        docs=documents(c)
        declared={normpath(join(base,rel)) for base,doc in pairs.items()
                  for spec in docs.get(doc,{}).get('declarations',{}).values()
                  for _,rel in spec['entries']}
        view=projection(c,folder,key,True)
        paths={n['path'] for n in view['nodes'] if n['inside'] and n['path'] in files}
        imports=defaultdict(dict)
        for src,dst in c.execute("SELECT src,target FROM links WHERE relation IN ('import','include') AND status='ready'"):
            if dst in files:imports[src][dst]=dst
        include_helpers(paths,imports,declared,owner)
    else:
        paths={p for p in files if not folder or p.startswith(folder+'/')}
    rows=[]
    skipped=[]
    for p in sorted({authored(p) for p in paths}):
        size,counts=files[p]
        if counts is None:
            skipped.append(p)
            continue
        rows.append(dict(path=p,component=owner(p) or '',lines=counts['lines'],
                         nonblank=counts['nonblank'],bytes=size))
    totals={k:sum(r[k] for r in rows) for k in ('lines','nonblank','bytes')}
    return dict(scope=folder,declaration=key,files=len(rows),rows=rows,skipped=skipped,**totals)
