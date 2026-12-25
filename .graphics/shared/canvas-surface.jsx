/** Canvas ownership and resize lifecycle are React presentation responsibilities. */
import React, { useLayoutEffect, useRef } from '@fullmeta/module/ui.js';

/** @param {Record<string, any>} props */
export function CanvasSurface({ draw, options = {}, label = 'Graphics view', width = 640, height = 360,
  className = '', style, onDraw, onError, ...events }) {
  const reference = useRef(null);
  useLayoutEffect(() => {
    const canvas = reference.current;
    let active = true;
    const render = () => {
      if (!active) return;
      try { const result = draw?.({ ...options, canvas }); onDraw?.(result, canvas); }
      catch (error) { if (onError) onError(error); else throw error; }
    };
    render();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(render) : null;
    observer?.observe(canvas);
    if (!observer) globalThis.addEventListener?.('resize', render);
    return () => { active = false; observer?.disconnect(); if (!observer) globalThis.removeEventListener?.('resize', render); };
  }, [draw, options, onDraw, onError]);
  return <canvas ref={reference} className={className} role="img" aria-label={label} width={width} height={height}
    style={{ display: 'block', width: '100%', height, ...style }} {...events} />;
}
