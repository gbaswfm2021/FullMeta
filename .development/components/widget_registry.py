"""Compile UI declarations from installed components into the browser's asset namespace.
Only declared provider modules are eligible. Never execute discovered code.
"""
from pathlib import Path
import json, posixpath, os, tempfile


def compile_registry(root,view=None):
    def resource(path):
        return 'components/'+path[1:]
    widgets={}
    providers={}
    for doc in sorted([f for f in root.iterdir() if f.suffix in ('.module','.method') and f.is_file()]):
        if doc.is_symlink():raise ValueError('Linked component: '+doc.name)
        data=json.loads(doc.read_bytes())
        base='.'+doc.stem+'/'
        for entry in data.get('x-fullmeta-widgets',[]):
            key=entry['id']
            if key in widgets:raise ValueError('Duplicate widget '+key)
            target=base+entry['module']
            if Path(entry["module"]).is_absolute() or '..' in Path(entry['module']).parts or not (root/target).is_file():
                raise ValueError('Unregistered widget '+key+' from '+doc.name)
            widgets[key]={**entry,'module':posixpath.relpath(resource(target),'components/module/generated')}
        for entry in data.get('x-fullmeta-tools',[]):
            module=base+entry['module']
            if Path(entry["module"]).is_absolute() or not (root/module).is_file() or '..' in Path(module).parts:
                raise ValueError('Unregistered tool provider '+module)
            providers.setdefault(entry['widget'],[]).append('@fullmeta/'+module[1:])
    for key in providers:
        if key not in widgets:raise ValueError('Unknown tool host '+key)
    catalog={'$schema':'../annotations/fullmeta-ui-widget-catalog-1.schema.json','format':'fullmeta-widget-catalog/1',
             'id':'platform','label':'FullMeta shared widgets','widgets':list(widgets.values())}
    for path,value in [('components/module/generated/widgets.json',catalog),('components/module/generated/providers.json',providers)]:
        dest=view/path if view else root/('.'+path.removeprefix('components/'))
        if not dest.resolve().is_relative_to(view or root):raise ValueError(path)
        dest.parent.mkdir(parents=True,exist_ok=True)
        content=json.dumps(value,indent=2,ensure_ascii=False)+'\n'
        if dest.exists() and dest.read_text()==content:continue
        with tempfile.NamedTemporaryFile('w',dir=dest.parent,delete=False,encoding='utf-8') as f:
            f.write(content)
        os.chmod(f.name,0o644)
        os.replace(f.name,dest)


if __name__=='__main__':
    compile_registry(Path(__file__).resolve().parents[2])

