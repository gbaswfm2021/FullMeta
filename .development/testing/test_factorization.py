"""Run with python3 -IB .development/testing/test_factorization.py."""
import json
from pathlib import Path
import sqlite3
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]/'.metadata'))
import call_index
import metadata
from factorization import report
from declarations import projection

class Factorization(unittest.TestCase):
    def test_new_declaration(self):
        c=sqlite3.connect(':memory:')
        self.addCleanup(c.close)
        c.executescript(metadata.SCHEMA)
        key='x-fullmeta-example-processors'
        spec=metadata.declarations({key:[{'id':name,'module':name+'.js'} for name in ['a','b']]})
        def file(p,kind,info=None):
            c.execute('INSERT INTO files(path,kind,info) VALUES(?,?,?)',(p,kind,json.dumps(info or {})))
        file('unit.module','.module',{'declarations':spec})
        file('.unit','folder')
        for path in ['.unit/a.js','.unit/b.js','.unit/helper.js']:
            file(path,'.js')
            c.execute("INSERT INTO indexed_sources(file,imports) VALUES(?,'{}')",(path,))
        for name in ('a','b'):
            c.execute("INSERT INTO links VALUES(?,'import','./helper.js','.unit/helper.js','ready')",('.unit/'+name+'.js',))
        findings=report(c,'',key)['rows']
        shared=[x for x in findings if x['category']=='Shared']
        self.assertEqual(len(shared),1)
        self.assertEqual(shared[0]['sites'],['.unit/a.js','.unit/b.js'])
        self.assertFalse(report(c,'','x-fullmeta-absent')['rows'])
        c.execute("INSERT INTO links VALUES('.unit/helper.js','import','./end.js','.unit/end.js','ready')")
        spec[key]['entries'].append(['end','end.js'])
        file('.unit/end.js','.js')
        c.execute("UPDATE files SET info=? WHERE path='unit.module'",(json.dumps({'declarations':spec}),))
        self.assertFalse(projection(c,'',key,True)['overview']['cycles'])
        c.execute("INSERT INTO links VALUES('.unit/end.js','import','./a.js','.unit/a.js','ready')")
        self.assertTrue(projection(c,'',key,True)['overview']['cycles'])
        c.execute("DELETE FROM links WHERE src='.unit/end.js'")
        c.execute("DELETE FROM links WHERE src='.unit/b.js'")
        self.assertFalse(any(x['category']=='Shared' for x in report(c,'',key)['rows']))

    def test_public_call_and_direct_import(self):
        c=sqlite3.connect(':memory:')
        self.addCleanup(c.close)
        c.executescript(metadata.SCHEMA)
        key='x-fullmeta-sample'
        for component in ('consumer','provider'):
            doc=metadata.declarations({key:[{'id':component,'module':'api.js'}]})
            c.execute("INSERT INTO files(path,kind,info) VALUES(?,'.module',?)",
                      (component+'.module',json.dumps({'declarations':doc})))
            c.execute("INSERT INTO files(path,kind) VALUES(?,'folder')",('.'+component,))
        a,b,helper='.consumer/api.js','.provider/api.js','.provider/helper.js'
        for path in (a,b,helper):
            c.execute("INSERT INTO files(path,kind) VALUES(?,'.js')",(path,))
            aliases={'work':['../.provider/api.js','work']} if path==a else {}
            c.execute("INSERT INTO indexed_sources(file,imports) VALUES(?,?)",(path,json.dumps(aliases)))
        c.executemany("INSERT INTO links VALUES(?,'import',?,?,'ready')",
                      [(a,'../.provider/api.js',b),(b,'./helper.js',helper)])
        c.executemany('INSERT INTO functions(id,file) VALUES(?,?)',[('caller',a),('callee',helper)])
        c.execute("INSERT INTO calls(caller,callee,expression) VALUES('caller','callee','work')")
        def kinds():
            return {r['category'] for r in report(c,'',key)['rows']}
        self.assertIn('Via entry',kinds())
        self.assertFalse({'Shared','Boundary'} & kinds())
        self.assertEqual(report(c,'',key)['boundaryLinks'],[])
        c.execute("INSERT INTO links VALUES(?,'import','../.provider/helper.js',?,'ready')",(a,helper))
        self.assertTrue({'Shared','Boundary','Via entry'} <= kinds())
        self.assertEqual(report(c,'',key)['boundaryLinks'],[['consumer.module','provider.module',[[a,helper]]]])
        self.assertEqual(c.execute('SELECT callee FROM calls').fetchone()[0],'callee')

    def test_normalized_blocks(self):
        for lang,head in [('javascript','function example()'),('python','def example():'),('rust','fn example()')]:
            with self.subTest(language=lang):
                parser=call_index.parsers()[lang]
                def shapes(name):
                    body=''.join('    '+name+'("private-value-'+str(i)+'");\n' for i in range(12))
                    src=head+('\n'+body if lang=='python' else '{\n'+body+'}')
                    parts=list(call_index.patterns('x',parser.parse(src.encode())))
                    self.assertNotIn('private-value',str(parts))
                    return [r[3] for r in parts if r[2]=='block']
                self.assertTrue(shapes('first'))
                self.assertEqual(shapes('first'),shapes('second'))

if __name__=='__main__':
    unittest.main()
