// Run with Node after changing the validation language. No generation at editor startup.
import {readFile, writeFile} from 'node:fs/promises';
import {declarativeValidationDefinitions, declarativeValidationProgramSchema} from './declarative-schema.js';

const file = new URL('./validation-program.schema.json', import.meta.url);
const schema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://fullmeta.local/platform/ui/widgets/validation-program/validation-program.schema.json',
  'x-fullmeta-schema': 'method',
  title: 'Validation program',
  $comment: 'Generated from declarative-schema.js by generate-validation-schema.mjs.',
  $defs: declarativeValidationDefinitions,
  ...declarativeValidationProgramSchema,
};
const text = JSON.stringify(schema, null, 2) + '\n';
if (process.argv.includes('--check')) {
  if (await readFile(file,'utf8') !== text) throw new Error('Run generate-validation-schema.mjs to refresh the validation contract.');
} else {
  await writeFile(file, text);
}
