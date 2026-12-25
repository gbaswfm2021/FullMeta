/** JSX-aware syntax parser used by boundary checks; JSX does not bypass imports. */
import { Parser } from 'acorn';
import jsx from 'acorn-jsx';
const FrontendParser = Parser.extend(jsx());

export function parseFrontendModule(source, options = {}) {
  return FrontendParser.parse(source, { ecmaVersion: 'latest', sourceType: 'module', ...options });
}
