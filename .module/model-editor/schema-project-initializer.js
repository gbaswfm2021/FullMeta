import { toolActions } from "./tools.js";
import {
  genericSchemaBasicsIssue, genericProjectEditingIssue, genericProjectCreationIssue,
  genericProjectRootContractIssue, schemaApplicationRuntimeIssue
} from '../application/task-initializer.js';
export * from '../application/task-initializer.js';

const { schemaGeneratedOwnershipIssue } = toolActions;

/** Readiness for the editor's schema-authored project path. */
export function schemaAuthoringReadiness(schema) {
  const applicationId = schema?.properties?.application?.const;
  const basics = genericSchemaBasicsIssue(schema) || schemaGeneratedOwnershipIssue(schema, schema);
  const editing = basics || genericProjectEditingIssue(schema);
  const runtimeIssue = schemaApplicationRuntimeIssue(schema, applicationId);
  const usesRegisteredRuntime = schema?.["x-fullmeta-runtime"]?.schema === "fullmeta-model-runtime/1";
  const creation = basics || (usesRegisteredRuntime
    ? runtimeIssue || genericProjectRootContractIssue(schema)
    : genericProjectCreationIssue(schema));
  return [
    { id: "schema", label: "Schema editable", ready: !basics, issue: basics },
    { id: "editing", label: "Task editing ready", ready: !editing, issue: editing },
    { id: "creation", label: "Task creation ready", ready: !creation, issue: creation },
    { id: "runtime", label: "Method runtime ready", ready: !runtimeIssue, issue: runtimeIssue },
  ];
}
