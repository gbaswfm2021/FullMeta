// View-only support for the shared rigid-contact authoring contract. Physical
// quantities are deliberately blank: they are an invalid Settings draft until
// supplied and validated through the normal editor Apply transaction.
const quantity = unit => ({expression:'',unit});

export function emptyRigidContactDraft() {
  const point = () => [quantity('m'),quantity('m'),quantity('m')];
  return {schema:'fullmeta-rigid-sphere-contact-authoring/1', selectionId:'',
    surface:{type:''}, center0:point(), centerIncrement:point(), radius:quantity('m'),
    penalty:quantity('N/m^3'), continuationFactors:[0]};
}

/** Only a declared stationary formulation receives the opt-in editor control. */
export function projectRigidContactSettings({properties,schema,scenarioPackage,profileId,study,formulation}) {
  if (!properties?.rigidSphereContact) return;
  const field=structuredClone(schema.$defs.rigidSphereContact);
  const available=study?.type==='stationary'
    && schema['x-fem-capabilities']?.study?.rigidSphereContactByProfile?.[profileId]===true
    && scenarioPackage?.preparedNonlinearSolid?.[formulation]?.rigidSphereContact===true;
  const ui=field['x-fullmeta-ui-behavior'];
  ui.payload.presentation||={};
  if (available) {
    delete ui.payload.presentation.hidden;
    ui.payload.presentation.optionalToggleLabel='Add rigid contact (required inputs)';
    field.default=emptyRigidContactDraft();
  } else ui.payload.presentation.hidden=true;
  properties.rigidSphereContact=field;
}

export function changeRigidContactSettings({draft,path}) {
  const contact=draft?.rigidSphereContact;
  if (!contact) return false;
  if (JSON.stringify(path)===JSON.stringify(['rigidSphereContact','schema'])) {
    if (contact.schema==='fullmeta-rigid-sphere-contact-authoring/1') {
      // Version /1 has no integration field; remove it when returning from /2.
      delete contact.integration;
    } else if (contact.schema==='fullmeta-rigid-sphere-contact-authoring/2'&&!contact.integration) {
      // Preserve the familiar order-specific rule as an explicit, editable
      // /2 setting when the user opts into the versioned integration contract.
      const quadratic=Number(draft.discretization?.elementOrder)===2;
      contact.integration={rule:quadratic?'triangle7':'triangle3',subdivisions:1};
    }
    return true;
  }
  if (JSON.stringify(path)!==JSON.stringify(['rigidSphereContact','surface','type'])) return false;
  const surface=contact.surface;
  if (!surface) return false;
  if (surface.type==='sphere') {
    delete surface.poleAxis;
    delete surface.equatorTolerance;
  } else if (surface.type==='hemisphere') {
    surface.poleAxis||=[0,0,0];
    surface.equatorTolerance||=quantity('m');
  }
  return true;
}
