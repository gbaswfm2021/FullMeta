"""Explicit, offline component maintenance. Run from the FullMeta root."""
import argparse,hashlib,json,os,re,sys
from pathlib import Path
root=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(root/'.metadata'))
import dependencies as deps

def relative(name):
    f=Path(name).absolute()
    if f.resolve()!=f or not f.is_relative_to(root) or not f.is_file():
        raise ValueError('Expected an existing regular file inside FullMeta')
    return f.relative_to(root).as_posix()

def approve(path):
    doc=json.loads(deps.read(path))
    names=list(doc['x-fullmeta-exports'].values())
    if 'default' not in doc['x-fullmeta-exports']:raise ValueError('No default export')
    if isinstance(names,str):names=[names]
    if not isinstance(names,list) or not names:raise ValueError('Invalid module list')
    pins=root/'.core/module-pins.json'
    table=json.loads(pins.read_text())
    for name in names:
        if not re.fullmatch(r'(?:[\w-]+/)*[\w.-]+\.js',name):raise ValueError('Invalid module path')
        source=relative(root/Path(path).parent/('.'+Path(path).stem)/name)
        table[source]=hashlib.sha256(deps.read(source)).hexdigest()
        print(source,table[source])
    tmp=pins.with_suffix('.json.new')
    with tmp.open('x') as f:json.dump(table,f,indent=2);f.write('\n')
    tmp.replace(pins)

def rust(path,manifest):
    import tomllib
    doc=json.loads(deps.read(path))
    key,_=deps.reference(doc.get('x-fullmeta-schema',Path(path).suffix[1:]))
    schema=deps.lookup(os.path.dirname(path),key,lambda p:(root/p).is_file())
    bindings,parents,_,docs=deps.resolve(path,[path,schema])
    packages={}
    for component in set(bindings.values()):
        inherited={}
        while component:
            for key,value in docs[component].get('x-fullmeta-native',{}).get('rust',{}).items():
                base=Path(component).parent/('.'+Path(component).stem)
                src=Path(relative(root/base/value/'Cargo.toml'))
                if not src.is_relative_to(base):raise ValueError('Invalid native path')
                if tomllib.loads((root/src).read_text())['package']['name']!=key:raise ValueError('Wrong package '+key)
                inherited.setdefault(key,src.parent)
            component=parents[component]
        for key,value in inherited.items():
            if packages.setdefault(key,value)!=value:raise ValueError('Ambiguous package '+key)
    file=root/relative(manifest)
    found=0
    for key,item in tomllib.loads(file.read_text())['dependencies'].items():
        if not isinstance(item,dict):continue
        name=item.get('package',key)
        if name not in packages:continue
        expected=root/packages[name]
        print(key,os.path.relpath(expected,file.parent))
        if (file.parent/item.get('path','')).resolve()!=expected:raise ValueError('Update Cargo path for '+key)
        found+=1
    if not found:raise ValueError('No declared shared packages used by manifest')

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('document')
    action=parser.add_mutually_exclusive_group(required=True)
    action.add_argument('--approve-js',action='store_true',help='Trust the listed JS files after manual review')
    action.add_argument('--check-rust',metavar='Cargo.toml')
    args=parser.parse_args()
    file=relative(args.document)
    if not file.endswith(('.method','.module')):parser.error('Expected a component')
    if args.approve_js:approve(file)
    else:rust(file,args.check_rust)
