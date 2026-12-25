// The header owns its text. Keep draft and selection changes independent.
export function createSettingsSurface(panel, mount, title) {
  let draft = 'saved';
  panel.dataset.draftState = draft;
  return {
    update(patch) {
      const nextTitle = patch.title === undefined ? title : String(patch.title ?? '');
      const nextDraft = patch.draft ?? draft;
      if (nextTitle === title && nextDraft === draft) return;
      title = nextTitle;
      draft = nextDraft;
      panel.dataset.draftState = draft;
      mount.update({title, draft});
    },
    dispose: () => mount.dispose(),
  };
}

export function updateSettingsPanel(sessionContext, patch) {
  const setText = (selector, value) => {
    if (value === undefined) return;
    const node = sessionContext.$(selector);
    if (node) node.textContent = value;
  };
  if (sessionContext.settingsSurface) sessionContext.settingsSurface.update(patch);
  else setText('#selection-title', patch.title);
  setText('#selection-path', patch.path);
  setText('#editor-note', patch.note);
}

export function updateSelectionActionVisibility(sessionContext){
  for(const button of (sessionContext.$('#application-selection-actions') || document).querySelectorAll('[data-model-editor-selection-action]'))button.classList.add('hidden');
  if(sessionContext.currentTab!=='settings'||!sessionContext.selectedPath)return;
  const selected=sessionContext.selectedDocumentValue();
  for(const binding of sessionContext.activeApplicationPackage?.actionBindings||[]){
    if(!binding.when||!sessionContext.modelEditorSelectionMatches(binding.when,sessionContext.selectedPath,selected))continue;
    const button=sessionContext.$(binding.selector);if(button){button.textContent=binding.label;button.classList.remove('hidden');}
  }
}

