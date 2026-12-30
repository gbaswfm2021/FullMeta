"""Read-only smoke test against a local FullMeta portable kernel."""
import json
from pathlib import Path
import sys
from urllib.request import build_opener, ProxyHandler

base = 'http://127.0.0.1:' + str(int(sys.argv[1])) + '/'
client = build_opener(ProxyHandler({}))
root = Path(__file__).resolve().parents[1]

def get(route):
    with client.open(base + route, timeout=15) as r:
        return r.headers.get_content_type(), r.read()

assert get('loader.html')[0] == 'text/html'
assert 'javascript' in get('components/module/runtime/loader.js')[0]
errors = []
files = [root/'package.js',root/'schema-documents.js',root/'optical-editor.js']
for folder in ['js','scalar','acoustic','ui','rcwa-rust/src/scenarios']:
    files.extend(p for p in (root/folder).rglob('*') if p.suffix in {'.js','.mjs','.json'}
                 and '.test.' not in p.name and p.name != 'demo.mjs')
for p in sorted(files):
    route = 'applications/rcwa/' + p.relative_to(root).as_posix()
    try:
        mime, body = get(route)
        if p.suffix == '.json':
            assert json.loads(body) == json.loads(p.read_bytes())
        else:
            assert 'javascript' in mime and body == p.read_bytes(), (mime,len(body),p.stat().st_size)
    except Exception as e:
        errors.append((route,str(e)))
print('Files checked',len(files),'issues',len(errors),errors[:5])
listing = get('api/workspace/files?folder=collections/research/.rcwa/scalar/scenarios&extensions=*&showHidden=1&offset=0')
names = {f['name'] for f in json.loads(listing[1])['files']}
assert {'maxwell.json','fluid.json'} <= names
print('Scenario discovery OK')
assert not errors
