import React from '../shared/react/react-runtime.js';
import { renderDocumentationMarkdown, typesetDocumentationMath } from './documentation-markdown.js';

export function DocumentationMarkdown({ text, path, workspaceRoot }) {
  const article = React.useRef(null);
  React.useLayoutEffect(() => {
    const container = article.current;
    const root = new URL(workspaceRoot || '/', window.location.href);
    renderDocumentationMarkdown(container, text, { path, workspaceRoot: root.href, openLinksInNewTab: true });
    void typesetDocumentationMath(container).catch(() => {});
  }, [text, path, workspaceRoot]);
  return React.createElement('article', { className: 'standard-documentation', ref: article });
}

export { documentationViewerUrl } from './documentation-markdown.js';
