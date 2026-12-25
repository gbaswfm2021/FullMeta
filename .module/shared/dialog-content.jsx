import React from './react/react-runtime.js';

/** @param {Record<string, any>} props */
export function DialogContent({title,children,close,closeLabel='×',actions,buttonClass}) {
  return <div className="schema-bulk-content">
    <header className="schema-validation-dialog-head"><h2>{title}</h2>
      <button type="button" className={buttonClass} aria-label={closeLabel==='×'?'Close dialog':undefined} onClick={close}>{closeLabel}</button>
    </header>
    <div className="schema-bulk-body">{children}</div>
    <footer className="schema-validation-dialog-actions">
      {actions.map(({label,disabled,onClick})=><button key={label} type="button" className={buttonClass} disabled={disabled} onClick={onClick}>{label}</button>)}
    </footer>
  </div>;
}
