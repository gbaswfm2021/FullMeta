"""Run the development FEM contact tests without installing a production scenario."""
import json,os,shutil,subprocess,tempfile
from pathlib import Path
crate=Path(__file__).resolve().parents[1]
app=crate.parent
root=next(p for p in app.parents if (p/'module.module').is_file())
schema=app.with_name(app.name[1:]+'.method')
bundle=Path(os.environ.get('FULLMETA_STAGE_DIR',app/'.runtime/linux/release'))
with tempfile.TemporaryDirectory(dir=root/'.scratch') as tmp:
    base=Path(tmp)
    for path in [schema,root/'module.module',root/'.core/runtime-pins.json',root/'method.method']:
        target=base/path.relative_to(root)
        target.parent.mkdir(parents=True,exist_ok=True)
        shutil.copyfile(path,target)
    source=crate/'src/scenarios'
    dest=base/source.relative_to(root)
    shutil.copytree(source,dest)
    registry=dest/'registry.json'
    index=json.loads(registry.read_bytes())
    fixture=crate/'tests/fixtures/finitestrain3d.json'
    profile=json.loads(fixture.read_bytes())['id']
    if not any(item['id']==profile for item in index['packages']):
        shutil.copyfile(fixture,dest/fixture.name)
        index['packages'].append({'id':profile,'file':fixture.name,'default':False})
        registry.write_text(json.dumps(index))
    env=dict(os.environ,FULLMETA_ROOT=tmp,FULLMETA_MODEL_SCHEMA_FILE=str(base/schema.relative_to(root)),TMPDIR=tmp)
    if os.name=='posix':
        for key in ['core','model','operation_contracts']:
            env.setdefault('FULLMETA_'+key.upper()+'_DLL',str(bundle/('libfullmeta_'+key+'.so')))
    subprocess.run(['cargo','test','--locked','--offline','--manifest-path',str(crate/'Cargo.toml'),'--bin','fullmeta-fem','--','finite_strain_scenario_tests','contact_execution_tests','contact_solid_pipeline_p2','nonlinear_solid_execution','nonlinear_solid_model'],env=env,check=True)
