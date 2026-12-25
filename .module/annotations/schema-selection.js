// Editor presentation is applied only when the editor requests a schema.
import {runtimeSchema, withFieldBehaviors} from './schema-runtime.js';
import * as selection from '@fullmeta/core/schema/selection.js';
export {loadOrdinarySchemaDocuments,loadWorkspaceJson} from '@fullmeta/core/schema/reader.js';

const present = select => (url, root, options) =>
  select(url, root, {...options, runtimeSchema, withFieldBehaviors});
export const loadSchemaSelection = present(selection.loadSchemaSelection);
export const loadSchemaDocuments = present(selection.loadSchemaDocuments);
export const loadExtendedSchema = present(selection.loadExtendedSchema);
