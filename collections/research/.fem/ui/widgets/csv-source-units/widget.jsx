import React from '@fullmeta/module/shared/react/react-runtime.js';
import {mountReactComponent} from '@fullmeta/module/shared/react/mount.js';

/** Changes the existing source object through the standard settings draft. */
function DatasetSource(props){
  const {label='Source',value={},path=[],schema={},ui={},context={},onCommand,disabled=false}={...props,...props.view};
  const studies=ui.studies||[], current=value?.type==='study'?'study:'+value.studyId:'file';
  const [filePath,setFilePath]=React.useState(value?.type==='file'?value.path||'':'');
  React.useEffect(()=>{if(value?.type==='file')setFilePath(value.path||'');},[value?.type,value?.path]);
  const change=(source,event)=>{const text=JSON.stringify(source);onCommand?.({type:'field.change',path,value:text,rawValue:text,valueType:'json-value'},event);};
  const fileMode=current==='file';
  const arrayPath=path.slice(0,-2), index=path.at(-2);
  const datasets=arrayPath.reduce((item,key)=>item?.[key],context.rootValue);
  const updateDatasets=(next,event)=>{const text=JSON.stringify(next);onCommand?.({type:'field.change',path:arrayPath,value:text,rawValue:text,valueType:'json-value'},event);};
  const duplicateDataset=event=>{
    const copy=structuredClone(datasets[index]);
    const base=String(copy.id||'dataset').slice(0,48);let number=1;
    while(datasets.some(row=>row.id===base+'_copy_'+number))number++;
    copy.id=base+'_copy_'+number;copy.name=(copy.name||'Dataset')+' comparison';
    updateDatasets([...datasets,copy],event);
  };
  const [showFile,setShowFile]=React.useState(fileMode);
  React.useEffect(()=>setShowFile(fileMode),[current]);
  return <>
    <tr><td>{label}</td><td><select aria-label="Study or file source" value={showFile?'file':current} disabled={disabled} onChange={event=>{
      const selected=event.target.value;
      if(selected==='file'){setShowFile(true);return;}
      setShowFile(false);change({type:'study',studyId:selected.slice(6)},event);
    }}>
      <option value="file">File path</option>
      {current!=='file'&&!studies.some(study=>'study:'+study.id===current)?<option value={current} disabled>Unavailable study: {value.studyId}</option>:null}
      {studies.map(study=><option key={study.id} value={'study:'+study.id}>{study.name}</option>)}
    </select><div className="settings-empty">Study sources follow the latest compatible completed run. File sources keep their selected path.</div></td></tr>
    {showFile?<tr><td>File path</td><td><input aria-label="File path" value={filePath} disabled={disabled} onChange={event=>{
      setFilePath(event.target.value);
      if(fileMode)change({...value,path:event.target.value},event);
    }}/>{!fileMode?<button type="button" disabled={disabled||!filePath.trim()} onClick={event=>change({type:'file',path:filePath},event)}>Use file</button>:null}</td></tr>:null}
    {showFile&&fileMode&&schema.properties?.columnUnits?<CsvSourceUnits label="CSV source units" value={value.columnUnits||{}} path={[...path,'columnUnits']} context={context} onCommand={onCommand} disabled={disabled}/>:null}
    {showFile&&fileMode&&!schema.properties?.columnUnits?<tr><td>CSV source units</td><td><div className="settings-empty">Apply item to select this file before setting its source units.</div></td></tr>:null}
    {Array.isArray(datasets)&&Number.isInteger(index)?<tr><td>Comparison dataset</td><td>
      <button type="button" disabled={disabled} onClick={duplicateDataset}>Add comparison dataset</button>{' '}
      {datasets.length>1?<button type="button" disabled={disabled} onClick={event=>updateDatasets(datasets.filter((_,i)=>i!==index),event)}>Remove this dataset</button>:null}
      <div className="settings-empty">Apply the added dataset, then choose its Study or file. All datasets use the plot's selected series columns.</div>
    </td></tr>:null}
  </>;
}
/** Literal CSV headers remain map keys; the normal field transaction validates units. */
function CsvSourceUnits(props){
  const {label='CSV source units',value={},rawValue,path=[],schema={},context={},onCommand=context.onCommand,disabled=false}={...props,...props.view};
  const pending=rawValue??context.readDraft?.(path);
  const text=pending===undefined?JSON.stringify(value,null,2):String(pending);
  const columns=schema.type==='array'||Array.isArray(value);
  return <tr><td>{label}</td><td><textarea aria-label={label} data-setting-path={JSON.stringify(path)}
    data-setting-type="json-value" rows={4} value={text} disabled={disabled||schema.readOnly===true}
    onChange={event=>onCommand?.({type:'field.change',path,value:event.target.value,rawValue:event.target.value,valueType:'json-value'},event)}/>
    <div className="settings-empty">{columns?'Enter an ordered JSON array of literal CSV column headers.':<>Map literal CSV column headers to units. Use {'{}'} to leave columns unmapped. Display units are configured separately.</>}</div>
  </td></tr>;
}
export function Widget(props){return props?.view?.ui?.sourceMode || props?.ui?.sourceMode ? <DatasetSource {...props}/> : <CsvSourceUnits {...props}/>;}
export const mountWidget=(container,props)=>mountReactComponent(container,Widget,props);
