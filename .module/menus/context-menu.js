import React from '../shared/react/react-runtime.js';

/** Only open menus own listeners. Callers supply the items and their commands. */
export function useContextMenu() {
  const [menu, setMenu] = React.useState(null);
  const popup = React.useRef(null);
  function open(event, data = {}) {
    event.preventDefault();
    event.stopPropagation();
    const anchor = event.currentTarget;
    const rect = anchor.getBoundingClientRect();
    const keyboard = event.type === 'keydown';
    setMenu({ ...data, anchor, x: keyboard ? rect.left : event.clientX, y: keyboard ? rect.bottom : event.clientY });
  }
  React.useLayoutEffect(() => {
    if (!menu || !popup.current) return;
    const element = popup.current;
    const doc = element.ownerDocument;
    const rect = element.getBoundingClientRect();
    element.style.left = Math.max(0, Math.min(menu.x, doc.documentElement.clientWidth - rect.width)) + 'px';
    element.style.top = Math.max(0, Math.min(menu.y, doc.documentElement.clientHeight - rect.height)) + 'px';
    element.querySelector('[role="menuitem"]:not(:disabled)')?.focus({preventScroll:true});
    const outside = event => { if (!element.contains(event.target)) setMenu(null); };
    const escape = event => {
      if (event.key === 'Escape') {
        setMenu(null);
        menu.anchor.focus({preventScroll:true});
      }
    };
    doc.addEventListener('pointerdown', outside, true);
    doc.addEventListener('contextmenu', outside, true);
    doc.addEventListener('keydown', escape);
    return () => {
      doc.removeEventListener('pointerdown', outside, true);
      doc.removeEventListener('contextmenu', outside, true);
      doc.removeEventListener('keydown', escape);
    };
  }, [menu]);
  return { menu, open, close: () => setMenu(null), popup };
}
