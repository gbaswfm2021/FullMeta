"""Build a disposable source tree at the public URLs consumed by browser modules."""
import sys,json,shutil,os
from pathlib import Path as P
root=P(__file__).resolve().parents[2]
os.chdir(root)
out=P(sys.argv[1]).absolute()
if out.resolve()!=out or not out.is_relative_to(root/'.scratch') or out.exists():raise ValueError('Use a new folder under .scratch')
out.mkdir(parents=True)
def copy(f,d):
 if f.is_symlink() or not f.is_file():return
 dest=out/d
 if not dest.resolve().is_relative_to(out):raise ValueError(d)
 dest.parent.mkdir(exist_ok=True,parents=True)
 shutil.copyfile(f,dest)
def tree(src,dest):
 for directory,dirs,names in os.walk(src):
  dirs[:]=[n for n in dirs if n not in {'target','node_modules','examples','docs','dist','specification'} and not n.startswith('.')]
  for name in names:
   f=P(directory)/name
   if f.suffix in {'.js','.mjs','.cjs','.jsx','.json','.wasm','.css','.html','.ts','.module','.method','.task','.svg'}:copy(f,P(dest)/f.relative_to(src))
def read(file):return json.loads(P(file).read_bytes())
for name in ['.development','tests']:tree(name,name)
(out/'package.json').write_text(json.dumps({'type':'module'}))
copy(P('loader.html'),'loader.html')
for f in [f for f in P('.').iterdir() if f.suffix in ('.module','.method','.task') and f.is_file()]:copy(f,f)
for doc in [f for f in root.iterdir() if f.suffix in ('.module','.method') and f.is_file()]:
 if doc.name.startswith('.'):continue
 folder='.'+doc.stem
 if P(folder).is_dir():
  tree(folder,folder)
  if any(key in read(doc) for key in ['x-fullmeta-exports','x-fullmeta-widgets','x-fullmeta-ui-editor','x-fullmeta-ui','x-fullmeta-runtime']):tree(folder,'components/'+doc.stem)
sys.path.insert(0,str(root/'.metadata'))
from metadata import module_origins
for key in read('.core/runtime-pins.json'):
 src=P(key)
 if src.is_absolute() or '..' in src.parts or not src.resolve().is_relative_to(root):raise ValueError(key)
 copy(src,src)
for doc,url in module_origins(root).items():
 if not url.startswith(('applications/','components/')):continue
 src=P(doc)
 if src.is_absolute() or '..' in src.parts or '..' in P(url).parts or not src.resolve().is_relative_to(root):raise ValueError(doc)
 if url.startswith('applications/') and src.stem==P(url).parent.name:tree(src.parent/('.'+src.stem),P(url).parent)
 copy(src,src)
 data=read(src)
 data.setdefault("x-fullmeta-schema",src.suffix[1:])
 dest=out/url
 dest.parent.mkdir(exist_ok=True,parents=True)
 dest.write_text(json.dumps(data))
for f in out.rglob('widgets.json'):
 if not (f.parent/'catalog.json').exists():shutil.copyfile(f,f.parent/'catalog.json')

# Distribution installs may omit package manifests. Reconstruct build-only
# metadata from the pinned lockfile strictly inside the disposable source view.
scripts=out/'.development'
lock=read(scripts/'package-lock.json')['packages']
(scripts/'package.json').write_text(json.dumps(lock['']))
modules=P('.development/node_modules')
if not modules.is_dir():raise FileNotFoundError('Missing frontend build dependencies')
shutil.copytree(modules,out/modules,symlinks=True)
for name,entry in {'acorn':'dist/acorn.js','acorn-jsx':'index.js','esbuild':'lib/main.js',
                   'typescript':'lib/typescript.js','react':'index.js','react-dom':'index.js','scheduler':'index.js'}.items():
 target=out/modules/name/'package.json'
 if not target.resolve().is_relative_to(out):raise ValueError(name)
 if not target.exists():
  target.write_text(json.dumps(dict(name=name,main=entry,version=lock['node_modules/'+name]['version'])))
# Standalone JSON contracts are checked in a disposable public URL tree.
# Project each self-interpreting definition at its declared schema URL there.
for doc in [f for f in root.iterdir() if f.suffix in ('.module','.method') and f.is_file()]:
 data=read(doc)
 if data.get('x-fullmeta-schema',doc.suffix[1:])==doc.stem and data.get('$schema') and data.get('$id'):
  target=out/'components'/doc.stem/(doc.stem+'.schema.json')
  target.parent.mkdir(exist_ok=True,parents=True)
  data['x-fullmeta-schema']=doc.stem
  target.write_text(json.dumps(data))
