/** Validate discovered API opt-ins against the fresh in-memory authority before publication. */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createNativeOperationResolver } from '@fullmeta/core/runtime/native-operation-contract.js';
import { compileNativeOperationArtifacts } from './generate-native-operations.mjs';
export async function checkNativeOperationBindings({ root, inputs, authority, digest }) {
  const bindings = [];
  for (const file of inputs.filter(file => file.endsWith('.schema.json'))) {
    const document = JSON.parse(await readFile(file, 'utf8')), runtime = document?.['x-fullmeta-runtime'];
    let selectedAuthority = authority, selectedDigest = digest;
    if (runtime?.operationRegistry !== undefined) {
      if (typeof runtime.operationRegistry !== 'string' || !/^[A-Za-z0-9_-][A-Za-z0-9_.-]*\.json$/.test(runtime.operationRegistry)) throw new Error(`${file}: operation registry must be a sibling JSON filename.`);
      const bytes = await readFile(path.join(path.dirname(file), runtime.operationRegistry));
      const compiled = compileNativeOperationArtifacts(bytes);
      selectedAuthority = compiled.authority; selectedDigest = compiled.digest;
    }
    const resolver = selectedAuthority ? createNativeOperationResolver(selectedAuthority, selectedDigest) : null;
    for (const [name, contract] of Object.entries(runtime?.editorApi || {})) if (contract?.operationContract !== undefined) {
      try {
        if (!resolver) throw new Error('Native bindings require the authoritative native operation contract file.');
        const normalized = resolver.normalizeApi(contract), registry = runtime.externalPrograms?.[normalized.externalProgram.registryId];
        if (!registry || !Array.isArray(registry.allowedEntries) || !registry.allowedEntries.includes(normalized.externalProgram.entry)) throw new Error('The declared external-program registry does not allow this operation entry.');
        bindings.push({ source: path.relative(root, file).replaceAll('\\', '/'), api: name, operation: normalized.operationContract.id, registryId: normalized.externalProgram.registryId });
      } catch (error) { throw new Error(`${path.relative(root, file)} x-fullmeta-runtime/editorApi/${name}: ${error.message}`); }
    }
  }
  return { status: 'passed', bindings };
}
