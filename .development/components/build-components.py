"""Compile through the same public module paths that the kernel serves."""
import argparse,json,os,subprocess,sys,tempfile
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parent))
from widget_registry import compile_registry
root=Path(__file__).resolve().parents[2]
os.chdir(root)
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--check',action='store_true',help='Build only inside .scratch')
args=parser.parse_args()
(root/'.scratch').mkdir(exist_ok=True)
with tempfile.TemporaryDirectory(dir=root/'.scratch') as tmp:
    view=Path(tmp)/'view'
    subprocess.run([sys.executable,'-IB','.development/components/source-view.py',str(view)],check=True)
    compile_registry(root,view)
    for source in (view/'components').rglob('*.jsx'):
        output=source.with_suffix('.js')
        if output.exists() and not output.read_text().startswith('// Generated from '):
            raise ValueError('Unmanaged sibling JS: '+str(source.relative_to(view)))
    node=['node','--import','./.development/components/component-loader.mjs']
    # Application build scripts require an explicit invocation. Never run code
    # discovered in user collections just because a folder contains a script.
    subprocess.run(node+['.development/frontend/build-frontend.mjs'],cwd=view,check=True)
    if not args.check:
        def output_path(public):
            name=public.removeprefix('components/')
            if name==public or '..' in Path(name).parts:raise ValueError(public)
            return root/('.'+name)
        manifest=json.loads((view/'components/module/generated/frontend-build.json').read_bytes())
        pending=[]
        for name in manifest['sources']:
            public=name[:-1]
            target=output_path(public)
            if not target.is_relative_to(root) or target.resolve()!=target:raise ValueError(public)
            source=target.with_suffix('.jsx')
            if source.read_bytes()!=(view/name).read_bytes():raise ValueError('Source changed: '+name)
            for suffix in ('','.map'):
                output=Path(str(target)+suffix)
                compiled=view/(public+suffix)
                if not compiled.is_file():raise FileNotFoundError(compiled)
                if output.is_symlink():raise ValueError(output)
                if output.exists() and output.read_bytes()==compiled.read_bytes():continue
                pending.append((compiled,output))
        for public in ('components/module/generated/widgets.json','components/module/generated/providers.json','components/module/generated/frontend-build.json'):
            target=output_path(public)
            if not target.resolve().is_relative_to(root) or target.is_symlink():raise ValueError(public)
            target.parent.mkdir(parents=True,exist_ok=True)
            pending.append((view/public,target))
        for compiled,output in pending:compiled.replace(output)
        print('Updated',len(pending),'frontend assets.')
