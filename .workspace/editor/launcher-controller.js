import {loadTaskMethod,createTaskDraft} from '@fullmeta/module/tasks.js';
/** Mount-scoped launcher commands. The workspace widget supplies all presentation. */
import { registerWebMcpTools } from '@fullmeta/module/runtime/webmcp.js';
import { createLauncherWebMcpTools } from '../js/launcher-webmcp.js';
import {mountLauncherApplications,mountLauncherProjects,mountProjectModelChoices,mountLauncherSelectOptions} from './launcher-views.js';

export function openProjectTab(view,url){
  const tab=view.open('about:blank','_blank');
  if(!tab)throw new Error('Allow pop-ups for this Workspace to open tasks in new tabs.');
  tab.opener=null;
  tab.location.replace(url);
}

export function createLauncherController(container,{workspaceUrl=new URL('../../../',import.meta.url),navigate,documentLoaderUrl,newTab=false,fetcher=globalThis.fetch,loadPackage,extraTools=[],inspectExtra=()=>({}),showProjects=async()=>{},refreshDocuments=async()=>{}}={}){
const document=container.ownerDocument,window=document.defaultView,navigator=window.navigator,CSS=window.CSS||globalThis.CSS;
const lifetime=new window.AbortController();
const listen=(target,type,handler,options={})=>target.addEventListener(type,handler,{...options,signal:lifetime.signal});
const byId=id=>container.querySelector('#'+CSS.escape(id));
const location={href:window.location.href,assign(url){if(lifetime.signal.aborted)throw new Error('The workspace editor has been disposed.');if(navigate)return navigate(url);window.location.assign(url);}};
const fetch=(input,options={})=>fetcher(input,{...options,signal:lifetime.signal});
const profileGrid = container.querySelector('#profile-grid');
const projectGrid = container.querySelector('#project-grid');
const status = container.querySelector('#launcher-status');
const applicationCreateDialog = container.querySelector('#application-create-dialog');
const applicationCreateForm = container.querySelector('#application-create-form');
const componentKind = container.querySelector('#application-create-kind');
const applicationCreateName = container.querySelector('#application-create-name');
const applicationCreateConfirm = container.querySelector('#application-create-confirm');
const projectCreateDialog = container.querySelector('#project-create-dialog');
const projectCreateForm = container.querySelector('#project-create-form');
const projectCreateProfile = container.querySelector('#project-create-profile');
const projectCreateId = container.querySelector('#project-create-id');
const projectCreateConfirm = container.querySelector('#project-create-confirm');
const projectDeleteDialog = container.querySelector('#project-delete-dialog');
const applicationDeleteDialog = container.querySelector('#application-delete-dialog');
const projectOpenDialog = container.querySelector('#project-open-dialog');
const exampleDialog = container.querySelector('#example-create-dialog');
const exampleForm = container.querySelector('#example-create-form');
const exampleChoice = container.querySelector('#example-create-choice');
const exampleName = container.querySelector('#example-create-name');
const exampleConfirm = container.querySelector('#example-create-confirm');
const exampleCancel = container.querySelector('#example-create-cancel');
const applicationExamples = new Map();
let exampleApplication = null, creatingExample = false;
const applicationPackages = new Map();
const applicationRegistrations = new Map();
const applicationControls = new Map();
const projectControls = new Map();
const pendingDeletes = new Map();

let projectModels = [];
let projectChoices = null;
let workspaceRegistration = null;
let creatingApplication = null;
let creatingPackage = null;
let creatingProfile = null;
let creatingButton = null;
let creatingProject = false;
let creatingProjectRoot = '.';
let creatingApplicationFolder = false;
let openingProject = false;
let applicationRows=[],applicationSurface=null,projectSurface=null,modelChoiceSurface=null,profileSurface=null,launcherUiDisposed=false;
const applicationViewCommands={onCreate:(id,button)=>{openProjectCreateDialog(id,button).catch(()=>{});},onExamples:id=>openExamples(id),onDelete:(id,card,button)=>requestDelete('application-delete',()=>deleteApplication(applicationRegistrations.get(id),card,button)),onControls:(id,controls)=>{if(controls)applicationControls.set(id,controls);else applicationControls.delete(id);}};
function openExamples(id){
  const examples=applicationExamples.get(id)||[]; if(!examples.length||creatingExample)return;
  exampleApplication=id; exampleChoice.replaceChildren(...examples.map(example=>{const option=document.createElement('option');option.value=example.id;option.textContent=example.title;return option;}));
  exampleName.value=examples[0].id; setExampleBusy(false); const message=container.querySelector('#example-create-status');message.hidden=true;message.textContent='';message.classList.remove('error');
  container.querySelector('#example-create-title').textContent=`${applicationRegistrations.get(id)?.name||id} examples`;
  exampleDialog.showModal();exampleChoice.focus();
}
function setExampleBusy(busy){creatingExample=busy;for(const control of [exampleChoice,exampleName,exampleConfirm,exampleCancel])control.disabled=busy;exampleConfirm.textContent=busy?'Creating…':'Create and open';}
listen(exampleChoice,'change',()=>{exampleName.value=exampleChoice.value;});
listen(exampleCancel,'click',()=>{if(!creatingExample)exampleDialog.close('cancel');});
listen(exampleDialog,'cancel',event=>{if(creatingExample)event.preventDefault();});
listen(exampleForm,'submit',async event=>{
  event.preventDefault();if(creatingExample||!exampleApplication||!exampleForm.reportValidity())return;
  setExampleBusy(true);const message=container.querySelector('#example-create-status');message.hidden=true;message.classList.remove('error');
  try{
    const response=await fetch('/api/workspace/examples',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({application:applicationRegistrations.get(exampleApplication)?.id||exampleApplication,example:exampleChoice.value,projectName:exampleName.value.trim(),parentFolder:activeScopeFolder,documentPath:applicationRegistrations.get(exampleApplication)?.documentPath})});
    const result=await response.json().catch(()=>({}));if(!response.ok)throw new Error(result.error||`Could not create the task (${response.status}).`);
    location.assign(documentLoaderUrl(`${result.folder}/${result.file}`).href);
  }catch(error){message.textContent=error.message;message.hidden=false;message.classList.add('error');setExampleBusy(false);}
});
const projectViewCommands={onOpen:(id,link,event)=>openProject(projectControls.get(id).project,link,event),onDelete:(id,card,button)=>requestDelete('project-delete',()=>deleteProject(projectControls.get(id).project,card,button)),onControls:(id,controls)=>{if(controls)projectControls.set(id,{...controls,project:projectModels.find(project=>String(project.id)===id)});else projectControls.delete(id);}};
let scopeVersion=0,activeScopeFolder='.';
async function setApplicationScope(folder){
  activeScopeFolder=folder||'.';
  const version=++scopeVersion;
  applicationRegistrations.clear();
  applicationPackages.clear();
  applicationExamples.clear();
  applicationRows=[];
  renderApplicationsView();
  const response=await fetch('/api/applications?'+new URLSearchParams({folder:activeScopeFolder}),{cache:'no-store'});
  const data=await response.json();
  if(version!==scopeVersion||launcherUiDisposed)return;
  if(!response.ok||!Array.isArray(data.applications))throw Error(data.error||'Cannot list methods.');
  for(const entry of data.applications){
    applicationRegistrations.set(entry.id,entry);
    applicationExamples.set(entry.id,entry.examples||[]);
    applicationRows.push({id:entry.id,title:entry.name,description:entry.description||'',
      scopeLabel:entry.scopeFolder==='.'?'FullMeta/':entry.scopeFolder,
      tags:[entry.role==='module'?'Module':'Method'],exampleCount:entry.examples?.length||0,editHref:documentLoaderUrl(entry.documentPath).href,
      create:entry.canCreate?{kind:'button'}:null});
  }
  renderApplicationsView();
  const errors=data.applications.filter(entry=>entry.exampleError);
  if(errors.length)throw Error(errors.map(entry=>entry.name+': '+entry.exampleError).join(' '));
}
function loadApplications(){return setApplicationScope(activeScopeFolder);}
function renderApplicationsView(){
  if(launcherUiDisposed)return;
  const props={entries:applicationRows,...applicationViewCommands};
  if(applicationSurface?.inspect().mounted)applicationSurface.update(props);
  else applicationSurface=mountLauncherApplications(profileGrid,props);
}
function renderProjectProfileOptions(choices){const props={choices};if(profileSurface?.inspect().mounted)profileSurface.update(props);else profileSurface=mountLauncherSelectOptions(projectCreateProfile,props);}
function renderProjectModelChoices(entries){const props={entries},host=container.querySelector('#project-model-list');if(modelChoiceSurface?.inspect().mounted)modelChoiceSurface.update(props);else modelChoiceSurface=mountProjectModelChoices(host,props);}
function disposeLauncherUi(){if(launcherUiDisposed)return;launcherUiDisposed=true;applicationControls.clear();projectControls.clear();}

function applicationFolderId(name) {
  return name.trim().toLowerCase().replace(/[ _-]+/g, '-').replace(/-$/, '');
}

function setApplicationCreateBusy(busy) {
  creatingApplicationFolder = busy;
  componentKind.disabled = busy;
  applicationCreateName.disabled = busy;
  applicationCreateConfirm.disabled = busy;
  applicationCreateConfirm.textContent = busy ? 'Creating…' : 'Create';
  container.querySelector('#application-create-cancel').disabled = busy;
}

let applicationCreateScope=activeScopeFolder;
function openApplicationCreateDialog() {
  applicationCreateScope=activeScopeFolder;
  applicationCreateForm.reset();
  updateApplicationCreateName();
  const message = container.querySelector('#application-create-status');
  message.hidden = true;
  message.textContent = '';
  message.classList.remove('error');
  applicationCreateDialog.showModal();
  applicationCreateName.focus();
}
listen(container.querySelector('#new-application'),'click', openApplicationCreateDialog);
function updateApplicationCreateName() {
  const id = applicationFolderId(applicationCreateName.value);
  const base=applicationCreateScope==='.'?'':applicationCreateScope;
  container.querySelector('#application-create-folder').textContent = id ? `${base}/.${id}/` : `${base}/.<name>/`;
  container.querySelector('#application-create-schema').textContent = id
    ? `${base}/${id}.${componentKind.value}` : `${base}/<name>.${componentKind.value}`;
}
listen(applicationCreateName,'input', updateApplicationCreateName);
listen(componentKind,'change',updateApplicationCreateName);
listen(container.querySelector('#application-create-cancel'),'click', () => applicationCreateDialog.close('cancel'));
listen(applicationCreateDialog,'cancel', event => {
  if (creatingApplicationFolder) event.preventDefault();
});
async function submitApplicationCreate(event) {
  event.preventDefault();
  if (creatingApplicationFolder) return { error: 'Component creation is already in progress.' };
  if (!applicationCreateForm.reportValidity()) return { error: applicationCreateName.validationMessage || 'Complete the component name before submitting.' };
  const message = container.querySelector('#application-create-status');
  message.hidden = true;
  message.textContent = '';
  message.classList.remove('error');
  setApplicationCreateBusy(true);
  try {
    const response = await fetch('/api/applications', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: componentKind.value, name: applicationCreateName.value.trim(), scopeFolder: applicationCreateScope }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || (response.status === 404
      ? 'Restart the FullMeta server, then refresh this page to create components.'
      : `Could not create the component (${response.status}).`));
    status.classList.remove('error');
    applicationCreateDialog.close('created');
    setApplicationCreateBusy(false);
    status.classList.remove('error');
    status.textContent = `Created ${result.folder}.`;
    try {
      
      await setApplicationScope(applicationCreateScope);
      await refreshDocuments();
      status.textContent = `Created ${result.folder}. The new component is ready in Components.`;
      profileGrid.querySelector(`[data-application-id="${CSS.escape(result.id)}"] a`)?.focus();
    } catch (error) {
      status.textContent = `Created ${result.folder}, but the Components panel could not refresh: ${error.message}`;
      status.classList.add('error');
    }
    return { created: true, id: result.id, folder: result.folder };
  } catch (error) {
    message.textContent = error.message;
    message.hidden = false;
    message.classList.add('error');
    status.textContent = error.message;
    status.classList.add('error');
    setApplicationCreateBusy(false);
    return { error: error.message };
  }
}
listen(applicationCreateForm,'submit', submitApplicationCreate);

listen(container.querySelector('#project-create-cancel'),'click', () => projectCreateDialog.close('cancel'));
listen(projectCreateProfile,'change', updateProjectCreateProfile);
function updateProjectCreateId() {
  const projectId = projectCreateId.value.trim();
  container.querySelector('#project-create-folder').textContent = projectId ? `${creatingProjectRoot}/${projectId}` : `${creatingProjectRoot}/<id>`;
}
listen(projectCreateId,'input', updateProjectCreateId);
listen(projectCreateDialog,'cancel', (event) => {
  if (creatingProject) event.preventDefault();
});
listen(container.querySelector('#project-delete-cancel'),'click', () => projectDeleteDialog.close('cancel'));
listen(container.querySelector('#project-delete-confirm'),'click', () => projectDeleteDialog.close('delete'));
listen(container.querySelector('#application-delete-cancel'),'click', () => applicationDeleteDialog.close('cancel'));
listen(container.querySelector('#application-delete-confirm'),'click', () => applicationDeleteDialog.close('delete'));
listen(container.querySelector('#project-open-cancel'),'click', () => projectOpenDialog.close('cancel'));
listen(projectOpenDialog,'close', () => { projectChoices = null; });
listen(container.querySelector('#project-model-list'),'click',event=>{
  const link=event.target.closest('a.project-model-choice');
  if(!link||event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
  event.preventDefault();
  try{
    openListedDocument(link.href);
    projectOpenDialog.close();
    status.textContent='Opened '+link.querySelector('.project-model-filename').textContent+(newTab?' in a new tab.':'.');
  }catch(error){status.textContent=error.message;status.classList.add('error');}
});



function openListedDocument(url){
  if(newTab)openProjectTab(window,url);
  else if(navigate)navigate(url);
  else window.location.assign(url);
}

function projectTitle(project) {
  return String(project.modelId || project.id || 'Untitled task');
}

function profileProperty(applicationPackage, property, fallback) {
  return applicationPackage?.launcher?.[property] || fallback;
}

function availableProfiles(applicationPackage) {
  const declaration = applicationPackage.launcher || {};
  const statusProperty = profileProperty(applicationPackage, 'profileStatusProperty', 'status');
  const availableStatus = profileProperty(applicationPackage, 'availableStatus', 'available');
  return (Array.isArray(declaration.profiles) ? declaration.profiles : [])
    .filter(profile => profile && typeof profile === 'object' && profile[statusProperty] === availableStatus);
}

function selectedProfile(applicationPackage) {
  const idProperty = profileProperty(applicationPackage, 'profileIdProperty', 'id');
  return availableProfiles(applicationPackage).find(profile => String(profile[idProperty]) === projectCreateProfile.value) || null;
}

function updateProjectCreateProfile() {
  creatingProfile = creatingPackage ? selectedProfile(creatingPackage) : null;
  const descriptionProperty = profileProperty(creatingPackage, 'profileDescriptionProperty', 'description');
  container.querySelector('#project-create-profile-description').textContent = creatingProfile?.[descriptionProperty] || '';
  projectCreateConfirm.disabled = creatingProject || (!projectCreateProfile.hidden && !creatingProfile);
}

function setProjectCreateBusy(busy) {
  creatingProject = busy;
  for (const control of [projectCreateProfile, projectCreateId, container.querySelector('#project-create-cancel')]) {
    control.disabled = busy;
  }
  projectCreateConfirm.disabled = busy || (!projectCreateProfile.hidden && !creatingProfile);
  projectCreateConfirm.textContent = busy ? 'Creating…' : 'Create task';
  if (creatingButton) {
    creatingButton.disabled = busy;
    creatingButton.textContent = busy ? 'Creating…' : 'Create Task';
  }
}

async function openProjectCreateDialog(applicationId, button) {
  const registration = applicationRegistrations.get(applicationId);
  if (!registration || button.disabled) return;
  let applicationPackage = applicationPackages.get(applicationId);
  if (!applicationPackage && (registration.runtimePackage || registration.schemaLoader || registration.package)) {
    button.disabled = true; button.textContent = 'Loading…';
    try {
      applicationPackage=await loadTaskMethod(registration,{
        workspaceUrl,fetch,loadPackage,current:()=>applicationRegistrations.get(applicationId)===registration
      });
      if(applicationRegistrations.get(applicationId)!==registration)return;
      applicationPackages.set(applicationId, applicationPackage);
    } catch (error) {
      status.textContent = `Could not load this method's package: ${error.message}`; status.classList.add('error');
      throw error;
    } finally { button.disabled = false; button.textContent = 'Create Task'; }
  }
  applicationPackage ||= {};
  const profiles = typeof applicationPackage.createModelDocument === 'function' ? availableProfiles(applicationPackage) : [];

  creatingButton = button;
  creatingApplication = registration;
  creatingPackage = applicationPackage;
  creatingProjectRoot = activeScopeFolder;
  projectCreateForm.reset();
  const idProperty = profileProperty(applicationPackage, 'profileIdProperty', 'id');
  const labelProperty = profileProperty(applicationPackage, 'profileLabelProperty', 'name');
  renderProjectProfileOptions(profiles.map(profile=>({value:String(profile[idProperty]),label:String(profile[labelProperty]||profile[idProperty])})));
  const defaultProfileId = applicationPackage.launcher?.defaultProfileId;
  projectCreateProfile.hidden = !profiles.length; projectCreateProfile.required = Boolean(profiles.length);
  container.querySelector('#project-create-profile-label').hidden = !profiles.length;
  projectCreateProfile.value = profiles.some(profile => String(profile[idProperty]) === String(defaultProfileId))
    ? String(defaultProfileId) : profiles.length ? String(profiles[0][idProperty]) : '';
  container.querySelector('#project-create-title').textContent = `Create ${registration.name} task`;
  container.querySelector('#project-create-description').textContent = registration.description
    || applicationPackage.launcher?.description || '';
  container.querySelector('#project-create-folder').textContent = `${creatingProjectRoot}/<id>`;
  const message = container.querySelector('#project-create-status');
  message.textContent = '';
  message.hidden = true;
  message.classList.remove('error');
  setProjectCreateBusy(false);
  updateProjectCreateProfile();
  projectCreateDialog.showModal();
  (profiles.length ? projectCreateProfile : projectCreateId).focus();
}

async function submitProjectCreate(event) {
  event.preventDefault();
  if (!creatingApplication || !creatingPackage || (!projectCreateProfile.hidden && !creatingProfile) || projectCreateConfirm.disabled
    || !projectCreateForm.reportValidity()) return { error: creatingProject ? 'Task creation is already in progress.' : projectCreateId.validationMessage || 'Choose an available profile and complete the task folder.' };
  const applicationPackage = creatingPackage;
  const registration = creatingApplication;
  const profile = creatingProfile;
  const projectId = projectCreateId.value.trim();
  const message = container.querySelector('#project-create-status');
  message.textContent = '';
  message.hidden = true;
  message.classList.remove('error');
  setProjectCreateBusy(true);
  status.classList.remove('error');
  status.textContent = `Creating ${projectId} for ${registration.name}…`;
  try {
    const folder = [creatingProjectRoot,projectId].filter(part=>part!=='.').join('/');
    const profileId = profile ? String(profile[profileProperty(applicationPackage, 'profileIdProperty', 'id')]) : undefined;
    const model=await createTaskDraft(registration,applicationPackage,{workspaceUrl,projectId,profileId,folder});
    const response = await fetch('/api/workspace/projects/create', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({ application:registration.id, projectName:projectId, model, parentFolder:creatingProjectRoot,documentPath:registration.documentPath }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || (response.status === 404
      ? 'Restart the FullMeta server, then refresh this page to create tasks.'
      : `Could not create the task (${response.status}).`));
    status.textContent = result.reusedProject
      ? `Added a ${registration.name} model to ${result.folder}. Opening it…`
      : `Created ${result.folder}. Opening it…`;
    location.assign(documentLoaderUrl(`${result.folder}/${result.file}`).href);
    return { created: true, folder: result.folder, file: result.file };
  } catch (error) {
    message.textContent = error.message;
    message.hidden = false;
    message.classList.add('error');
    status.textContent = error.message;
    status.classList.add('error');
    setProjectCreateBusy(false);
    return { error: error.message };
  }
}
listen(projectCreateForm,'submit', submitProjectCreate);

listen(projectCreateDialog,'close', () => {
  setProjectCreateBusy(false);
  creatingApplication = null;
  creatingPackage = null;
  creatingProfile = null;
  creatingButton = null;
  creatingProjectRoot = '.';
});

async function openProject(project, link, event) {
  if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  if (openingProject) return { error: 'A task is already being opened.' };
  openingProject = true;
  link.textContent = 'Opening…';
  link.setAttribute('aria-disabled', 'true');
  status.classList.remove('error');
  status.textContent = `Loading model files in ${project.id}…`;
  try {
    const response = await fetch(`/api/models?folder=${encodeURIComponent(`${project.id}`)}`, { cache: 'no-store' });
    const listing = await response.json();
    if (!response.ok) throw new Error(listing.error || `Could not list model files (${response.status}).`);
    if (!Array.isArray(listing.documents)) throw new Error('Restart the FullMeta server, then refresh this page to choose task model files.');
    const documents = listing.documents;
    if (!documents.length) throw new Error(`No method model JSON files were found in ${project.id}. Refresh the task list if its files have changed.`);
    if (documents.length === 1) {
      const url = documentLoaderUrl(`${project.id}/${documents[0].file}`).href;
      openListedDocument(url);
      status.textContent='Opened '+documents[0].file+(newTab?' in a new tab.':'.');
      return { navigating: true, url };
    }
    container.querySelector('#project-open-title').textContent = projectTitle(project);
    const list = container.querySelector('#project-model-list');
    renderProjectModelChoices(documents.map(document=>({file:document.file,href:documentLoaderUrl(`${project.id}/${document.file}`).href,applicationLabel:applicationRegistrations.get(document.application)?.name||document.application||'Unknown method'})));
    status.textContent = `Choose a model file from ${project.id}.`;
    projectOpenDialog.showModal();
    projectChoices = { projectId: project.id, documents: structuredClone(documents) };
    list.querySelector('a').focus();
    return { choosingModel: true, projectId: project.id, documents: structuredClone(documents) };
  } catch (error) {
    status.textContent = error.message;
    status.classList.add('error');
    return { error: error.message };
  } finally {
    openingProject = false;
    link.textContent = 'Open task';
    link.removeAttribute('aria-disabled');
  }
}

async function deleteProject(project, card, button, requestedDocumentCount, workspaceFolder = false) {
  const id = String(project.id || '');
  const name = projectTitle(project);
  const folder = project.folder || id;
  const documentCount = Number.isSafeInteger(requestedDocumentCount) ? requestedDocumentCount : Array.isArray(project.documents) ? project.documents.length : 0;
  container.querySelector('#project-delete-title').textContent = workspaceFolder ? 'Delete folder?' : 'Delete task?';
  container.querySelector('#project-delete-confirm').textContent = workspaceFolder ? 'Delete folder' : 'Delete task';
  container.querySelector('#project-delete-description').textContent = `Delete “${name}” and the entire folder ${folder}? This permanently removes everything in that folder, including any subfolders.`;
  projectDeleteDialog.returnValue = '';
  const confirmed = await new Promise(resolve => {
    listen(projectDeleteDialog,'close', () => resolve(projectDeleteDialog.returnValue === 'delete'), { once: true });
    projectDeleteDialog.showModal();
  });
  if (!confirmed) return { cancelled: true };

  if (button) { button.disabled = true; button.textContent = 'Deleting…'; }
  status.classList.remove('error');
  status.textContent = `Deleting ${folder}…`;
  let deleteResult;
  try {
    const response = await fetch(workspaceFolder ? '/api/workspace/folder/delete' : '/api/workspace/projects/delete', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify(workspaceFolder ? { path: folder } : { folder }),
    });
    deleteResult = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(deleteResult.error || (response.status === 404
      ? 'The delete feature is not loaded by the server yet. Restart FullMeta, then refresh this page.'
      : `Could not delete the task (${response.status}).`));
  } catch (error) {
    status.textContent = error.message;
    status.classList.add('error');
    if (button) { button.disabled = false; button.textContent = 'Delete task'; }
    return { error: error.message };
  }

  let refreshError = '';
  try { await loadProjectLists(); } catch (error) { refreshError = error.message; }
  try { await refreshDocuments(folder); } catch (error) { refreshError = refreshError ? `${refreshError}; ${error.message}` : error.message; }
  if (refreshError) {
    projectModels=projectModels.filter(project=>String(project.id)!==String(id));
    renderProjectCards(projectModels,projectGrid,'No tasks yet.');
    status.textContent = `The task folder was deleted, but the listing could not be fully refreshed: ${refreshError}`;
    status.classList.add('error');
  } else status.textContent = `Deleted ${deleteResult.folder || deleteResult.path || folder} and refreshed the task list.`;
  return { deleted: true, id, folder: deleteResult.folder || deleteResult.path || folder };
}

async function deleteApplication(registration, card, button) {
  const {id,name,documentPath}=registration;
  container.querySelector('#application-delete-description').textContent =
    `Delete “${name}” (${documentPath})? Resource files and tasks will remain. Dependent tasks may open read-only.`;
  applicationDeleteDialog.returnValue = '';
  const confirmed = await new Promise(resolve => {
    listen(applicationDeleteDialog,'close', () => resolve(applicationDeleteDialog.returnValue === 'delete'), { once: true });
    applicationDeleteDialog.showModal();
  });
  if (!confirmed) return { cancelled: true };

  button.disabled = true;
  button.textContent = 'Deleting…';
  status.classList.remove('error');
  status.textContent = `Deleting ${documentPath}…`;
  let result;
  try {
    const response = await fetch('/api/applications/delete', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id, documentPath:registration.documentPath,parentFolder:activeScopeFolder }),
    });
    result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || (response.status === 404
      ? 'Restart the FullMeta server, then refresh this page to delete methods.'
      : `Could not delete the method (${response.status}).`));
  } catch (error) {
    status.textContent = error.message;
    status.classList.add('error');
    button.disabled = false;
    button.textContent = 'Delete method';
    return { error: error.message };
  }
  try {
    await setApplicationScope(activeScopeFolder);
    status.textContent = `Deleted ${result.folder} and removed it from the method catalog.`;
  } catch (error) {
    applicationRegistrations.delete(id);
    applicationPackages.delete(id);
    applicationRows=applicationRows.filter(entry=>entry.id!==id);renderApplicationsView();
    status.textContent = `Deleted ${result.folder}, but the method list could not be refreshed: ${error.message}`;
    status.classList.add('error');
  }
  return { deleted: true, id, folder: result.folder };
}

function requestDelete(dialogId, action) {
  if (pendingDeletes.has(dialogId)) throw new Error('This delete confirmation is already active.');
  const pending = Promise.resolve(action()).catch(error => { status.textContent = error.message; status.classList.add('error'); return { error: error.message }; });
  pendingDeletes.set(dialogId, pending);
  pending.finally(() => { if (pendingDeletes.get(dialogId) === pending) pendingDeletes.delete(dialogId); });
  return pending;
}



function renderProjectCards(models,grid,emptyMessage){
  if(launcherUiDisposed)return;
  const entries=models.map(project=>{const id=String(project.id),documents=Array.isArray(project.documents)?project.documents:[];return {id,title:projectTitle(project),applications:[...new Set(documents.map(document=>document.application))].map(id=>({id:id||'unknown',label:applicationRegistrations.get(id)?.name||id||'Unknown method'})),path:`${id}/`,href:documents.length?documentLoaderUrl(`${id}/${documents[0].file}`).href:new URL('loader.html',workspaceUrl).href};});
  const props={entries,emptyMessage,...projectViewCommands};
  if(projectSurface?.inspect().mounted)projectSurface.update(props);else projectSurface=mountLauncherProjects(grid,props);
}

async function loadProjectLists() {
  const response = await fetch('/api/models?folder=data', { cache: 'no-store' });
  if (!response.ok) throw new Error(`Could not refresh the task list (${response.status}).`);
  const listing = await response.json();
  const models = listing.models || [];
  if (!Array.isArray(models)) throw new Error('The task listing has no model rows.');
  projectModels = structuredClone(models);
  projectControls.clear();
  renderProjectCards(models, projectGrid, 'No tasks yet.');
  return models;
}

async function refreshProjects() {
  const button = container.querySelector('#refresh-projects');
  if (button.disabled) return { error: 'The task list is already being refreshed.' };
  button.disabled = true;
  button.textContent = 'Refreshing…';
  status.classList.remove('error');
  status.textContent = 'Refreshing tasks…';
  try {
    await loadProjectLists();
    status.textContent = 'Task list refreshed.';
    await refreshDocuments();
    return { refreshed: 'projects' };
  } catch (error) {
    status.textContent = error.message;
    status.classList.add('error');
    return { error: error.message };
  } finally {
    button.disabled = false;
    button.textContent = 'Refresh list';
  }
}
listen(container.querySelector('#refresh-projects'),'click', refreshProjects);

const launcherDialogIds = ['application-create', 'project-create', 'example-create', 'application-delete', 'project-delete', 'project-open'];
const preventSubmit = () => {};
const plainClick = { button: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, preventDefault: preventSubmit };
const visibleLauncherDialogs = () => launcherDialogIds.filter(id => byId(`${id}-dialog`).open);
function assertLauncherReady(dialogId = null) {
  if (creatingApplicationFolder || creatingProject || creatingExample || openingProject || container.querySelector('#refresh-projects').disabled) throw new Error('Wait for the active launcher operation to finish.');
  if (visibleLauncherDialogs().some(id => id !== dialogId)) throw new Error('Complete or cancel the visible launcher dialog first.');
  if ([...pendingDeletes.keys()].some(id => id !== dialogId)) throw new Error('Wait for the active delete operation to finish.');
}
function enabledControl(control, description) {
  if (!control?.isConnected || control.disabled || control.getAttribute('aria-disabled') === 'true') throw new Error(`${description} is unavailable in the current launcher state.`);
  return control;
}
function launcherDialog(id) {
  if (!launcherDialogIds.includes(id)) throw new Error('Choose a known launcher dialog.');
  return byId(`${id}-dialog`);
}

function inspectLauncher() {
  const dialogs = visibleLauncherDialogs().map(id => {
    const dialog = launcherDialog(id), form = dialog.querySelector('form');
    return { id, title: dialog.querySelector('h2')?.textContent || '', status: dialog.querySelector('[role="status"]')?.textContent || '', valid: form ? form.checkValidity() : null,
      fields: [...dialog.querySelectorAll('input,select')].map(control => ({ id: control.id, value: control.value, disabled: control.disabled, valid: control.checkValidity(), validationMessage: control.validationMessage || '', ...(control.tagName === 'SELECT' ? { choices: [...control.options].map(option => ({ value: option.value, label: option.textContent, disabled: option.disabled })) } : {}) })),
      ...(id === 'project-open' ? { project: structuredClone(projectChoices) } : {}) };
  });
  return { format: 'fullmeta-workspace-state/1',
    applications: [...applicationRegistrations.values()].map(registration => {
      const applicationPackage = applicationPackages.get(registration.id), controls = applicationControls.get(registration.id), idKey = profileProperty(applicationPackage, 'profileIdProperty', 'id'), labelKey = profileProperty(applicationPackage, 'profileLabelProperty', 'name');
      return { id: registration.id, name: registration.name, description: registration.description || '', schema: registration.schema, packageLoaded: Boolean(applicationPackage), profiles: availableProfiles(applicationPackage || {}).map(profile => ({ id: String(profile[idKey]), label: String(profile[labelKey] || profile[idKey]) })), actions: { edit: Boolean(controls?.edit), createProject: Boolean(controls?.create && !controls.create.disabled), delete: Boolean(controls?.delete && !controls.delete.disabled) }, error: controls?.card.querySelector('.launcher-status.error')?.textContent || null };
    }),
    projects: projectModels.map(project => ({ ...structuredClone(project), title: projectTitle(project), actions: { open: Boolean(projectControls.get(String(project.id))?.open), delete: Boolean(projectControls.get(String(project.id))?.delete && !projectControls.get(String(project.id)).delete.disabled) } })),
    dialogs, busy: { applicationCreate: creatingApplicationFolder, projectCreate: creatingProject, projectOpen: openingProject, projectRefresh: container.querySelector('#refresh-projects').disabled, deleting: [...pendingDeletes.keys()] },
    status: { text: status.textContent || '', error: status.classList.contains('error') },
    webmcp: workspaceRegistration?.status() || null,
    ...inspectExtra(),
  };
}

const launcherActions = Object.freeze({
  async refresh({ scope = 'all' } = {}) {
    assertLauncherReady();
    if (!['all', 'applications', 'projects'].includes(scope)) throw new Error('Choose methods, tasks or all to refresh.');
    if (scope === 'projects') return refreshProjects();
    try { await loadApplications(); if (scope === 'all') { const result = await refreshProjects(); if (result?.error) return result; } status.classList.remove('error'); status.textContent = scope === 'all' ? 'Components and task lists refreshed.' : 'Components refreshed.'; return { refreshed: scope }; }
    catch (error) { status.textContent = error.message; status.classList.add('error'); return { error: error.message }; }
  },
  async openApplication({ applicationId, action }) {
    assertLauncherReady(); const controls = applicationControls.get(applicationId);
    if (!controls || !['edit', 'create-project'].includes(action)) throw new Error('Choose an existing registered method card action.');
    const control = enabledControl(action === 'edit' ? controls.edit : controls.create, `${action} for ${applicationId}`);
    if (control.tagName === 'A') { const url = control.href; control.click(); return { navigating: true, url }; }
    await openProjectCreateDialog(applicationId, control); return { dialog: 'project-create', state: inspectLauncher() };
  },
  async openProject({ projectId }) {
    assertLauncherReady(); const entry = projectControls.get(projectId);
    if (!entry) throw new Error('Choose a task from the current workspace listing.');
    await showProjects();
    return openProject(entry.project, enabledControl(entry.open, 'Open task'), plainClick);
  },
  deleteProjectFolder({ folder, title, documentCount } = {}) {
    assertLauncherReady();
    if (typeof folder !== 'string' || folder==='.') throw new Error('Choose a task folder inside FullMeta.');
    if (title !== undefined && typeof title !== 'string') throw new Error('Task title must be text.');
    if (documentCount !== undefined && (!Number.isSafeInteger(documentCount) || documentCount < 0)) throw new Error('Task document count must be a non-negative integer.');
    const id = folder;
    const project = { ...(projectModels.find(candidate => String(candidate.id) === id) || { id, modelId: title || id, documents: [] }), folder };
    const entry = projectControls.get(id);
    requestDelete('project-delete', () => deleteProject(project, entry?.card || null, entry?.delete || null, documentCount));
    return { opened: 'project-delete', projectId: id, folder };
  },
  deleteWorkspaceFolder({ folder } = {}) {
    assertLauncherReady();
    if (typeof folder !== 'string' || folder==='.') throw new Error('Choose a folder inside FullMeta.');
    const id=folder, project={id,modelId:folder.split('/').at(-1),folder,documents:[]};
    requestDelete('project-delete',()=>deleteProject(project,null,null,undefined,true));
    return {opened:'project-delete',folder};
  },
  chooseModel({ file }) {
    assertLauncherReady('project-open');
    if (!projectOpenDialog.open || !projectChoices?.documents.some(document => document.file === file)) throw new Error('Choose a model file displayed in the current Open task dialog.');
    const link = [...container.querySelectorAll('#project-model-list a')].find(link => link.querySelector('.project-model-filename')?.textContent === file);
    enabledControl(link, 'Model file'); const url = link.href; link.click(); return { navigating: true, url };
  },
  async dialog({ dialog: id, action, applicationId, projectId, name, kind, profileId }) {
    const dialog = launcherDialog(id); assertLauncherReady(action === 'open' ? null : id);
    for (const [key, value] of Object.entries({ applicationId, projectId, name, kind, profileId })) if (value !== undefined && typeof value !== 'string') throw new Error(`${key} must be text.`);
    if (action === 'open') {
      if (visibleLauncherDialogs().length) throw new Error('A launcher dialog is already open.');
      if (id === 'application-create') openApplicationCreateDialog();
      else if (id === 'project-create') return launcherActions.openApplication({ applicationId, action: 'create-project' });
      else if (id === 'application-delete') { const controls = applicationControls.get(applicationId); if (!controls) throw new Error('Choose a method from the current catalog.'); enabledControl(controls.delete, 'Delete method'); requestDelete(id, () => deleteApplication(applicationRegistrations.get(applicationId), controls.card, controls.delete)); }
      else if (id === 'project-delete') { const entry = projectControls.get(projectId); if (!entry) throw new Error('Choose a task from the current listing.'); enabledControl(entry.delete, 'Delete task'); requestDelete(id, () => deleteProject(entry.project, entry.card, entry.delete)); }
      else throw new Error('Use Open task to display its model-choice dialog.');
      return { opened: id, state: inspectLauncher() };
    }
    if (!dialog.open) throw new Error('Open this launcher dialog first.');
    if (action === 'update') {
      if (id === 'application-create') {
        if (kind !== undefined) {
          enabledControl(componentKind, 'Component type');
          if (!['module','method'].includes(kind)) throw new Error('Choose Method or Module.');
          componentKind.value = kind;
        }
        if (name !== undefined) { enabledControl(applicationCreateName, 'Component name'); applicationCreateName.value = name; updateApplicationCreateName(); }
      }
      else if (id === 'project-create') {
        if (profileId !== undefined && ![...projectCreateProfile.options].some(option => option.value === profileId && !option.disabled)) throw new Error('Choose a profile offered by this method.');
        if (profileId !== undefined) { enabledControl(projectCreateProfile, 'Model profile'); projectCreateProfile.value = profileId; updateProjectCreateProfile(); }
        if (projectId !== undefined) { enabledControl(projectCreateId, 'Task folder'); projectCreateId.value = projectId; updateProjectCreateId(); }
      } else throw new Error('Only creation dialogs have editable form fields.');
      return { updated: id, state: inspectLauncher() };
    }
    if (action === 'cancel') { const pending = pendingDeletes.get(id); enabledControl(byId(`${id}-cancel`), 'Cancel').click(); return pending ? await pending : { cancelled: true }; }
    if (action === 'submit') {
      enabledControl(byId(`${id}-confirm`), 'Submit');
      if (id === 'application-create') return submitApplicationCreate({ preventDefault: preventSubmit });
      if (id === 'project-create') return submitProjectCreate({ preventDefault: preventSubmit });
      const pending = pendingDeletes.get(id); if (!pending) throw new Error('Request a delete confirmation before submitting it.');
      byId(`${id}-confirm`).click(); return await pending;
    }
    throw new Error('Choose a supported launcher dialog action.');
  },
});

const launcherWebMcpTools = createLauncherWebMcpTools({ inspect: inspectLauncher, actions: launcherActions });
const projectForFolder=folder=>{if(typeof folder!=='string'||folder==='.')return null;const id=folder,project=projectModels.find(project=>String(project.id)===id),controls=projectControls.get(id);return project&&controls?.delete&&!controls.delete.disabled?{id,title:projectTitle(project),documentCount:Array.isArray(project.documents)?project.documents.length:0}:null;};
function registerLauncherWebMcp() { if(lifetime.signal.aborted)return Promise.resolve({state:'disposed'});workspaceRegistration?.dispose(); workspaceRegistration = registerWebMcpTools({ document, navigator, tools: [...launcherWebMcpTools,...extraTools] }); return workspaceRegistration.ready; }
function disposeLauncherWebMcp() { workspaceRegistration?.dispose(); }
function launcherWebMcpStatus() { return workspaceRegistration?.status() || null; }
listen(window,'pagehide', disposeLauncherWebMcp);
listen(window,'pageshow', event => { if (event.persisted) void registerLauncherWebMcp(); });

const ready=(async()=>{
const startupResults = await Promise.allSettled([loadApplications(), loadProjectLists()]);
const startupErrors = startupResults.filter(result => result.status === 'rejected')
  .map(result => result.reason?.message || String(result.reason));
if (startupErrors.length) {
  status.textContent = startupErrors.join(' ');
  status.classList.add('error');
} else {
  status.textContent = '';
}
await registerLauncherWebMcp();
return inspectLauncher();
})();
return Object.freeze({ready,inspect:inspectLauncher,assertReady:assertLauncherReady,projectForFolder,setApplicationScope,actions:launcherActions,tools:launcherWebMcpTools,webMcpStatus:launcherWebMcpStatus,dispose(){if(launcherUiDisposed)return;for(const id of launcherDialogIds){const dialog=launcherDialog(id);if(dialog?.open)dialog.close('cancel');}disposeLauncherWebMcp();disposeLauncherUi();lifetime.abort();applicationSurface?.dispose();projectSurface?.dispose();modelChoiceSurface?.dispose();profileSurface?.dispose();}});
}


