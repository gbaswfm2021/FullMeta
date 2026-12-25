import {updateSettingsPanel} from '../settings-panel.js';
import {hasSettingsDraft,modelWithEditorSettingsDraft,editorSettingsDraftIsValid,fitSettingsColumnsToPane,updateApplySettingsVisibility,initializeSettingsSurface,applyCurrentSettingsDraft,updateFieldSummary,renderFieldSettings,definitionLabel,definitionControlLabel,definitionCollectionConfig,definitionCollectionPath,definitionCollectionKindForPath,definitionCollectionLabel,refreshDefinitionRow,setDefinitionInputError,commitDefinitionInput,commitSettingsInput,applySettingsDraftAfterFieldBlur,reportDefinitionChange,defaultValueForOptionalField,restoreMovedRowFocus,moveSettingsTableRow,selectDefinitionCollection,settingsInsertionTarget,syncResultSettingsDraft,updateFieldPlotRecipe,updateFieldCutPlanePosition} from './settings-controller-actions.js';
import React from '../../shared/react/react-runtime.js';
import {openSchemaResource} from './schema-controller-actions.js';
import {renderOwnedView,joinView} from '../../runtime/owned-view.js';
import {SchemaField,SchemaObject,SchemaStructure} from '../schema-form.js';
import {RowMoveControls} from '../../shared/react/collection-controls.js';
import {projectSchemaObjectFields} from '../../runtime/schema-form-projection.js';
import {schemaWidget} from '../../shared/schema-widget.js';
/** settings controller; explicit live session dependencies. */

export function ModelOverviewIdentityRows({projectId,projectName}) {
  return <>
    <tr><td>Model ID</td><td><input key={`model-id:${projectId}`} className="settings-generated-id" type="text" defaultValue={projectId} readOnly aria-readonly="true" aria-label="Model ID" title="Model ID is read-only in the editor."/></td></tr>
    <tr><td>Display name</td><td><input key={`model-name:${projectId}`} type="text" data-project-name="true" data-original-value={projectName} maxLength={120} defaultValue={projectName} aria-label="Display name"/></td></tr>
  </>;
}

export function ModelOverviewDescription({projectId,description}) {
  return <textarea key={`model-description:${projectId}`} data-project-description={true} maxLength={2000} rows={3} aria-label="Model description" defaultValue={description}/>
}

function renderSettingsTable(sessionContext) {
  sessionContext.schemaValidationDialogEntries = [];
  sessionContext.schemaUiAnnotationEditorEntries = [];
  sessionContext.$('#selection-parent').hidden=!sessionContext.activeApplicationPackage?.capabilities.parentNavigation||!sessionContext.selectedPath?.length;
  if(!sessionContext.selectedCollection&&!sessionContext.hasSettingsDraft()&&sessionContext.selectedPath){
    const selectedValue=sessionContext.selectedDocumentValue();
    if(selectedValue&&typeof selectedValue==='object'){sessionContext.settingsDraft=sessionContext.cloneJson(selectedValue);sessionContext.settingsDraftDirty=false;}
  }
  sessionContext.renderFieldSettings();
  sessionContext.ensureSelectedResultActionLoad(sessionContext.isResultPath(sessionContext.selectedPath)?sessionContext.valueAt(sessionContext.selectedPath):null);
  sessionContext.updateApplySettingsVisibility();
  const body = sessionContext.settingsTable.tBodies[0];
  const settingsIdentity=[sessionContext.loadedModelFolder||'',sessionContext.loadedModelFile||sessionContext.openedDocumentPath?.()||''].join('|');
  const modelOverview=sessionContext.activeApplicationPackage?.capabilities.metadataOverview&&!sessionContext.selectedCollection&&!sessionContext.selectedPath;
  sessionContext.settingsTable.classList.toggle('hidden',false);
  sessionContext.updateFieldSummary({overview:modelOverview});
  if(modelOverview){
    const profile=sessionContext.activeScenario();
    const projectId=sessionContext.model?.metadata?.id||'';
    updateSettingsPanel(sessionContext,{title: 'Model settings', path: `model › ${profile?.name||'Model settings'}`, note: (sessionContext.activeApplicationPackage?.modelEditorUi?.overviewNote||'').replaceAll('{file}',sessionContext.loadedModelFile||sessionContext.defaultModelManifestFile)});
    sessionContext.settingsTable.classList.remove('definition-table');
    sessionContext.settingsTable.dataset.columnResizeKey=`project-metadata:${projectId}`;
    sessionContext.settingsTable.setAttribute('aria-label','Model settings');
    renderOwnedView(sessionContext.settingsTable.tHead,<><tr ><th >{"Setting"}</th><th >{"Value"}</th></tr></>);
    const projectName=sessionContext.model?.metadata?.name||'',description=sessionContext.model?.metadata?.description||'';
    renderOwnedView(body,<React.Fragment key={settingsIdentity}><ModelOverviewIdentityRows projectId={projectId} projectName={projectName}/>{sessionContext.activeApplicationPackage.capabilities.changeApplication&&sessionContext.projectRoutingSettingsRows()}<tr ><td >{"Description"}</td><td ><ModelOverviewDescription projectId={projectId} description={description}/></td></tr><tr ><td >{"Model folder"}</td><td ><span className={"project-folder-value"}>{sessionContext.loadedModelFolder||'.'}</span></td></tr><tr ><td >{"Model JSON"}</td><td >{sessionContext.loadedModelFile||sessionContext.modelManifestFile}</td></tr></React.Fragment>);
    return;
  }
  if(sessionContext.activeApplicationPackage?.capabilities.showFields&&!sessionContext.selectedCollection&&!sessionContext.selectedPath){
    sessionContext.settingsTable.classList.remove('definition-table');sessionContext.settingsTable.dataset.columnResizeKey='schema-project-overview';
    sessionContext.settingsTable.setAttribute('aria-label','Schema-authored task overview');
    updateSettingsPanel(sessionContext,{title: 'Task overview', path: `${sessionContext.model.application||sessionContext.activeApplicationPackage.id} · ${sessionContext.loadedModelFolder||'.'}/${sessionContext.loadedModelFile||sessionContext.modelManifestFile}`, note: 'This model uses the generic schema editor. Add tree bindings to its schema to expose editable task sections here.'});
    renderOwnedView(sessionContext.settingsTable.tHead,<><tr ><th >{"Task"}</th><th >{"Value"}</th></tr></>);
    renderOwnedView(body,<React.Fragment key={settingsIdentity}><tr ><td >{"Model ID"}</td><td >{sessionContext.model.id||sessionContext.model.metadata?.id||''}</td></tr>{sessionContext.activeApplicationPackage.capabilities.changeApplication&&sessionContext.projectRoutingSettingsRows()}<tr ><td >{"Task JSON"}</td><td >{sessionContext.loadedModelFolder||'.'}{"/"}{sessionContext.loadedModelFile||sessionContext.modelManifestFile}</td></tr><tr ><td colSpan={Number("2")} className={"settings-empty"}>{"Use Validate to check JSON Schema constraints. Method-specific graphics, defaults and actions become available through the package registered for the selected schema."}</td></tr></React.Fragment>);
    return;
  }
  sessionContext.settingsTable.classList.remove('hidden');
  if (sessionContext.selectedCollection) { sessionContext.renderDefinitionTable(); return; }
  if (sessionContext.selectedPath) updateSettingsPanel(sessionContext,{title: sessionContext.selectedPath.length
    ?sessionContext.activeApplicationPackage?.capabilities.projectionTree?sessionContext.selectedLabel||'Schema declaration':sessionContext.settingPanelActionTitle(sessionContext.valueAt(sessionContext.selectedPath), sessionContext.selectedPath) || sessionContext.selectedLabel || 'Settings'
    :sessionContext.selectedLabel||'Document settings'});
  if(sessionContext.activeApplicationPackage?.capabilities.editRoot&&sessionContext.selectedPath?.length===0){
    updateSettingsPanel(sessionContext,{path: 'document', note: 'Edit the declared document fields, or select a tree item to edit its original JSON value.'});
  }
  sessionContext.settingsTable.classList.remove('definition-table');
  sessionContext.settingsTable.dataset.columnResizeKey='settings-item';
  sessionContext.settingsTable.setAttribute('aria-label','Selected item type settings');
  renderOwnedView(sessionContext.settingsTable.tHead,<><tr ><th >{"Setting"}</th><th >{"Value"}</th></tr></>);
  if (!sessionContext.hasSettingsDraft() || !sessionContext.selectedPath) {
    sessionContext.schemaChoiceEditor=null;sessionContext.schemaChoiceKey=null;sessionContext.schemaChoiceState=null;sessionContext.schemaChoiceChanged=false;
    sessionContext.schemaAnnotationEditor=null;sessionContext.schemaAnnotationKey=null;sessionContext.schemaAnnotationState=null;sessionContext.schemaAnnotationChanged=false;
    sessionContext.schemaUiEditor=null;sessionContext.schemaUiKey=null;sessionContext.schemaUiState=null;sessionContext.schemaUiChanged=false;
    renderOwnedView(body,<><tr ><td colSpan={Number("2")} className={"settings-empty"}>{"Select a model tree item to edit its settings."}</td></tr></>); return;
  }
  const settingsSchema=sessionContext.selectedDocumentSchema();
  const declaredSettingsNotes=joinView(sessionContext.modelEditorNotes(sessionContext.activeApplicationPackage?.modelEditorUi,'settings',sessionContext.selectedPath,sessionContext.settingsDraft,{profileCopy:sessionContext.activeUiProfile?.copy,model: sessionContext.model,capabilities:sessionContext.engineCapabilities})
    .map(note=><><tr ><td colSpan={Number("2")} className={"settings-empty"}>{note}</td></tr></>),'');
  const widgetRenderers={
    ...(sessionContext.activeApplicationWidgetRenderers||{}),
  };
  const settingsContext=sessionContext.schemaFieldContext(widgetRenderers);
  const rootUi=sessionContext.resolveModelEditorSchema(settingsSchema)?.['x-fullmeta-ui']||{};
  const documentRoot=sessionContext.activeApplicationPackage?.capabilities.structuralEditing&&sessionContext.selectedPath.length===0
    &&!rootUi.widget;
  const declaredRootProperties=documentRoot?sessionContext.resolveModelEditorSchema(settingsSchema)?.properties||{}:{};
  // Promote present scalar fields declared by the interpreter. Unknown source
  // keywords and structured declarations retain their existing advanced views.
  const documentMetadataKeys=documentRoot?projectSchemaObjectFields({value:sessionContext.settingsDraft,path:[],schemaNode:settingsSchema,context:settingsContext})
    .filter(field=>field.present&&field.showField&&(field.value===null||typeof field.value!=='object')).map(field=>field.key):[];
  const documentMetadataRows=documentMetadataKeys.length?<SchemaObject value={sessionContext.settingsDraft} path={[]}
    schemaNode={settingsSchema} context={settingsContext} skip={Object.keys(declaredRootProperties).filter(key=>!documentMetadataKeys.includes(key))}/>:null;
  const schemaDocumentLeaf=sessionContext.activeApplicationPackage?.capabilities.structuralEditing&&sessionContext.selectedPath.length>0
    &&(sessionContext.settingsDraft===null||typeof sessionContext.settingsDraft!=='object'||Array.isArray(sessionContext.settingsDraft));
  const selectedScalarValue=sessionContext.settingsDraft===null
    ||['string','number','boolean'].includes(typeof sessionContext.settingsDraft);
  const schemaStructureEditing=sessionContext.activeApplicationPackage?.capabilities.structuralEditing
    &&!rootUi.widget;
  const selectedGeneratedOwner=schemaStructureEditing&&Array.isArray(sessionContext.selectedPath)
    ?sessionContext.schemaGeneratedOwnerAtPath(sessionContext.model,sessionContext.selectedPath):null;
  const generatedPaths=schemaStructureEditing?sessionContext.schemaGeneratedPathsWithin(sessionContext.model,sessionContext.selectedPath||[]):[];
  const schemaGeneratedUiOwner=schemaStructureEditing&&Array.isArray(sessionContext.selectedPath)
    ?sessionContext.schemaGeneratedOwnerAtPath(sessionContext.model,[...sessionContext.selectedPath,'x-fullmeta-ui'])
      ||sessionContext.schemaGeneratedOwnerAtPath(sessionContext.model,[...sessionContext.selectedPath,sessionContext.FIELD_UI_BEHAVIOR_KEY]):null;
  const schemaGeneratedChoiceOwner=schemaStructureEditing&&Array.isArray(sessionContext.selectedPath)
    ?sessionContext.schemaGeneratedOwnerAtPath(sessionContext.model,[...sessionContext.selectedPath,'enum'])
      ||generatedPaths.some(path=>path[0]==='enum'):null;
  const schemaGeneratedUiDescendant=generatedPaths.some(path=>
    path[0]==='x-fullmeta-ui'||path[0]===sessionContext.FIELD_UI_BEHAVIOR_KEY);
  const schemaUiAnnotationLocked=Boolean(schemaGeneratedUiOwner||schemaGeneratedUiDescendant);
  const schemaWidgetSpecializations=schemaStructureEditing
    &&(!sessionContext.selectedPath.length||generatedPaths.length===0)
    &&sessionContext.activeApplicationPackage.schemaEditorPresentation?.widgetSpecializations===true;
  const schemaWidgetProfiles=schemaWidgetSpecializations
    &&sessionContext.isRecord(sessionContext.activeApplicationPackage.schemaEditorPresentation?.widgets)
    ?sessionContext.activeApplicationPackage.schemaEditorPresentation.widgets:{};
  const selectedSchemaWidgetPresentation=schemaWidgetSpecializations
    ?sessionContext.resolveSchemaWidgetPresentation(sessionContext.settingsDraft,schemaWidgetProfiles):null;
  const schemaAnnotationWidget=selectedSchemaWidgetPresentation?.profile.editor==='annotation'
    ?selectedSchemaWidgetPresentation.widget:null;
  const schemaWidgetProfile=selectedSchemaWidgetPresentation?.profile||null;
  const inheritedWidget=schemaWidgetSpecializations&&sessionContext.selectedPath.length>0
    &&sessionContext.settingsDraft&&typeof sessionContext.settingsDraft==='object'&&!Array.isArray(sessionContext.settingsDraft)
    &&(typeof sessionContext.settingsDraft.$ref==='string'||Array.isArray(sessionContext.settingsDraft.allOf))
    ?sessionContext.inheritedSchemaWidget({
      document:sessionContext.model,
      path:sessionContext.selectedPath,file:sessionContext.activeApplicationPackage.rootDocumentFile,
      presentationFor:value=>sessionContext.resolveSchemaWidgetPresentation(value,schemaWidgetProfiles),
    }):null;
  const schemaArrayWidgetDesign=schemaStructureEditing&&schemaWidgetProfile?.schemaLayout==='array'
    &&sessionContext.settingsDraft&&typeof sessionContext.settingsDraft==='object'&&!Array.isArray(sessionContext.settingsDraft)
    &&(sessionContext.settingsDraft.type==='array'||Object.hasOwn(sessionContext.settingsDraft,'items')||Object.hasOwn(sessionContext.settingsDraft,'prefixItems'));
  const nextAnnotationKey=schemaAnnotationWidget?sessionContext.schemaChoiceSelectionKey():null;
  if(sessionContext.schemaAnnotationEditor&&sessionContext.schemaAnnotationChanged&&sessionContext.schemaAnnotationKey===nextAnnotationKey){
    sessionContext.schemaAnnotationState=sessionContext.schemaAnnotationEditor.snapshot();
  }else if(sessionContext.schemaAnnotationKey!==nextAnnotationKey){sessionContext.schemaAnnotationState=null;sessionContext.schemaAnnotationChanged=false;}
  sessionContext.schemaAnnotationEditor=null;sessionContext.schemaAnnotationKey=nextAnnotationKey;
  let schemaAnnotationHost=null;
  if(schemaAnnotationWidget){
    schemaAnnotationHost=document.createElement('div');
    const sourceFile=sessionContext.openedDocumentPath();
    const sourceDocument=sessionContext.model;
    let widgetContext=schemaWidgetProfile.context==='schemaWidget'
      ?sessionContext.schemaWidgetDesignContext({
        document:sourceDocument,path:sessionContext.selectedPath,file:sourceFile,
      })
      :null;
    const fieldName=String(sessionContext.selectedPath.at(-1)??'');
    widgetContext={...(widgetContext||{}),
      schemaVariantCopy:sessionContext.activeApplicationPackage.schemaVariantCopy?.[schemaAnnotationWidget],
      schemaVariants:source=>sessionContext.activeApplicationPackage.schemaVariantProviders?.[schemaAnnotationWidget]?.(
        source,sessionContext.activeApplicationPackage.schemaSourceFiles(sessionContext.model),fieldName)??[],
      applySchemaVariant:(variant,rowValues)=>sessionContext.applySchemaComponentVariant(
        variant,rowValues,schemaAnnotationWidget,schemaWidgetProfile),
      saveSchemaVariant:variant=>sessionContext.saveSchemaComponentVariant(variant,schemaAnnotationWidget,schemaWidgetProfile),
    };
    sessionContext.schemaAnnotationEditor=sessionContext.mountSchemaAnnotationAuthoring({
      container:schemaAnnotationHost,declaration:sessionContext.settingsDraft,widget:schemaAnnotationWidget,state:sessionContext.schemaAnnotationState,
      configuration:schemaWidgetProfile,fieldContext:sessionContext.activeApplicationPackage.fieldUiContext,
      context:schemaWidgetProfile?.schemaLayout==='focused'||schemaArrayWidgetDesign
        ?{...(widgetContext||{}),presentation:'focused'}:widgetContext,
      onDraftChange(snapshot){
        sessionContext.schemaAnnotationState=snapshot;sessionContext.schemaAnnotationChanged=true;sessionContext.settingsDraftDirty=true;
        sessionContext.updateApplySettingsVisibility();sessionContext.syncModelActionAvailability();
        sessionContext.setStatus(schemaWidgetProfile?.authoring?.draftStatus||`Updated the ${schemaAnnotationWidget} settings. Apply item and Save to keep the change.`);
      },
    });
  }
  const uiGroup=sessionContext.legacyFieldUiView(sessionContext.settingsDraft)?.['x-fullmeta-ui'];
  const uiGroupPresent=schemaStructureEditing&&!schemaUiAnnotationLocked
    &&uiGroup&&typeof uiGroup==='object'&&!Array.isArray(uiGroup);
  const schemaTitleEditable=schemaStructureEditing&&sessionContext.isRecord(sessionContext.settingsDraft)
    &&!documentMetadataKeys.includes('title')
    &&!sessionContext.schemaGeneratedOwnerAtPath(sessionContext.model,[...sessionContext.selectedPath,'title'])
    &&(sessionContext.schemaDeclarationScope(sessionContext.selectedPath)==='schema'||sessionContext.selectedSchemaProjection
      &&sessionContext.samePath(sessionContext.selectedSchemaProjection.path,sessionContext.selectedPath)
      ||sessionContext.schemaTreeButtonForSelection(sessionContext.selectedPath));
  const nextUiKey=uiGroupPresent&&sessionContext.activeApplicationPackage.annotationCatalog?sessionContext.schemaChoiceSelectionKey():null;
  if(sessionContext.schemaUiEditor&&sessionContext.schemaUiChanged&&sessionContext.schemaUiKey===nextUiKey)sessionContext.schemaUiState=sessionContext.schemaUiEditor.snapshot();
  else if(sessionContext.schemaUiKey!==nextUiKey){sessionContext.schemaUiState=null;sessionContext.schemaUiChanged=false;}
  sessionContext.schemaUiEditor=null;sessionContext.schemaUiKey=nextUiKey;
  let schemaUiHost=null;
  if(nextUiKey){
    schemaUiHost=document.createElement('div');
    sessionContext.schemaUiEditor=sessionContext.mountSchemaUiAnnotationAuthoring({
      container:schemaUiHost,declaration:sessionContext.settingsDraft,catalog:sessionContext.activeApplicationPackage.annotationCatalog,
      fieldContext:sessionContext.activeApplicationPackage.fieldUiContext,
      excludedKeys:[...(sessionContext.schemaAnnotationEditor?.ownedUiAnnotations||[])],
      state:sessionContext.schemaUiState,
      onDraftChange(snapshot){
        sessionContext.schemaUiState=snapshot;sessionContext.schemaUiChanged=true;sessionContext.settingsDraftDirty=true;
        sessionContext.updateApplySettingsVisibility();sessionContext.syncModelActionAvailability();
        sessionContext.setStatus('Updated the UI annotations. Apply item and Save to keep the change.');
      },
    });
    if(!sessionContext.schemaUiEditor.handledKeys.length){sessionContext.schemaUiEditor=null;schemaUiHost=null;}
  }
  const schemaChoices=schemaStructureEditing&&!schemaGeneratedChoiceOwner
    &&sessionContext.schemaChoiceApplies(sessionContext.settingsDraft,sessionContext.selectedPath)
    &&!sessionContext.schemaAnnotationEditor?.handlesChoices;
  const schemaProjectionGroup=schemaStructureEditing&&sessionContext.isRecord(sessionContext.settingsDraft)
    &&sessionContext.schemaDeclarationScope(sessionContext.selectedPath)!=='schema'&&sessionContext.selectedSchemaProjection
    &&sessionContext.samePath(sessionContext.selectedSchemaProjection.path,sessionContext.selectedPath);
  const schemaAnnotationPicker=schemaStructureEditing
    &&!schemaUiAnnotationLocked
    &&(sessionContext.schemaChoiceApplies(sessionContext.settingsDraft,sessionContext.selectedPath)||schemaProjectionGroup)
    &&sessionContext.activeApplicationPackage.annotationCatalog;
  const nextChoiceKey=schemaChoices?sessionContext.schemaChoiceSelectionKey():null;
  if(sessionContext.schemaChoiceEditor&&sessionContext.schemaChoiceChanged&&sessionContext.schemaChoiceKey===nextChoiceKey)sessionContext.schemaChoiceState=sessionContext.schemaChoiceEditor.snapshot();
  else if(sessionContext.schemaChoiceKey!==nextChoiceKey){sessionContext.schemaChoiceState=null;sessionContext.schemaChoiceChanged=false;}
  sessionContext.schemaChoiceEditor=null;sessionContext.schemaChoiceKey=nextChoiceKey;
  const schemaOmitKeys=[
    ...documentMetadataKeys,
    ...((schemaChoices||sessionContext.schemaAnnotationEditor?.handlesChoices)?['enum']:[]),
    ...(sessionContext.schemaAnnotationEditor?.handlesDefault?['default']:[]),
    ...(sessionContext.schemaAnnotationEditor?[sessionContext.FIELD_UI_BEHAVIOR_KEY]:[]),
    ...(uiGroupPresent?[sessionContext.FIELD_UI_BEHAVIOR_KEY]:[]),
    ...(schemaArrayWidgetDesign?['description','minItems','maxItems','uniqueItems','items','prefixItems']:[]),
  ];
  const effectivePropertySources=schemaStructureEditing
    ?sessionContext.activeApplicationPackage.schemaEditorEffectiveProperties?.(sessionContext.settingsDraft,sessionContext.selectedPath)||[]
    :[];
  const declarationAuthoring=schemaStructureEditing
    &&sessionContext.settingsDraft&&typeof sessionContext.settingsDraft==='object'&&!Array.isArray(sessionContext.settingsDraft)
    ?sessionContext.schemaDeclarationScope(sessionContext.selectedPath)
    :'';
  const schemaReferenceDocument=sessionContext.model;
  const schemaOverviewConfiguration=schemaStructureEditing
    &&sessionContext.isRecord(sessionContext.activeApplicationPackage.schemaEditorPresentation?.declarationOverview)
    ?sessionContext.activeApplicationPackage.schemaEditorPresentation.declarationOverview:null;
  const schemaOverviewSourceFile=sessionContext.activeApplicationPackage.rootDocumentFile;
  const schemaOverviewDocument=schemaOverviewConfiguration&&sessionContext.settingsDraftDirty
    ?sessionContext.modelWithEditorSettingsDraft(schemaReferenceDocument,sessionContext.selectedPath,sessionContext.settingsDraft)
    :schemaReferenceDocument;
  const schemaOverviewFor=(file,path)=>{
    if(!schemaOverviewConfiguration||typeof file!=='string'||!Array.isArray(path))return null;
    const source=file===schemaOverviewSourceFile?schemaOverviewDocument:null;
    if(!sessionContext.isRecord(source))return null;
    try{return sessionContext.schemaDeclarationOverview({
      document:source,file,path,configuration:schemaOverviewConfiguration,widgetProfiles:schemaWidgetProfiles,
    });}catch{return null;}
  };
  const schemaOverviewFieldSources=[];
  const schemaOverviewVariantSources=[];
  const renderSchemaOverview=overview=>{
    if(overview?.kind==='choices'&&overview.variants?.length){
      const heading=overview.heading||'Allowed forms';
      const preview=overview.variants.slice(0,overview.maxPreviewFields);
      const remaining=overview.variants.length-preview.length;
      const variantRows=joinView(overview.variants.map(variant=>{
        const index=schemaOverviewVariantSources.push(variant)-1;
        const fields=(variant.fields||[]).filter(field=>field.previewable!==false)
          .map(field=>field.label).slice(0,overview.maxPreviewFields);
        return <><div className={"schema-declaration-variant"}><div ><strong >{variant.label}</strong>{(fields.length?<><span >{fields.join(', ')}</span></>:null)}{(variant.description?<><p >{variant.description}</p></>:null)}</div><button type={"button"} className={"button"} data-open-schema-overview-variant={index}>{"Open"}</button></div></>;
      }),'');
      return <><div className={"schema-declaration-overview"}><div className={"schema-declaration-overview-summary"}><strong >{heading}{":"}</strong>{" "}{preview.map(variant=>variant.label).join(', ')}{(remaining?`${preview.length?', ':''}+${remaining} more`:null)}</div><div className={"schema-declaration-variants"}>{variantRows}</div></div></>;
    }
    if(!overview?.fields?.length)return '';
    const previewableFields=overview.fields.filter(field=>field.previewable!==false);
    const previewFields=previewableFields.slice(0,overview.maxPreviewFields);
    const preview=previewFields.map(field=>`${field.label}${field.required?' (required)':''}`);
    const remaining=previewableFields.length-previewFields.length;
    const heading=overview.heading||'Fields';
    const focusedFields=previewableFields.length?previewableFields:overview.fields;
    const otherFields=previewableFields.length
      ?overview.fields.filter(field=>field.previewable===false):[];
    const renderFieldRow=field=>{
      const index=schemaOverviewFieldSources.push(field)-1;
      return <><li ><div ><strong >{field.label}</strong>{(field.label!==field.key?<>{" "}<code >{field.key}</code></>:null)}{(field.required?<>{" "}<span className={"schema-declaration-required"}>{"Required"}</span></>:null)}{(field.description?<><p >{field.description}</p></>:null)}</div><button type={"button"} className={"button"} data-open-schema-overview-field={index}>{"Open"}</button></li></>;
    };
    const fieldRows=joinView(focusedFields.map(renderFieldRow),'');
    const otherRows=joinView(otherFields.map(renderFieldRow),'');
    return <><div className={"schema-declaration-overview"}>{(previewableFields.length?<><div className={"schema-declaration-overview-summary"}><strong >{heading}{":"}</strong>{" "}<span className={"schema-declaration-overview-preview"}>{preview.join(', ')}{(remaining?`${preview.length?', ':''}+${remaining} more`:null)}</span></div></>:null)}<details ><summary >{"View and edit "}{focusedFields.length}{" field"}{(focusedFields.length===1?null:<>{"s"}</>)}</summary><ul >{fieldRows}</ul>{(otherFields.length?<><details className={"schema-declaration-other-fields"}><summary >{"Other schema fields ("}{otherFields.length}{")"}</summary><ul >{otherRows}</ul></details></>:null)}</details></div></>;
  };
  const schemaActionSource=schemaStructureEditing&&sessionContext.isRecord(sessionContext.settingsDraft)
    ?sessionContext.schemaActionSourceForDeclaration({document:schemaReferenceDocument,path:sessionContext.selectedPath,value:sessionContext.settingsDraft}):null;
  const schemaActionSourceGenerated=schemaActionSource&&(
    sessionContext.schemaGeneratedOwnerAtPath(sessionContext.model,schemaActionSource.path)
    ||sessionContext.schemaGeneratedPathsWithin(sessionContext.model,schemaActionSource.path).length>0);
  if(schemaActionSource&&!schemaActionSourceGenerated&&sessionContext.samePath(schemaActionSource.path,sessionContext.selectedPath))schemaOmitKeys.push('x-fullmeta-editorActions');
  const schemaDefinitionChoices=declarationAuthoring
    ?Object.keys(schemaReferenceDocument?.$defs||{}).map(name=>({
      name,reference:`#/$defs/${name.replace(/~/g,'~0').replace(/\//g,'~1')}`,
    }))
    :[];
  let schemaRows;
  if(schemaStructureEditing) schemaRows=<SchemaStructure context={settingsContext} value={sessionContext.settingsDraft}
    label={sessionContext.selectedLabel||'Value'} required={sessionContext.resolveModelEditorSchema(settingsSchema)?.required||[]}
    omitKeys={[...schemaOmitKeys,'title','description']} declarationAuthoring={declarationAuthoring}
    definitionChoices={schemaDefinitionChoices} includeDeclarationAuthoring={false} generatedPaths={generatedPaths}/>;
  else if(schemaDocumentLeaf&&(Array.isArray(sessionContext.settingsDraft)||sessionContext.settingsDraft===null)){
    const type=Array.isArray(sessionContext.settingsDraft)?'json-array':'json-value',raw=settingsContext.readDraft?.([])??JSON.stringify(sessionContext.settingsDraft,null,2);
    schemaRows=<tr><td>{sessionContext.selectedLabel||'Value'}</td><td><textarea data-setting-path="[]" data-setting-type={type}
      aria-label={sessionContext.selectedLabel||'JSON value'} value={raw} onChange={event=>settingsContext.onCommand({type:'field.change',path:[],value:event.target.value,rawValue:event.target.value,valueType:type},event)}/></td></tr>;
  }else if(schemaDocumentLeaf||selectedScalarValue||rootUi.widget||schemaWidget(settingsSchema)) schemaRows=<SchemaField label={sessionContext.selectedLabel||'Value'} value={sessionContext.settingsDraft}
    path={[]} schemaNode={settingsSchema} context={settingsContext}/>;
  else schemaRows=<SchemaObject value={sessionContext.settingsDraft} path={[]} schemaNode={settingsSchema} context={settingsContext}/>;
  const visibleEffectivePropertySources=effectivePropertySources.map((property,index)=>({property,index})).filter(({property})=>{
    const schema=property.schema||{};
    return !Object.hasOwn(schema,'const')&&!(Array.isArray(schema.enum)&&schema.enum.length===1);
  });
  const validationBaseBinding=Array.isArray(sessionContext.selectedSchemaProjection?.binding)?sessionContext.selectedSchemaProjection.binding:null;
  const validationSources=schemaStructureEditing&&validationBaseBinding
    &&sessionContext.activeApplicationPackage?.capabilities.author
    ?sessionContext.activeApplicationPackage.schemaSourceFiles?.(sessionContext.model)||[]:[];
  const annotatedEffectivePropertyCount=visibleEffectivePropertySources.filter(({property})=>
    sessionContext.fieldUiBehavior(property.schema,{context:'projectEditing'})||sessionContext.isRecord(property.schema?.['x-fullmeta-modelReference'])).length;
  const inlineWidgetOptions=sessionContext.schemaUiWidgetOptions(sessionContext.activeApplicationPackage?.annotationCatalog,schemaWidgetProfiles);
  const effectivePropertyRows=(visibleEffectivePropertySources.length?<><tr ><th colSpan={Number("2")}>{(visibleEffectivePropertySources.some(({property})=>property.scope==='shared')?<>{"Effective properties · shared and inline"}</>:<>{"Declared properties"}</>)}{(annotatedEffectivePropertyCount?<>{" · "}{annotatedEffectivePropertyCount}{" annotated fields"}</>:null)}</th></tr>{joinView(visibleEffectivePropertySources.map(({property,index})=>{
      const widget=sessionContext.resolveSchemaWidgetPresentation(property.schema,schemaWidgetProfiles)?.widget
        ||sessionContext.widgetFromAnnotation(property.schema)
        ||(property.schema?.$ref?'reference':property.schema?.type||'schema');
      const scope=property.scope==='shared'?'Shared':'Inline';
      const overview=schemaOverviewFor(property.file,property.path);
      const label=schemaOverviewConfiguration?.propertyLabels===true&&overview?.label||property.name;
      const description=schemaOverviewConfiguration?.propertyDescriptions===true&&overview?.description||'';
      const editorContexts=sessionContext.schemaUiWidgetContexts({
        options:inlineWidgetOptions,document:sessionContext.model,file:property.file,path:property.path,fieldName:property.name,
      });
      const uiSummary=sessionContext.schemaFieldUiSummary(property.schema,index,property.name,property,{
        displayTitle:label,widgetOptions:inlineWidgetOptions,widgetContexts:editorContexts,
      });
      const titleMarkup=(uiSummary.editorIndex===null?<><span className={"schema-declaration-property-label"}>{label}</span></>:<span className="schema-declaration-property-label"><span data-schema-ui-annotation-title-label={uiSummary.editorIndex}>{label}</span><span data-schema-ui-annotation-title-host={uiSummary.editorIndex}/></span>);
      const validationRules=validationBaseBinding
        ?sessionContext.schemaValidationRulesForField([...validationBaseBinding,property.name],validationSources):[];
      const propertyBinding=validationBaseBinding?[...validationBaseBinding,property.name]:null;
      return <><tr ><td >{titleMarkup}<code className={"schema-declaration-property-key"}>{property.name}</code></td><td ><div className={"schema-declaration-property-meta"}><span className={"settings-empty"}>{widget}{" · "}{scope}</span><button type={"button"} className={"button"} data-open-effective-schema-property={index}>{"Open"}</button></div>{uiSummary.html}{sessionContext.schemaValidationSummary(validationRules,'Validation','',propertyBinding,true)}{(description?<><p className={"schema-declaration-description"}>{description}</p></>:null)}{renderSchemaOverview(overview)}</td></tr></>;
    }),'')}</>:null);
  const validationContextRules=validationBaseBinding
    ?sessionContext.validationProgramDesigner.rulesForBinding(validationBaseBinding,validationSources):[];
  const validationContextRow=(schemaStructureEditing&&validationContextRules.length?<><tr ><td colSpan={Number("2")}>{sessionContext.schemaValidationContext(validationContextRules,validationBaseBinding)}</td></tr></>:null);
  const schemaAnnotationRawRow=(sessionContext.schemaAnnotationEditor&&schemaWidgetProfile?.rawAnnotation==='advanced'
    &&schemaWidgetProfile.rawAnnotationPlacement==='otherFields'?<><tr ><td colSpan={Number("2")}><details className={"schema-widget-raw"}><summary >{"Advanced raw annotation"}</summary><div className={"schema-widget-advanced-content"}><input type={"text"} data-schema-structure-name={true} defaultValue={sessionContext.schemaAnnotationEditor.annotationKey} aria-label={"Raw annotation property name"}/><button type={"button"} className={"button"} data-schema-structure-action={"open"} data-schema-structure-path={JSON.stringify(sessionContext.schemaAnnotationEditor.annotationPath||[sessionContext.schemaAnnotationEditor.annotationKey])}>{"Open"}</button><button type={"button"} className={"button"} data-schema-structure-action={"rename"} data-schema-structure-path={JSON.stringify(sessionContext.schemaAnnotationEditor.annotationPath||[sessionContext.schemaAnnotationEditor.annotationKey])}>{"Rename"}</button><button type={"button"} className={"button"} data-schema-structure-action={"remove"} data-schema-structure-path={JSON.stringify(sessionContext.schemaAnnotationEditor.annotationPath||[sessionContext.schemaAnnotationEditor.annotationKey])}>{"Remove"}</button></div></details></td></tr></>:null);
  const schemaAnnotationRow=(sessionContext.schemaAnnotationEditor?<><tr ><td colSpan={Number("2")}>{(schemaWidgetProfile?.showHeading===true?<><div className={"schema-widget-heading"}>{"Widget · "}{schemaAnnotationWidget}</div></>:null)}<div data-schema-annotation-host={true}></div>{(schemaWidgetProfile?.rawAnnotation==='advanced'&&schemaWidgetProfile.rawAnnotationPlacement!=='otherFields'?<><details className={"schema-widget-raw"}><summary >{"Advanced raw annotation"}</summary><div ><input type={"text"} data-schema-structure-name={true} defaultValue={sessionContext.schemaAnnotationEditor.annotationKey} aria-label={"Raw annotation property name"}/><button type={"button"} className={"button"} data-schema-structure-action={"open"} data-schema-structure-path={JSON.stringify(sessionContext.schemaAnnotationEditor.annotationPath||[sessionContext.schemaAnnotationEditor.annotationKey])}>{"Open"}</button><button type={"button"} className={"button"} data-schema-structure-action={"rename"} data-schema-structure-path={JSON.stringify(sessionContext.schemaAnnotationEditor.annotationPath||[sessionContext.schemaAnnotationEditor.annotationKey])}>{"Rename"}</button><button type={"button"} className={"button"} data-schema-structure-action={"remove"} data-schema-structure-path={JSON.stringify(sessionContext.schemaAnnotationEditor.annotationPath||[sessionContext.schemaAnnotationEditor.annotationKey])}>{"Remove"}</button></div></details></>:null)}</td></tr></>:null);
  const leadSchemaAnnotationRow=(schemaStructureEditing&&schemaWidgetProfile?.placement==='primary'?schemaAnnotationRow:null);
  const trailingSchemaAnnotationRow=(leadSchemaAnnotationRow?null:schemaAnnotationRow);
  const schemaTitleRow=schemaTitleEditable&&sessionContext.schemaStructureDialogState?(()=>{
    const explicit=typeof sessionContext.settingsDraft.title==='string'?sessionContext.settingsDraft.title:'';
    const current=sessionContext.effectiveSchemaTreeLabel(sessionContext.settingsDraft,sessionContext.selectedPath?.at(-1)||sessionContext.selectedLabel);
    return <><tr ><td colSpan={Number("2")}><section className={"schema-focused-declaration"}><label >{"Title"}<input type={"text"} data-setting-path={"[\"title\"]"} data-setting-type={"string"} data-setting-optional={"true"} aria-label={"Schema title"} defaultValue={explicit} placeholder={current}/></label><span className={"settings-empty"}>{"Readable caption shown in schema view and task settings. Leave blank to omit the title."}</span></section></td></tr></>;
  })():'';
  const schemaActionRows=schemaActionSource&&!schemaActionSourceGenerated?(()=>{
    const actions=schemaActionSource.actions||[];
    const direct=sessionContext.samePath(schemaActionSource.path,sessionContext.selectedPath);
    const sourceAttribute=(direct?{}:{"data-setting-source-path":JSON.stringify(schemaActionSource.path)});
    const rows=joinView(actions.map((value,index)=>{
      if(!sessionContext.isRecord(value))return <><div className={"schema-focused-action"}><strong >{"Item "}{index+1}</strong><span >{"Open the full action definition to edit this value."}</span></div></>;
      const action=value;
      const name=typeof action.defaults?.name==='string'?action.defaults.name:null;
      const actionLabel=typeof action.label==='string'?action.label:'';
      const heading=actionLabel||`Item ${index+1}`;
      const labelPath=JSON.stringify(['x-fullmeta-editorActions',index,'label']);
      const namePath=JSON.stringify(['x-fullmeta-editorActions',index,'defaults','name']);
      return <><div className={"schema-focused-action"}><strong >{heading}</strong><div className={"schema-focused-action-fields"}><label >{"Add menu label"}<input type={"text"} data-setting-path={labelPath} {...(sourceAttribute)} data-setting-type={"string"} data-schema-action-facing={"true"} aria-label={"Item " + (index+1) + " add menu label"} defaultValue={actionLabel}/></label>{(name!==null?<><label >{"New item name"}<input type={"text"} data-setting-path={namePath} {...(sourceAttribute)} data-setting-type={"string"} data-schema-action-facing={"true"} aria-label={"Item " + (index+1) + " new item name"} defaultValue={name}/></label></>:null)}</div></div></>;
    }),'');
    const advanced=(direct?<><details className={"schema-widget-raw"}><summary >{"Full action definitions"}</summary><div ><input type={"text"} data-schema-structure-name={true} defaultValue={"x-fullmeta-editorActions"} aria-label={"Raw action property name"}/><button type={"button"} className={"button"} data-schema-structure-action={"open"} data-schema-structure-path={"[\"x-fullmeta-editorActions\"]"}>{"Open"}</button><button type={"button"} className={"button"} data-schema-structure-action={"rename"} data-schema-structure-path={"[\"x-fullmeta-editorActions\"]"}>{"Rename"}</button><button type={"button"} className={"button"} data-schema-structure-action={"remove"} data-schema-structure-path={"[\"x-fullmeta-editorActions\"]"}>{"Remove"}</button></div></details></>:<><details className={"schema-widget-raw"}><summary >{"Full action definitions"}</summary><div ><button type={"button"} className={"button"} data-open-schema-action-source={true}>{"Open source declaration"}</button></div></details></>);
    return <><tr ><td colSpan={Number("2")}><section className={"schema-focused-declaration"}><h3 >{"Item actions"}</h3>{(actions.length?rows:<><span className={"settings-empty"}>{"No item actions declared."}</span></>)}{advanced}</section></td></tr></>;
  })():'';
  const schemaGuidanceRows=(schemaStructureEditing&&sessionContext.settingsDraft&&typeof sessionContext.settingsDraft==='object'&&!Array.isArray(sessionContext.settingsDraft)?<SchemaStructure context={settingsContext} {...({value:sessionContext.settingsDraft,label:sessionContext.selectedLabel||'Value',omitKeys:schemaOmitKeys,declarationAuthoring,definitionChoices:schemaDefinitionChoices,includeKeys:schemaTitleEditable?['description']:['title','description'],includeAddPropertyRow:false,generatedPaths})}/>:null);
  const selectedSchemaOverview=schemaOverviewFor(schemaOverviewSourceFile,sessionContext.selectedPath);
  const schemaShapeSummary=(schemaStructureEditing&&!schemaArrayWidgetDesign&&sessionContext.settingsDraft&&typeof sessionContext.settingsDraft==='object'&&!Array.isArray(sessionContext.settingsDraft)?(()=>{
      const type=typeof sessionContext.settingsDraft.type==='string'&&sessionContext.settingsDraft.type?sessionContext.settingsDraft.type:
        sessionContext.settingsDraft.properties&&typeof sessionContext.settingsDraft.properties==='object'?'object':
        Object.hasOwn(sessionContext.settingsDraft,'items')||Object.hasOwn(sessionContext.settingsDraft,'prefixItems')?'array':'schema';
      const propertyCount=Object.keys(sessionContext.settingsDraft.properties||{}).length;
      const requiredCount=Array.isArray(sessionContext.settingsDraft.required)?sessionContext.settingsDraft.required.length:0;
      const itemKey=Array.isArray(sessionContext.settingsDraft.prefixItems)?'prefixItems':Object.hasOwn(sessionContext.settingsDraft,'items')?'items':null;
      const details=type==='object'?`${propertyCount} declared propert${propertyCount===1?'y':'ies'}${requiredCount?` · ${requiredCount} required`:''}`:
        type==='array'?sessionContext.schemaArrayItemStructureLabel(sessionContext.settingsDraft):'';
      const openItemStructure=(itemKey?<>{" "}<button type={"button"} className={"button"} data-schema-structure-action={"open"} data-schema-structure-path={JSON.stringify([itemKey])}>{"Open item structure"}</button></>:null);
      if(type==='schema'&&!details&&selectedSchemaOverview?.kind!=='choices')return '';
      return <><tr ><td colSpan={Number("2")}><span className={"settings-empty"}>{`${type==='schema'?'Schema':type[0].toUpperCase()+type.slice(1)}${details?` · ${details}`:''}`}</span>{openItemStructure}{(selectedSchemaOverview?.kind==='array'||selectedSchemaOverview?.kind==='choices'?renderSchemaOverview(selectedSchemaOverview):null)}</td></tr></>;
    })():(schemaStructureEditing&&!schemaArrayWidgetDesign&&Array.isArray(sessionContext.settingsDraft)?<><tr ><td colSpan={Number("2")}><span className={"settings-empty"}>{"Array · "}{sessionContext.settingsDraft.length}{" item"}{(sessionContext.settingsDraft.length===1?null:<>{"s"}</>)}</span></td></tr></>:null));
  const regularSchemaRows=<>{(schemaRows||(effectivePropertyRows?null:<><tr ><td colSpan={Number("2")} className={"settings-empty"}>{"Select a model tree item to edit its settings."}</td></tr></>))}{effectivePropertyRows}</>;
  const arrayItemKey=Array.isArray(sessionContext.settingsDraft?.prefixItems)?'prefixItems':Object.hasOwn(sessionContext.settingsDraft||{},'items')?'items':null;
  const arrayItemPath=arrayItemKey?JSON.stringify([arrayItemKey]):'';
  const schemaArrayDeclarationRow=(schemaArrayWidgetDesign?<><tr ><td colSpan={Number("2")}><section className={"schema-array-declaration"}><div className={"schema-array-declaration-heading"}><h3 >{"Array declaration"}</h3><span className={"settings-empty"}>{"Type · Array"}</span></div><div className={"schema-array-declaration-grid"}><label className={"schema-array-description"}>{"Description"}<input type={"text"} data-setting-path={"[\"description\"]"} data-setting-type={"string"} aria-label={"Array description"} defaultValue={typeof sessionContext.settingsDraft.description==='string'?sessionContext.settingsDraft.description.replace(/\s*\r?\n\s*/g,' '):''}/></label><label >{"Minimum items"}<input type={"number"} min={"0"} step={"1"} data-setting-path={"[\"minItems\"]"} data-setting-type={"number"} data-setting-optional={"true"} data-setting-nonnegative-integer={"true"} data-setting-array-bound={"minItems"} aria-label={"Minimum items"} defaultValue={sessionContext.settingsDraft.minItems??''}/></label><label >{"Maximum items"}<input type={"number"} min={"0"} step={"1"} data-setting-path={"[\"maxItems\"]"} data-setting-type={"number"} data-setting-optional={"true"} data-setting-nonnegative-integer={"true"} data-setting-array-bound={"maxItems"} aria-label={"Maximum items"} defaultValue={sessionContext.settingsDraft.maxItems??''}/></label><label >{"Unique items"}<select data-setting-path={"[\"uniqueItems\"]"} data-setting-type={"optional-boolean"} aria-label={"Unique items"} key={String(sessionContext.settingsDraft.uniqueItems)} defaultValue={sessionContext.settingsDraft.uniqueItems===undefined?'':String(sessionContext.settingsDraft.uniqueItems)}><option value={""}>{"Not specified"}</option><option value={"true"}>{"Yes"}</option><option value={"false"}>{"No"}</option></select></label></div><div className={"schema-array-item-structure"}><strong >{"Item structure"}</strong><span >{(arrayItemKey?<>{"Each item · "}{sessionContext.schemaArrayItemStructureLabel(sessionContext.settingsDraft)}</>:sessionContext.schemaArrayItemStructureLabel(sessionContext.settingsDraft))}</span>{(arrayItemKey?<><button type={"button"} className={"button"} data-schema-structure-action={"open"} data-schema-structure-path={arrayItemPath}>{"Open "}{(arrayItemKey==='prefixItems'?<>{"positional schemas"}</>:<>{"item schema"}</>)}</button></>:null)}</div>{(selectedSchemaOverview?.kind==='array'?renderSchemaOverview(selectedSchemaOverview):null)}</section></td></tr></>:null);
  const arrayWidgetAdvancedRows=(schemaArrayWidgetDesign?<><tr ><td colSpan={Number("2")}><details className={"schema-widget-advanced"}><summary >{"Other schema fields (expand to view)"}</summary><div className={"schema-widget-advanced-content"}><p className={"settings-empty"}>{"These schema fields are preserved here for inspection and editing. Array limits and the nested item schema are also available above."}</p><table className={"schema-structure-table schema-widget-advanced-table"}><tbody >{schemaRows}{schemaAnnotationRawRow}</tbody></table></div></details></td></tr></>:null);
  const schemaWidgetAdvancedRows=(schemaStructureEditing&&!schemaArrayWidgetDesign&&schemaAnnotationWidget
    &&schemaWidgetProfile?.advancedFields==='collapsed'?<><tr ><td colSpan={Number("2")}><details className={"schema-widget-advanced"}><summary >{"Other schema fields (expand to view)"}</summary><div className={"schema-widget-advanced-content"}><p className={"settings-empty"}>{schemaWidgetProfile?.advancedFieldsNote||'These schema fields are preserved here for inspection and editing, including validation rules and nested schema structure.'}</p><table className={"schema-structure-table schema-widget-advanced-table"}><tbody >{schemaRows}{schemaAnnotationRawRow}</tbody></table></div></details></td></tr></>:null);
  const generalSchemaAdvancedRows=(schemaStructureEditing&&!schemaArrayWidgetDesign&&!schemaAnnotationWidget?<><tr ><td colSpan={Number("2")}><details className={"schema-widget-advanced"}><summary >{"Other schema fields (expand to view)"}</summary><div className={"schema-widget-advanced-content"}><p className={"settings-empty"}>{"These schema fields are preserved here for inspection and editing, including validation rules, object and array structure, and raw keywords."}</p><table className={"schema-structure-table schema-widget-advanced-table"}><tbody >{schemaRows}</tbody></table></div></details></td></tr></>:null);
  const focusedSchemaRows=(((arrayWidgetAdvancedRows||schemaWidgetAdvancedRows)||generalSchemaAdvancedRows)||(schemaStructureEditing?<>{schemaGuidanceRows}{effectivePropertyRows}</>:regularSchemaRows));
  const rootSchemaTools=schemaStructureEditing&&sessionContext.selectedPath?.length===0?(()=>{
    const readiness=sessionContext.activeApplicationPackage?.schemaReadiness?.(sessionContext.model)||[];
    const creationIssue=sessionContext.activeApplicationPackage?.projectCreationIssue?.(sessionContext.model)??'This schema package does not provide schema-based task creation.';
    const programs = sessionContext.schemaValidationProgramEntries(sessionContext.model);
    const legacy = programs.some(key => Array.isArray(sessionContext.model[key]?.rules) && !sessionContext.model[key]?.declarative);
    const groups = new Map();
    for (const tool of sessionContext.visibleSchemaAuthoringTools()) {
      if (!groups.has(tool.group)) groups.set(tool.group, []);
      groups.get(tool.group).push(tool);
    }
    const button = tool => <button key={tool.id} type="button" className="button"
      data-schema-authoring-tool={tool.id} data-create-resource={tool.create ? 'true' : undefined}>
      {tool.create ? 'Create ' : ''}{tool.label}…</button>;
    const advanced = groups.get('Advanced') || [];
    groups.delete('Advanced');
    const groupControls = tools => tools.map(tool => !tool.sections?.length ? button(tool) :
      <details key={tool.id} className="schema-tool-sections"><summary>{tool.label}</summary>
        <div className="schema-tool-buttons">{button({...tool,label:tool.actionLabel || tool.label})}{tool.sections.map(button)}</div>
      </details>);
    return <tr><td colSpan={2}><section className="schema-root-authoring-tools">
      {[...groups].map(([group,tools])=><div className="schema-tool-group" key={group}>
        <h3>{group}</h3><div className="schema-tool-buttons">{groupControls(tools)}</div>
      </div>)}
      <details className="schema-authoring-extra"><summary>Advanced</summary>
        <div className="schema-tool-buttons">{groupControls(advanced)}</div>
        <div data-document-widget-index={true}></div>
        {legacy && <details><summary>Existing validation programs</summary>
          <div className="schema-validation-program-grid"><div className="schema-validation-program-tree" data-schema-validation-program-tree={true}/>
            <div className="schema-validation-program-settings" data-schema-validation-program-settings={true}/></div>
        </details>}
      </details>
      <div className="schema-project-controls">
        {sessionContext.activeApplicationPackage.capabilities.createDerived&&<button type="button" className="button primary" data-schema-create-project={true} disabled={!!creationIssue} title={creationIssue || undefined}>Create task from this schema</button>}
        <details><summary>Readiness</summary><ul className="schema-readiness">{readiness.map(entry=>
          <li key={entry.id} className={'schema-readiness-item '+(entry.ready?'ready':'pending')}>
            <strong>{entry.ready?'Ready':entry.id==='runtime'&&!sessionContext.model?.['x-fullmeta-runtime']?'Optional':'Needs input'} · {entry.label}</strong>
            {entry.issue && <span>{entry.issue}</span>}</li>)}</ul></details>
      </div>
      {creationIssue && <p className="settings-empty">{creationIssue}</p>}
    </section></td></tr>;

  })():'';
  const schemaChoicesVisible=schemaChoices&&Array.isArray(sessionContext.settingsDraft?.enum)&&sessionContext.settingsDraft.enum.length>0;
  const schemaChoiceEditorRow=(schemaChoicesVisible?<><tr ><td colSpan={Number("2")}><div data-schema-choice-editor={true}></div></td></tr></>:null);
  const schemaAuthoringAdvancedRows=(schemaStructureEditing&&((schemaChoices&&!schemaChoicesVisible)||schemaAnnotationPicker||uiGroupPresent)?<><tr ><td colSpan={Number("2")}><details className={"schema-widget-advanced"} data-schema-authoring-advanced={true}><summary >{"Advanced schema options"}</summary><div className={"schema-widget-advanced-content"}>{(schemaChoices&&!schemaChoicesVisible?<><section ><h3 >{"Allowed values"}</h3><div data-schema-choice-editor={true}></div></section></>:null)}{(uiGroupPresent?<><section ><h3 >{"Presentation annotations"}</h3>{(sessionContext.schemaUiEditor?<><div data-schema-ui-annotation-host={true}></div></>:null)}<details className={"schema-widget-raw"}><summary >{"Advanced raw UI annotations"}</summary><div ><button type={"button"} className={"button"} data-schema-structure-action={"open"} data-schema-structure-path={"[\"x-fullmeta-ui-behavior\"]"}>{"Open"}</button><button type={"button"} className={"button"} data-schema-structure-action={"remove"} data-schema-structure-path={"[\"x-fullmeta-ui-behavior\"]"}>{"Remove"}</button></div></details></section></>:null)}{(schemaAnnotationPicker?<><section ><h3 >{"Add presentation annotation"}</h3><div data-schema-annotation-picker={true}></div></section></>:null)}</div></details></td></tr></>:null);
  const schemaRelatedSources=schemaStructureEditing&&Array.isArray(sessionContext.selectedSchemaProjection?.relatedSources)
    ?sessionContext.selectedSchemaProjection.relatedSources.filter((source,index,sources)=>
      typeof source?.label==='string'&&typeof source.file==='string'&&Array.isArray(source.path)
      &&!sources.slice(0,index).some(previous=>previous?.file===source.file&&sessionContext.samePath(previous.path,source.path)))
    :[];
  const schemaRelatedSourcesRow=(schemaRelatedSources.length?<><tr ><td colSpan={Number("2")}><details className={"schema-widget-advanced"}><summary >{"Related schema declarations"}</summary><div className={"schema-widget-advanced-content"}>{joinView(schemaRelatedSources.map((source,index)=><><div className={"schema-declaration-variant"}><div ><strong >{source.label}</strong><span >{source.file}{sessionContext.schemaDocumentPointer(source.path)}</span></div><button type={"button"} className={"button"} data-open-related-schema-source={index}>{"Open"}</button></div></>),'')}</div></details></td></tr></>:null);
  const schemaPrimaryRows=(schemaStructureEditing?(sessionContext.activeApplicationPackage.schemaEditorPresentation?.propertiesFirst===true?<>{schemaShapeSummary}{validationContextRow}{schemaGuidanceRows}{effectivePropertyRows}{(schemaChoicesVisible?schemaChoiceEditorRow:null)}{schemaActionRows}</>:<>{schemaActionRows}{schemaShapeSummary}{validationContextRow}{schemaGuidanceRows}{effectivePropertyRows}{(schemaChoicesVisible?schemaChoiceEditorRow:null)}</>):null);
  const settingsRows=(selectedGeneratedOwner?<><tr ><td colSpan={Number("2")}><div className={"settings-generated-id"}>{"Generated by guided schema authoring."}</div><div className={"settings-empty"}>{"Owner: "}{selectedGeneratedOwner.path?.length?selectedGeneratedOwner.path.join(' / '):'schema root'}{" · "}{selectedGeneratedOwner.input}{". Edit the owning choice with a guided authoring operation."}</div></td></tr></>:<>{declaredSettingsNotes}{schemaTitleRow}{schemaArrayDeclarationRow}{leadSchemaAnnotationRow}{schemaPrimaryRows}{focusedSchemaRows}{(inheritedWidget?<><tr ><td >{"Inherited UI widget"}</td><td >{inheritedWidget.label}{" · "}{inheritedWidget.file}{inheritedWidget.pointer}{" "}<button type={"button"} className={"button"} data-open-inherited-widget={true}>{"Open source"}</button></td></tr></>:null)}{trailingSchemaAnnotationRow}{schemaRelatedSourcesRow}{schemaAuthoringAdvancedRows}</>);
  const documentWidgets=sessionContext.activeApplicationPackage?.capabilities.author
    ?sessionContext.activeApplicationPackage.schemaEditorPresentation?.documentWidgets||[]:[];
  const documentWidget=sessionContext.documentWidgetAtPath(documentWidgets,sessionContext.selectedPath);
  const sourceWidget=sessionContext.selectedPath.length===0&&documentWidget?.widget==='source'?documentWidget:null;
  const graphicsWidget=documentWidget?.widget==='graphicsConsole'?documentWidget:null;
  const interfacesWidget=documentWidget?.widget==='graphicsInterfaces'?documentWidget:null;
  const structuredWidget=documentWidget?.widget==='structured'?documentWidget:null;
  const contentRows=(sourceWidget?<>{rootSchemaTools}<tr ><td colSpan={Number("2")}><details className={"schema-source-widget"}><summary >{"Widget → "}{sourceWidget.widget}{" · "}{sourceWidget.label}</summary><table className={"schema-structure-table"}><tbody >{settingsRows}</tbody></table></details></td></tr></>:(graphicsWidget?<><tr ><td colSpan={Number("2")}><div className={"schema-widget-heading"}>{"Widget → "}{graphicsWidget.widget}</div><div data-document-widget-editor={true}></div><div data-document-widget-related={true}></div></td></tr>{settingsRows}</>:(interfacesWidget?<><tr ><td colSpan={Number("2")}><div className={"schema-widget-heading"}>{"Widget → "}{interfacesWidget.label}</div><div data-document-widget-editor={true}></div></td></tr></>:(structuredWidget?<><tr ><td colSpan={Number("2")}><div className={"schema-widget-heading"}>{"Widget → "}{structuredWidget.label}</div><div data-document-widget-editor={true}></div></td></tr></>:<>{rootSchemaTools}{settingsRows}</>))));
  renderOwnedView(body,<React.Fragment key={settingsIdentity}>{documentMetadataRows}{contentRows}</React.Fragment>);
  const documentWidgetIndex=body.querySelector('[data-document-widget-index]');
  if(documentWidgetIndex)sessionContext.mountDocumentWidgetIndex(documentWidgetIndex,{
    widgets:documentWidgets.filter(widget=>!widget.group &&
      (!widget.existingOnly || sessionContext.documentValueAtPath(sessionContext.model,widget.path)!==undefined) &&
      !(widget.path?.length===1 && widget.path[0]==='x-fullmeta-ui-tree' && sessionContext.model?.['x-fullmeta-ui-tree']?.infer)),
    sourceDocument:sessionContext.model,
    open(widget){try{openSchemaResource(sessionContext,widget);}catch(error){sessionContext.setStatus(error.message,'error');}},
    create(widget){try{openSchemaResource(sessionContext,widget,true);}catch(error){sessionContext.setStatus(error.message,'error');}},
  });
  body.querySelector('[data-schema-create-project]')?.addEventListener('click',()=>{
    sessionContext.openNewModelDialog({fromSchema:true}).catch(error=>sessionContext.setStatus(`Could not start a task from this schema. ${error.message}`,'error'));
  });
  for(const trigger of body.querySelectorAll('[data-schema-authoring-tool]'))trigger.addEventListener('click',()=>{
    try{void sessionContext.openSchemaAuthoringTool(trigger.dataset.schemaAuthoringTool,[],{create:trigger.dataset.createResource==='true'}).catch(error=>sessionContext.setStatus(error.message,'error'));}catch(error){sessionContext.setStatus(error.message,'error')}
  });
  const programTree=body.querySelector('[data-schema-validation-program-tree]');
  const programSettings=body.querySelector('[data-schema-validation-program-settings]');
  if(programTree&&programSettings){
    const designer=sessionContext.createValidationProgramDesigner({treeParent:programTree,settingsParent:programSettings,
      onApply:entry=>{try{sessionContext.applySchemaValidationProgramEdit(entry)}catch(error){sessionContext.setStatus(error.message,'error')}}});
    designer.update(sessionContext.activeApplicationPackage.schemaSourceFiles(sessionContext.model));
  }
  body.querySelectorAll('[data-schema-validation-dialog]').forEach(button=>button.addEventListener('click',()=>{
    const entry=sessionContext.schemaValidationDialogEntries[Number(button.dataset.schemaValidationDialog)];
    if(!entry)return;
    sessionContext.validationExpressionDialog.open(entry);
  }));
  body.querySelectorAll('[data-schema-ui-annotation-inline-host]').forEach(placeholder=>{
    const record=sessionContext.schemaUiAnnotationEditorEntries[Number(placeholder.dataset.schemaUiAnnotationInlineHost)];
    if(record)placeholder.replaceChildren(record.host);
  });
  body.querySelectorAll('[data-schema-ui-annotation-title-host]').forEach(titleHost=>{
    const record=sessionContext.schemaUiAnnotationEditorEntries[Number(titleHost.dataset.schemaUiAnnotationTitleHost)];
    if(record)record.titleHost=titleHost;
  });
  if(sessionContext.schemaAnnotationEditor)body.querySelector('[data-schema-annotation-host]').replaceChildren(schemaAnnotationHost);
  if(sessionContext.schemaUiEditor)body.querySelector('[data-schema-ui-annotation-host]').replaceChildren(schemaUiHost);
  const documentWidgetEditor=body.querySelector('[data-document-widget-editor]');
  if(documentWidgetEditor)documentWidgetEditor.append(sessionContext.schemaGraphicsHost);
  if(documentWidgetEditor&&interfacesWidget)documentWidgetEditor.append(sessionContext.schemaGlobalUiHost);
  if(documentWidgetEditor&&structuredWidget)documentWidgetEditor.append(sessionContext.schemaGlobalUiHost);
  const relatedHost=body.querySelector('[data-document-widget-related]');
  if(relatedHost)renderOwnedView(relatedHost,<>{graphicsWidget.related.map((resource,index)=><button key={JSON.stringify(resource.path)+index} type="button" className="button" disabled={sessionContext.documentValueAtPath(sessionContext.model,resource.path)===undefined} onClick={event=>sessionContext.openSchemaStructureDialog({label:resource.label,path:resource.path,projection:null},event.currentTarget)}>Open {resource.label}</button>)}</>);
  sessionContext.showSchemaGraphicsDesign(sessionContext.selectedPath,sessionContext.settingsDraft);
  sessionContext.showSchemaGlobalUiDesign(sessionContext.selectedPath,sessionContext.settingsDraft);
  body.querySelector('[data-open-schema-action-source]')?.addEventListener('click',(event)=>{
    if(!schemaActionSource)return;
    const label=`${sessionContext.selectedLabel} · item actions`;
    sessionContext.openSchemaStructureDialog({label,path:schemaActionSource.path,projection:null},event.currentTarget);
  });
  body.querySelectorAll('[data-open-effective-schema-property]').forEach(button=>button.addEventListener('click',()=>{
    const property=effectivePropertySources[Number(button.dataset.openEffectiveSchemaProperty)];
    if(!property)return;
    const label=`${sessionContext.selectedLabel} · ${property.name}`;
    sessionContext.openSchemaStructureDialog({label,path:property.path,projection:null},button);
  }));
  body.querySelectorAll('[data-schema-ui-annotation-editor]').forEach(button=>button.addEventListener('click',()=>{
    const record=sessionContext.schemaUiAnnotationEditorEntries[Number(button.dataset.schemaUiAnnotationEditor)];
    if(record)sessionContext.schemaUiAnnotationEditor.open(record.entry,record.host,button,record.titleHost);
  }));
  body.querySelectorAll('[data-open-schema-overview-field]').forEach(button=>button.addEventListener('click',()=>{
    const field=schemaOverviewFieldSources[Number(button.dataset.openSchemaOverviewField)];
    if(!field)return;
    const label=`${sessionContext.selectedLabel} · ${field.label}`;
    sessionContext.openSchemaStructureDialog({label,path:field.path,projection:null},button);
  }));
  body.querySelectorAll('[data-open-schema-overview-variant]').forEach(button=>button.addEventListener('click',()=>{
    const variant=schemaOverviewVariantSources[Number(button.dataset.openSchemaOverviewVariant)];
    if(!variant)return;
    const label=`${sessionContext.selectedLabel} · ${variant.label}`;
    sessionContext.openSchemaStructureDialog({label,path:variant.path,projection:null},button);
  }));
  body.querySelectorAll('[data-open-related-schema-source]').forEach(button=>button.addEventListener('click',()=>{
    const source=schemaRelatedSources[Number(button.dataset.openRelatedSchemaSource)];
    if(!source)return;
    sessionContext.openSchemaStructureDialog({label:source.label,path:source.path,projection:null},button);
  }));
  body.querySelector('[data-open-inherited-widget]')?.addEventListener('click',()=>{
    const source={sourceFile:inheritedWidget.file,path:inheritedWidget.path,label:inheritedWidget.label,sourcePointer:inheritedWidget.pointer};
    sessionContext.selectItem(source.label,source.path,null);
  });
  if(schemaChoices){
    sessionContext.schemaChoiceEditor=sessionContext.mountSchemaChoiceAuthoring({
      container:body.querySelector('[data-schema-choice-editor]'),declaration:sessionContext.settingsDraft,state:sessionContext.schemaChoiceState,
      onDraftChange(snapshot){
        sessionContext.schemaChoiceState=snapshot;sessionContext.schemaChoiceChanged=true;sessionContext.settingsDraftDirty=true;
        sessionContext.updateApplySettingsVisibility();sessionContext.syncModelActionAvailability();
        sessionContext.setStatus('Updated allowed values. Apply item and Save to keep the change.');
      },
    });
  }
  if(schemaAnnotationPicker){
    const catalog=sessionContext.activeApplicationPackage.annotationCatalog;
    sessionContext.mountSchemaAnnotationPicker({
      container:body.querySelector('[data-schema-annotation-picker]'),
      declaration:sessionContext.settingsDraft,
      catalog:schemaProjectionGroup
        ?{presentationFields:catalog.presentationFields?.filter(field=>field.key==='icon')||[]}
        :catalog,
      isRootSchema:sessionContext.selectedPath.length===0,
      fieldContext:sessionContext.activeApplicationPackage.fieldUiContext,
      onAdd(next,{kind,path,key}){
        try{
          if(!sessionContext.commitInputsBeforeRowMove())return;
          sessionContext.flushSchemaDraftEditors();
          const added=path.reduce((value,part)=>value?.[part],next);
          const addedBehavior=sessionContext.fieldUiBehavior(next);
          const draft=sessionContext.legacyFieldUiView(sessionContext.settingsDraft);
          if(!sessionContext.isRecord(draft['x-fullmeta-ui']))draft['x-fullmeta-ui']={};
          if(kind==='type'){
            for(const type of sessionContext.activeApplicationPackage.annotationCatalog?.types||[])if(typeof type?.key==='string')delete draft[type.key];
            draft['x-fullmeta-ui'].widget=addedBehavior?.payload?.widget?.type;
            draft[key]=sessionContext.cloneJson(added);
          }else draft['x-fullmeta-ui'][key]=sessionContext.cloneJson(added);
          const encoded=sessionContext.writeFieldUiBehavior(draft,{context:sessionContext.fieldUiBehavior(sessionContext.settingsDraft)?.context||sessionContext.activeApplicationPackage.fieldUiContext||'projectEditing'});
          sessionContext.settingsDraft=encoded;sessionContext.settingsDraftDirty=true;
          sessionContext.renderSettingsTable();sessionContext.updateApplySettingsVisibility();
          sessionContext.updateModelEditState();sessionContext.syncModelActionAvailability();
          sessionContext.setStatus(`Added ${key}. Apply item and Save to keep the annotation.`);
        }catch(error){sessionContext.setStatus(error.message,'error');}
      },
    });
  }
}

function projectRoutingSettingsRows(sessionContext){
  const application=String(sessionContext.model?.application??''),binding=sessionContext.model?.['x-fullmeta-schema']??'',schema=typeof binding==='string'?binding:JSON.stringify(binding);
  return <><tr ><td >{"Method"}</td><td ><input type={"text"} data-project-routing={"application"} maxLength={Number("120")} defaultValue={application} aria-label={"Task method"}/></td></tr><tr ><td >{"Interpreter"}</td><td ><input type={"text"} data-project-routing={"schema"} maxLength={Number("512")} defaultValue={schema} aria-label={"Task interpreter"}/></td></tr><tr ><td colSpan={Number("2")}><button className={"button"} type={"button"} data-project-routing-apply={true} disabled={true}>{"Apply routing fields"}</button><span className={"settings-empty"}>{" Save after applying. Reopen the task to load the selected method and schema."}</span></td></tr></>;
}

function renderDefinitionTable(sessionContext) {
  const kind=sessionContext.selectedCollection,config=sessionContext.definitionCollectionConfig(kind),isParameters=Boolean(config.showResolvedValue),definitions=sessionContext.valueAt(sessionContext.definitionCollectionPath(kind))||[],body=sessionContext.settingsTable.tBodies[0];
  const columns=isParameters?['Symbol','Expression','Unit','Value','Description','']:['Symbol','Expression','Unit','Description',''];
  sessionContext.settingsTable.classList.add('definition-table');
  sessionContext.settingsTable.dataset.columnResizeKey=`definitions:${sessionContext.model.metadata?.id ?? sessionContext.model.application}:${kind}`;
  sessionContext.settingsTable.setAttribute('aria-label',config.tableLabel);
  renderOwnedView(sessionContext.settingsTable.tHead,<tr>{columns.map((column,index)=><th key={index}>{column||'Actions'}</th>)}</tr>);
  let resolved=null, resolveError='';
  if(isParameters)try{resolved=sessionContext.resolveModelParameters(sessionContext.modelValueAtRole(config.symbolRole))}catch(error){resolveError=error.message}
  const rows=definitions.map((definition,index)=>{
    const label=sessionContext.definitionControlLabel(definition),input=(field,value)=>{
      const expression=field==='symbol'||field==='expression';
      return <input className={`definition-input ${field==='description'?'definition-description':''}`} type="text" autoComplete={expression?'off':undefined} autoCapitalize={expression?'off':undefined} spellCheck={expression?false:undefined} data-definition-index={index} data-definition-field={field} data-definition-committed-value={value??''} defaultValue={value??''} aria-label={`${label} ${field}`}/>;
    };
    const unit=<select key={definition.unit??'1'} data-definition-index={index} data-definition-field="unit" data-definition-committed-value={definition.unit??'1'} aria-label={`${label} unit`} defaultValue={definition.unit??'1'}>{sessionContext.modelUnitChoices.map(unit=><option key={unit} value={unit}>{unit}</option>)}</select>;
    /** @type {import('react').ReactNode} */ let valueCell='';
    if(isParameters){
      try{const si=resolved?.[definition.symbol]?.value,scale=sessionContext.getUnit(definition.unit).scale;valueCell=Number.isFinite(si)?Number(si/scale).toPrecision(6):'—';}
      catch{valueCell='—'}
      valueCell=<><td className={"definition-value"} title={resolveError}>{valueCell}</td></>;
    }
    const moveButtons=<RowMoveControls {...({index,length:definitions.length,label,attributes:{'data-row-move-scope':'model','data-row-move-path':JSON.stringify(sessionContext.definitionCollectionPath(kind)),'data-row-move-index':index}})}/>;
    return <tr key={`${kind}:${definition.id??index}`}><td>{input('symbol',definition.symbol)}</td><td>{input('expression',definition.expression)}</td><td>{unit}</td>{valueCell}<td>{input('description',definition.description||'')}</td><td><div className="row-actions">{moveButtons}<button className="button definition-remove" type="button" data-definition-remove={index} aria-label={`Delete ${label}`}>Delete</button></div></td></tr>;
  });
  const emptyLabel=config.emptyLabel,addLabel=config.addLabel;
  renderOwnedView(body,<>{(definitions.length?rows:<tr><td colSpan={columns.length} className="settings-empty">No {emptyLabel} defined yet.</td></tr>)}<tr className="definition-table-foot"><td colSpan={columns.length}><button className="button" type="button" data-definition-add={true}>Add {addLabel}</button></td></tr></>);
}

function renderSelectedItemSettings(sessionContext, label,path){
  // Keep selection actions in sync even if a method-specific field widget
  // throws while rendering this item's details.
  sessionContext.updateSelectionActionVisibility();sessionContext.updateWorkflowPanels();
  try{sessionContext.renderSettingsTable();return true}
  catch(error){
    console.error('Settings render failed',error);
    sessionContext.settingsTable.classList.remove('hidden','definition-table');
    renderOwnedView(sessionContext.settingsTable.tHead,<><tr ><th >{"Setting"}</th><th >{"Value"}</th></tr></>);
    const value=sessionContext.valueAt(path),serialized=value===undefined?'Unavailable':JSON.stringify(value,null,2);
    renderOwnedView(sessionContext.settingsTable.tBodies[0],<><tr ><td colSpan={Number("2")} className={"settings-empty"}>{"Could not render "}{label||'selected item'}{" settings: "}{error.message||String(error)}</td></tr><tr ><td >{"Selected JSON value"}</td><td ><pre >{serialized}</pre></td></tr></>);
    updateSettingsPanel(sessionContext,{note: 'The item is selected. Its method settings renderer failed; selection actions remain available.'});
    sessionContext.updateApplySettingsVisibility();
    sessionContext.setStatus(`Could not render ${label||'selected item'} settings. ${error.message||String(error)}`,'error');
    return false;
  }
}

export function createController(context){return {
    hasSettingsDraft: hasSettingsDraft.bind(null,context),
    modelWithEditorSettingsDraft: modelWithEditorSettingsDraft.bind(null,context),
    editorSettingsDraftIsValid: editorSettingsDraftIsValid.bind(null,context),
    fitSettingsColumnsToPane: fitSettingsColumnsToPane.bind(null,context),
    updateApplySettingsVisibility: updateApplySettingsVisibility.bind(null,context),
    initializeSettingsSurface: initializeSettingsSurface.bind(null,context),
    applyCurrentSettingsDraft: applyCurrentSettingsDraft.bind(null,context),
    updateFieldSummary: updateFieldSummary.bind(null,context),
    renderFieldSettings: renderFieldSettings.bind(null,context),
    renderSettingsTable: renderSettingsTable.bind(null,context),
    definitionLabel: definitionLabel.bind(null,context),
    definitionControlLabel: definitionControlLabel.bind(null,context),
    definitionCollectionConfig: definitionCollectionConfig.bind(null,context),
    definitionCollectionPath: definitionCollectionPath.bind(null,context),
    definitionCollectionKindForPath: definitionCollectionKindForPath.bind(null,context),
    definitionCollectionLabel: definitionCollectionLabel.bind(null,context),
    projectRoutingSettingsRows: projectRoutingSettingsRows.bind(null,context),
    renderDefinitionTable: renderDefinitionTable.bind(null,context),
    refreshDefinitionRow: refreshDefinitionRow.bind(null,context),
    setDefinitionInputError: setDefinitionInputError.bind(null,context),
    commitDefinitionInput: commitDefinitionInput.bind(null,context),
    commitSettingsInput: commitSettingsInput.bind(null,context),
    applySettingsDraftAfterFieldBlur: applySettingsDraftAfterFieldBlur.bind(null,context),
    reportDefinitionChange: reportDefinitionChange.bind(null,context),
    defaultValueForOptionalField: defaultValueForOptionalField.bind(null,context),
    restoreMovedRowFocus: restoreMovedRowFocus.bind(null,context),
    moveSettingsTableRow: moveSettingsTableRow.bind(null,context),
    renderSelectedItemSettings: renderSelectedItemSettings.bind(null,context),
    selectDefinitionCollection: selectDefinitionCollection.bind(null,context),
    settingsInsertionTarget: settingsInsertionTarget.bind(null,context),
    syncResultSettingsDraft: syncResultSettingsDraft.bind(null,context),
    updateFieldPlotRecipe: updateFieldPlotRecipe.bind(null,context),
    updateFieldCutPlanePosition: updateFieldCutPlanePosition.bind(null,context),
};}
