"""Exercise code measurement with an isolated index and an arbitrary declaration."""
import json
from pathlib import Path
import sqlite3,sys,unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'.metadata'))
import metadata
from code_size import measure

class CodeSize(unittest.TestCase):
    def setUp(self):
        self.db=sqlite3.connect(':memory:')
        self.addCleanup(self.db.close)
        self.db.executescript(metadata.SCHEMA)
        def file(path,kind,info,size=0):
            self.db.execute('INSERT INTO files(path,kind,info,bytes) VALUES(?,?,?,?)',
                            (path,kind,json.dumps(info),size))
        key='x-fullmeta-operators'
        self.key=key
        spec=metadata.declarations({key:[{'module':p+'.js','id':p} for p in ('a','b')]})
        file('demo.module','.module',{'declarations':spec})
        file('.demo','folder',{})
        for name,raw in [('a.js',b'// Generated from a.jsx\nrender();'),
                         ('a.jsx',b'// header\r\n   \r\nrender();'),('b.js',b'run();'),
                         ('helper.js',b'go();\n'),('empty.py',b''),('other.css',b'body{}')]:
            file('.demo/'+name,Path(name).suffix,{'size':metadata.source_size(raw)},len(raw))
        for name in ('a','b'):
            self.db.execute("INSERT INTO links VALUES(?,'import','./helper.js','.demo/helper.js','ready')",('.demo/'+name+'.js',))
        file('outside.rs','.rs',{'size':metadata.source_size(b'fn test(){}')},11)

    def test_folder(self):
        result=measure(self.db,'.demo')
        self.assertEqual((result['files'],result['lines'],result['nonblank']),(5,6,5))
        self.assertTrue(all(x['component']=='demo.module' for x in result['rows']))
        self.assertEqual(measure(self.db)['files'],6)

    def test_declaration(self):
        result=measure(self.db,'',self.key)
        self.assertEqual([x['path'] for x in result['rows']],['.demo/a.jsx','.demo/b.js','.demo/helper.js'])
        self.assertEqual((result['lines'],result['nonblank']),(5,4))
        self.assertEqual(result['bytes'],len(b'// header\r\n   \r\nrender();run();go();\n'))
        self.assertEqual(measure(self.db,'','x-fullmeta-unknown')['files'],0)

if __name__=='__main__':
    unittest.main()
