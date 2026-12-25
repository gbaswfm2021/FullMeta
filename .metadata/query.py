"""Read-only SQL over a public projection of one graph snapshot."""
import json
import sqlite3 as sql
import time
from boundaries import audit

PAGE = 100
TABLES = {'nodes', 'links', 'functions', 'calls', 'components', 'component_links', 'factorization', 'code_size'}
FUNCTIONS = set("""
    abs avg coalesce count dense_rank first_value glob group_concat hex ifnull
    instr lag last_value lead length like lower ltrim max min nullif rank
    replace round row_number rtrim sign substr substring sum total trim typeof upper
""".split())


def authorize(action, table, name, database, origin):
    if action in (sql.SQLITE_SELECT, sql.SQLITE_RECURSIVE):
        return sql.SQLITE_OK
    if action == sql.SQLITE_READ and (database == 'main' or (database is None and not name)) and table in TABLES:
        return sql.SQLITE_OK
    if action == sql.SQLITE_FUNCTION and name.lower() in FUNCTIONS:
        return sql.SQLITE_OK
    return sql.SQLITE_DENY


def project(index, db):
    # This connection never attaches the index. Copy only public columns.
    for table, fields, source in [
        ('nodes', 'path,kind,bytes,modified', 'files'),
        ('links', 'src AS source,relation,declared,target,status', 'links'),
        ('functions', 'id,file,name,qualified,line,col,end_line', 'functions'),
        ('calls', 'caller,line,col,expression,callee,status', 'calls')
    ]:
        rows = index.execute(f'SELECT {fields} FROM {source}')
        columns = ','.join(d[0] for d in rows.description)
        db.execute(f'CREATE TABLE {table}({columns})')
        db.executemany(f'INSERT INTO {table} VALUES({",".join("?" for d in rows.description)})', rows)
    db.execute('CREATE UNIQUE INDEX function_id ON functions(id)')
    db.execute('CREATE INDEX incoming ON calls(callee)')
    db.execute('CREATE INDEX outgoing ON calls(caller)')
    graph = audit(index, '', '')
    db.execute('CREATE TABLE components(path TEXT PRIMARY KEY)')
    db.executemany('INSERT INTO components VALUES(?)', ((p,) for p in graph['matches']))
    db.execute('CREATE TABLE component_links(source_component,target_component,source,target,relation,state,circular)')
    db.executemany('INSERT INTO component_links VALUES(?,?,?,?,?,?,?)', (
        (r['src'], r['dst'], a, b, kind, r['state'], int(bool(r['cycle'])))
        for r in graph['rows'] for a,b,kind in r['sites']
    ))


def query(index, search, scope, offset, folder=None, key=''):
    statement = json.loads(search) if search.startswith('"') else search
    if not statement.strip():
        raise ValueError('Enter a SELECT statement.')
    db = sql.connect(':memory:')
    try:
        db.execute('PRAGMA trusted_schema=OFF')
        db.execute('PRAGMA temp_store=MEMORY')
        project(index, db)
        if 'code_size' in statement.lower():
            from code_size import measure
            data=measure(index,scope if folder is None else folder,key)
            db.execute('CREATE TABLE code_size(path,component,lines,nonblank,bytes)')
            db.executemany('INSERT INTO code_size VALUES(:path,:component,:lines,:nonblank,:bytes)',data['rows'])
        if 'factorization' in statement.lower():
            from factorization import report
            data=report(index,scope if folder is None else folder,key)
            db.execute('CREATE TABLE factorization(category,source,target,reason)')
            db.executemany('INSERT INTO factorization VALUES(?,?,?,?)', (
                (r['category'],r['source'],other,r['reason'])
                for r in data['rows'] for other in r['sites'] or [None]))
        db.commit()
        db.execute('PRAGMA hard_heap_limit=268435456')
        db.execute('PRAGMA query_only=ON')
        for key, limit in [('ATTACHED',0), ('COLUMN',48), ('SQL_LENGTH',2048),
                           ('EXPR_DEPTH',60), ('LENGTH',262144), ('VARIABLE_NUMBER',8),
                           ('COMPOUND_SELECT',10), ('LIKE_PATTERN_LENGTH',512)]:
            db.setlimit(getattr(sql, 'SQLITE_LIMIT_'+key), limit)
        db.set_authorizer(authorize)
        deadline = time.monotonic() + 3
        db.set_progress_handler(lambda: time.monotonic() > deadline, 2000)
        rows = db.execute(statement, {'scope':scope, 'prefix':scope+'/' if scope else ''})
        page = []
        total = size = 0
        for total, row in enumerate(rows, 1):
            if offset < total <= offset+PAGE:
                size += len(json.dumps(row))
                if size > 2000000:
                    raise ValueError('Result page too large. Select fewer or shorter columns.')
                page.append(row)
            if total % 1000 == 0 and time.monotonic() > deadline:
                raise ValueError('Time limit reached. Narrow the query.')
        return dict(columns=[d[0] for d in rows.description], rows=page,
                    offset=offset, total=total, size=PAGE)
    except (sql.Error, MemoryError, TypeError) as ex:
        raise ValueError('Query interrupted. Narrow the query.' if str(ex)=='interrupted'
                         else str(ex) or 'Query exceeds available memory.') from ex
    finally:
        db.close()
