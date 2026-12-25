"""Static call index. Never import or execute the source being analyzed."""
import ast
import hashlib
import json
import re
import sys
from collections import defaultdict
from pathlib import Path, PurePosixPath as PathKey
from posixpath import dirname, join, normpath

LANG = {'.rs':'rust', '.py':'python', **dict.fromkeys(('.js','.jsx','.mjs','.cjs'),'javascript')}
SCHEMA = """
CREATE TABLE IF NOT EXISTS source_patterns(file TEXT, line INTEGER, kind TEXT, fingerprint TEXT, label TEXT);
CREATE INDEX IF NOT EXISTS pattern_file ON source_patterns(file);
CREATE TABLE IF NOT EXISTS call_version(stamp TEXT);
CREATE TABLE IF NOT EXISTS indexed_sources(file TEXT PRIMARY KEY, digest TEXT, language TEXT, imports TEXT, warning TEXT);
CREATE TABLE IF NOT EXISTS functions(id TEXT PRIMARY KEY, file TEXT, name TEXT, qualified TEXT, line INTEGER, col INTEGER, end_line INTEGER);
CREATE INDEX IF NOT EXISTS functions_file ON functions(file,line);
CREATE INDEX IF NOT EXISTS functions_name ON functions(name);
CREATE TABLE IF NOT EXISTS calls(caller TEXT, line INTEGER, col INTEGER, expression TEXT, callee TEXT, status TEXT);
CREATE INDEX IF NOT EXISTS by_caller ON calls(caller);
CREATE INDEX IF NOT EXISTS by_callee ON calls(callee);
"""
def parsers():
    sys.path.insert(0,str(Path(__file__).resolve().parent/'.runtime/parsers'))
    from tree_sitter import Language, Parser
    return {lang:Parser(Language(__import__('tree_sitter_'+lang).language())) for lang in set(LANG.values())}

def field(n,k):
    return n.child_by_field_name(k) if n else None

def text(n):
    return n.text.decode('utf8','replace') if n else ''

def rust_use(node, prefix=''):
    if node.type=='scoped_use_list':
        yield from rust_use(field(node,'list'),prefix+text(field(node,'path'))+'::')
    elif node.type=='use_list':
        for child in node.named_children:
            yield from rust_use(child,prefix)
    else:
        item=prefix+text(field(node,'path') or node)
        yield text(field(node,'alias')) or item.split('::')[-1], [item,'']

def imports(node):
    if node.type=='import_statement' and field(node,'source'):
        source=text(field(node,'source'))[1:-1]
        for clause in node.named_children:
            if clause.type!='import_clause':continue
            for part in clause.named_children:
                if part.type=='named_imports':
                    for item in part.named_children:
                        name=text(field(item,'name'))
                        yield text(field(item,'alias')) or name,[source,name]
                elif part.type=='namespace_import':
                    yield text(part.named_children[-1]),[source,'']
                else:yield text(part),[source,'default']
    elif node.type=='use_declaration':
        arg=field(node,'argument')
        if arg:yield from rust_use(arg)
    else:
        try:stmt=ast.parse(text(node)).body[0]
        except (SyntaxError,IndexError):return
        for item in getattr(stmt,'names',[]):
            if isinstance(stmt,ast.ImportFrom):
                yield item.asname or item.name,['.'*stmt.level+(stmt.module or ''),item.name]
            else:
                base=item.name.split('.')[0]
                yield item.asname or base,[item.name if item.asname else base,'']

def extract(path, source, parser, tree=None):
    root=(tree or parser.parse(source)).root_node
    defs,sites,aliases=[],[],{}
    def visit(n,scope='',caller=None,shadow=()):
        typ=n.type
        if typ=='mod_item' and not field(n,'body'):
            previous=n.prev_named_sibling
            while previous and previous.type=='attribute_item':
                match=re.fullmatch(r'#\[\s*path\s*=\s*"([^"]+)"\s*\]',text(previous))
                if match:aliases['#module:'+text(field(n,'name'))]=normpath(join(dirname(path),match[1]))
                previous=previous.prev_named_sibling
        if typ=='export_statement' and field(n,'source'):
            module=text(field(n,'source'))[1:-1]
            for child in n.named_children:
                if child.type=='export_clause':
                    for item in child.named_children:
                        name=text(field(item,'name'))
                        aliases['#export:'+(text(field(item,'alias')) or name)]=[module,name]
            if re.match(r'export\s*\*\s*from',text(n)):
                aliases.setdefault('#stars',[]).append(module)
            return
        if typ in ('import_statement','import_from_statement','use_declaration'):
            if not caller:
                for key,val in imports(n):
                    aliases[key]=val if aliases.get(key,val)==val else None
            return
        if typ in ('class_definition','class_declaration','class','impl_item','trait_item','mod_item'):
            name=text(field(n,'name') or field(n,'type')).split('<')[0]
            if name:scope+=name+'.'
            caller=None
        if typ in ('function_item','function_definition','function_declaration','method_definition',
                   'arrow_function','function_expression','generator_function','generator_function_declaration','lambda','closure_expression'):
            parent=n.parent
            name=text(field(n,'name'))
            if parent.type in ('variable_declarator','pair','field_definition','assignment_expression','let_declaration','assignment'):
                name=text(field(parent,'name') or field(parent,'key') or field(parent,'property') or field(parent,'left') or field(parent,'pattern')) or name
            if not name and parent.type=='export_statement':name='default'
            if not re.fullmatch(r'[\w$]+',name):return
            line,col=n.start_point
            caller=f'{path}:{line+1}:{col+1}'
            defs.append((caller,path,name,scope+name,line+1,col+1,n.end_point.row+1))
            scope+=name+'.'
            params=text(field(n,'parameters') or field(n,'parameter'))
            shadow=set(shadow)|set(re.findall(r'[\w$]+',params)) - {'self','cls','this','Self'}
            if parent.type=='export_statement' and text(parent).startswith('export default'):
                aliases['#default']=['',name]
        if typ in ('call_expression','call') and (caller or (not scope and root.type in ('program','module'))):
            target=field(n,'function')
            if target and target.type=='generic_function':target=field(target,'function')
            expr=text(target) if target and target.end_byte-target.start_byte<256 else ''
            expr=expr.replace('?.','.').replace('::','.')
            if re.fullmatch(r'[\w$]+(?:\.[\w$]+)*',expr):
                line,col=n.start_point
                status='shadowed' if expr.split('.')[0] in shadow else 'pending'
                sites.append((caller or path+':module',line+1,col+1,expr,None,status))
        for child in n.named_children:visit(child,scope,caller,shadow)
    visit(root)
    if any(site[0]==path+':module' for site in sites):
        defs.append((path+':module',path,'<module>','Module initialization',1,1,root.end_point.row+1))
    return defs,sites,aliases,('Partial parse' if root.has_error else '')

def resolve(c):
    sources={p:json.loads(a) for p,a in c.execute('SELECT file,imports FROM indexed_sources')}
    links={(p,s):t for p,s,t in c.execute("SELECT src,declared,target FROM links WHERE relation='import' AND status='ready'")}
    names=defaultdict(list)
    for key,path,qual in c.execute('SELECT id,file,qualified FROM functions'):
        names[path,qual].append(key)

    def module(path,mod,lang):
        if lang=='javascript':
            if (path,mod) in links:return [links[path,mod]]
            if not mod.startswith('.'):return []
            base=normpath(join(dirname(path),mod))
            options=[base]+[base+x for x in ('.js','.mjs','.jsx','.cjs','/index.js')]
        elif lang=='python':
            count=len(mod)-len(mod.lstrip('.'))
            part=mod[count:].replace('.','/')
            folder=dirname(path)
            for _ in range(count-1):folder=dirname(folder)
            bases=[join(folder,part)]
            if not count:bases.append(part)
            options=[p+ext for p in bases for ext in ('.py','/__init__.py')]
        else:
            bits=mod.split('.')
            folder=PathKey(path).parent
            if bits[0]=='crate':
                bits.pop(0)
                folder=next((d for d in (folder,*folder.parents) if d.name=='src'),folder)
            else:
                if PathKey(path).stem not in ('main','lib','mod'):folder/=PathKey(path).stem
                if bits and bits[0]=='self':bits.pop(0)
                while bits and bits[0]=='super':bits.pop(0);folder=folder.parent
            base=str(folder.joinpath(*bits))
            options=[base+'.rs',base+'/mod.rs']
            if not bits:options.extend([base+'/lib.rs',base+'/main.rs'])
        return {p for p in options if p in sources}

    def exported(path,name,seen):
        if (path,name) in seen or len(seen)>80:return set()
        seen.add((path,name))
        aliases=sources.get(path,{})
        if name=='default':name=aliases.get('#default',['','default'])[1]
        direct=names.get((path,name))
        if direct:return set(direct)
        redirect=aliases.get('#export:'+name)
        routes=[redirect] if redirect else [(m,name) for m in aliases.get('#stars',[]) if name!='default']
        hits=set()
        for mod,symbol in routes:
            for dest in module(path,mod,'javascript'):
                hits.update(exported(dest,symbol,seen))
        return hits

    def candidates(path,qual,expr):
        lang=LANG[PathKey(path).suffix]
        first,*rest=expr.split('.')
        scope=qual.split('.')[:-1]
        if first in ('self','Self','cls','this') and scope:
            return names.get((path,'.'.join(scope+rest)),[])
        for i in range(len(scope)+1,-1,-1):
            match=names.get((path,'.'.join(scope[:i]+[expr])))
            if match:return match
        alias=sources[path].get(first)
        if lang=='rust':
            parts=alias[0].split('::')+rest if alias else [first]+rest
            if len(parts)<2:return []
            mapped=sources[path].get('#module:'+parts[0])
            if mapped:return names.get((mapped,'.'.join(parts[1:])),[])
            choices=[('.'.join(parts[:-1]),parts[-1])]
            if len(parts)>2:choices.append(('.'.join(parts[:-2]),'.'.join(parts[-2:])))
        elif alias:
            mod,name=alias
            choices=[(mod,'.'.join(([name] if name else [])+rest))]
            if lang=='python' and name and rest:
                choices.append((mod+('' if mod.endswith('.') else '.')+name,'.'.join(rest)))
        else:return []
        hits=set()
        for mod,name in choices:
            for dest in module(path,mod,lang):
                hits.update(exported(dest,name,set()))
        return list(hits)

    def resolved():
        for row,path,qual,expr,prior,state in c.execute("""SELECT calls.rowid,file,qualified,expression,callee,status
             FROM calls JOIN functions ON caller=id WHERE status!='shadowed'"""):
            hits=candidates(path,qual,expr)
            dest=hits[0] if len(hits)==1 else None
            status='resolved' if dest else 'ambiguous' if hits else 'unresolved'
            if (dest,status)!=(prior,state):yield dest,status,row
    c.executemany('UPDATE calls SET callee=?,status=? WHERE rowid=?',list(resolved()))

# Fingerprint syntax, not source text. Ignore names of local identifiers;
# preserve member names, operators and control flow. Never store literals.
def patterns(path,tree):
    root=tree.root_node
    stack=[root]
    seen=set()
    while stack:
        n=stack.pop()
        stack.extend(reversed(n.named_children))
        if n.type in ('call_expression','call'):
            fn=field(n,'function')
            args=field(n,'arguments')
            if not fn or not args or not args.named_child_count:continue
            first=args.named_children[0]
            if first.type not in ('string','string_literal') or first.end_byte-first.start_byte>100:continue
            name=text(field(fn,'property') or field(fn,'attribute') or field(fn,'field') or fn)
            if not re.fullmatch(r'[\w$]+',name):continue
            key=hashlib.sha256((name+'\0'+text(first)[1:-1]).encode()).hexdigest()
            if key not in seen:
                seen.add(key)
                yield path,n.start_point.row+1,'operation',key,name
        if n.type not in ('statement_block','block') or n.end_byte-n.start_byte<120:continue
        tokens=[]
        todo=[n]
        while todo:
            t=todo.pop()
            if 'comment' in t.type:continue
            if t.type in ('string','string_literal','template_string','number','integer_literal'):
                tokens.append(t.type)
            elif t.child_count:todo.extend(reversed(t.children))
            elif t.type in ('property_identifier','field_identifier'):tokens.append(text(t))
            else:tokens.append(t.type)
        if len(tokens)>=40:
            yield path,n.start_point.row+1,'block',hashlib.sha256(' '.join(tokens).encode()).hexdigest(),str(len(tokens))

def update(c,root,rebuild=False):
    stamp=hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
    redirects=hashlib.sha256()
    for link in c.execute("SELECT src,declared,target FROM links WHERE relation='import' AND status='ready' ORDER BY src,declared"):
        redirects.update(repr(link).encode())
    routing=redirects.hexdigest()
    reroute=not c.execute("SELECT 1 FROM call_version WHERE stamp=?",(routing,)).fetchone()
    rebuild=rebuild or not c.execute("SELECT 1 FROM call_version WHERE stamp=?",(stamp,)).fetchone()
    old=dict(c.execute('SELECT file,digest FROM indexed_sources'))
    current={p:(kind,d) for p,kind,d in c.execute('SELECT path,kind,digest FROM files WHERE digest IS NOT NULL') if kind in LANG}
    changed={p for p,(_,d) in current.items() if rebuild or old.get(p)!=d}
    removed=old.keys()-current.keys()
    if not changed and not removed and not reroute:return
    try: engines=parsers() if changed else {}
    except ImportError as exc:
        print('Function parsers unavailable:',exc,file=sys.stderr)
        engines={}
    for p in changed|removed:
        c.execute('DELETE FROM calls WHERE caller IN (SELECT id FROM functions WHERE file=?)',(p,))
        c.execute('DELETE FROM functions WHERE file=?',(p,))
        c.execute('DELETE FROM source_patterns WHERE file=?',(p,))
        c.execute('DELETE FROM indexed_sources WHERE file=?',(p,))
    for p in sorted(changed):
        kind,d=current[p]
        if not engines:continue
        try:
            source=(root/p).read_bytes()
            if hashlib.sha256(source).hexdigest()!=d:continue
            parser=engines[LANG[kind]]
            tree=parser.parse(source)
            defs,sites,aliases,warning=extract(p,source,parser,tree)
            c.executemany('INSERT INTO source_patterns VALUES(?,?,?,?,?)',patterns(p,tree))
        except (OSError,RecursionError,ValueError,AttributeError) as exc:
            defs,sites,aliases,warning=[],[],{},str(exc)
        c.execute('INSERT INTO indexed_sources VALUES(?,?,?,?,?)',(p,d,LANG[kind],json.dumps(aliases),warning))
        c.executemany('INSERT INTO functions VALUES(?,?,?,?,?,?,?)',defs)
        c.executemany('INSERT INTO calls VALUES(?,?,?,?,?,?)',sites)
    resolve(c)
    if rebuild or reroute:
        c.execute('DELETE FROM call_version')
        c.execute('INSERT INTO call_version VALUES(?)',(routing,))
        c.execute('INSERT INTO call_version VALUES(?)',(stamp,))

