// Reposition the original SVG artwork. Always measure deltas from the
// exported page, so Apply, Undo and Redo never accumulate rounding errors.
export function panelPreview(svg, result, model) {
  const page = model.page[0];
  const style = {...page, ...result.publication};
  const entries = model.panels.map((panel, i) => {
    const group = svg.querySelector('#psP' + i);
    const bounds = result.boxes[panel.symbol]?.[0];
    if (!group || !bounds || panel.repeatBy) return null;
    const title = group.querySelector('#psT' + i);
    const glyphs = title?.querySelector('g[transform]');
    const origin = glyphs?.transform.baseVal[0]?.matrix;
    const x = origin?.e ?? bounds[0];
    const y = origin?.f ?? bounds[1] - 6;
    const nodes = [group];
    // A legend inside an axes group already moves with it. External
    // colour bars and page annotations may instead be siblings.
    for (const [items, prefix] of [[model.decorations,'psD'],[model.layers,'psL']]) {
      items.forEach((item, j) => {
        if (item.attachTo !== panel.symbol) return;
        for (const node of svg.querySelectorAll('[id^="'+prefix+j+'"]')) {
          if (parseInt(node.id.slice(3)) === j && !node.closest('[id^="psP"]')) nodes.push(node);
        }
      });
    }
    return {group, title, x, y, ink:glyphs?.style.fill, bounds:[...bounds],
      nodes:nodes.map(node=>[node,node.getAttribute('transform') || ''])};
  });

  return function update(next) {
    next.panels.forEach((panel, i) => {
      const entry = entries[i], before = model.panels[i];
      if (!entry || before?.id !== panel.id) return;
      const {group,title,x,y,ink,bounds,nodes} = entry;
      const [left,bottom,width,height] = numbers(before.rect);
      const [u,v,w,h] = numbers(panel.rect);
      if (panel.rect !== before.rect && [left,bottom,width,height,u,v,w,h].every(Number.isFinite)
          && Math.min(width,height,w,h)>0) {
        const dx = (u-left)*72*page.width;
        const dy = (bottom+height-v-h)*72*page.height;
        const sx = w/width, sy = h/height;
        const [bx,by,bw,bh] = bounds;
        result.boxes[before.symbol][0] = [bx+dx,by+dy,bw*sx,bh*sy];
        const transform = 'matrix('+[sx,0,0,sy,dx+bx*(1-sx),dy+by*(1-sy)].join(' ')+')';
        for (const [node, original] of nodes) node.setAttribute('transform',transform+' '+original);
      } else {
        result.boxes[before.symbol][0] = [...bounds];
        for (const [node, original] of nodes) {
          if (original) node.setAttribute('transform',original);
          else node.removeAttribute('transform');
        }
      }

      // Matplotlib exports titles as glyph paths. Keep their definitions
      // intact because other parts of the SVG can reference those glyphs.
      entry.text?.remove();
      if (title) title.style.display = panel.title === before.title ? '' : 'none';
      if (panel.title === before.title || !panel.title) return;
      const text = entry.text = document.createElementNS(svg.namespaceURI,'text');
      text.id = 'psT'+i+'-edit';
      text.setAttribute('x',x);
      text.setAttribute('y',y);
      text.style.whiteSpace = 'pre';
      text.setAttribute('font-family',(style.family || 'DejaVu Sans')+', sans-serif');
      text.setAttribute('font-size',page.fontSize*(style.titleRatio || 1.08));
      text.setAttribute('font-weight',(style.labelWeight || style.headingWeight || 'bold').toLowerCase());
      text.setAttribute('fill',ink || style.ink || '#152f4c');
      text.textContent = panel.title;
      group.append(text);
    });
  };
}

function numbers(rect) {
  return String(rect).replace(/[\[\]]/g,'').split(',').map(Number);
}
