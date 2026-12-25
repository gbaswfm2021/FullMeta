import {mountDiagram} from '@fullmeta/graphics/diagram/widget.js';

const examples = {
  'Component dependencies': `SELECT source_component AS source, target_component AS target,
       COUNT(*) AS weight
FROM component_links
WHERE source_component <> target_component
  AND source_component <> '' AND target_component <> ''
  AND (instr(source, :prefix) = 1 OR instr(target, :prefix) = 1)
GROUP BY source_component, target_component
ORDER BY weight DESC, 1, 2`,
  'Code size by component': `SELECT component, COUNT(*) AS files, SUM(lines) AS lines,
       SUM(nonblank) AS nonblank, SUM(bytes) AS bytes
FROM code_size GROUP BY component ORDER BY component`,
  'Factorization review': `SELECT category, source, target, reason FROM factorization ORDER BY category, source, target`,
  'Most callers': `SELECT f.file, f.qualified, f.line, COUNT(DISTINCT c.caller) AS callers
FROM functions f JOIN calls c ON c.callee = f.id
WHERE instr(f.file, :prefix) = 1
GROUP BY f.id
ORDER BY callers DESC, f.id`,
  'Indexed files': `SELECT path, kind, bytes FROM nodes
WHERE instr(path, :prefix) = 1
ORDER BY path`
};
const reference = `<h2>Query reference</h2>
<p>Run one read-only SQLite SELECT, optionally with WITH. The index covers FullMeta. Bind <code>:scope</code> for this document’s folder or <code>:prefix</code> for its path with a trailing slash. Both are empty at the root.</p>
<pre>nodes(path, kind, bytes, modified)
links(source, relation, declared, target, status)
functions(id, file, name, qualified, line, col, end_line)
calls(caller, line, col, expression, callee, status)
components(path)
code_size(path, component, lines, nonblank, bytes) — current focus
factorization(category, source, target, reason) — current focus
component_links(source_component, target_component,
                source, target, relation, state, circular)</pre>
<p>Join caller and callee to functions.id. Component links count observed file pairs, including internal pairs. Empty component names mean unassigned files.</p>
<p>Return <code>source</code> and <code>target</code> to draw arrows. Optional <code>weight</code> controls brightness. Each page shows up to 100 rows. Use ORDER BY for stable paging.</p>
<p>Queries travel in the request URL. Avoid sensitive text. The encoded SQL field allows 2,048 bytes. Execution is limited to three seconds and a subset of SQLite functions.</p>`;

export function mountQuery({root,helpActions,add,file,begin,factorScope}){
  const dialog=add(root,'dialog','');
  dialog.id='graphQuery';
  dialog.innerHTML=`<style>
  #graphQuery,#graphHelp{width:min(720px,94vw);padding:20px;line-height:1.5}
  #graphQuery h2,#graphHelp h2{margin:0 0 12px}
  #graphQuery textarea,#graphHelp pre{background:#0c1521;color:#c5edff;font:14px/1.55 monospace;padding:12px;overflow:auto}
  #graphQuery textarea{resize:vertical;box-sizing:border-box;min-height:120px}
  #graphQuery .buttons,#graphHelp .buttons{display:flex;gap:8px;margin-top:10px}
  #graphQuery button[type=submit]{background:#13514e}
  .kgQueryTable{overflow:auto;flex:1;min-height:0}
  .kgQueryTable table{width:100%;text-align:left;font-size:13px;border-spacing:0}
  .kgQueryTable :is(th,td){padding:6px 10px;border-bottom:1px solid #273b52;white-space:pre}
  .kgQueryTable th{position:sticky;top:0;background:#192b40;color:#97e2f7}
  </style><form><h2>Query metadata</h2>
  <label>Examples<select><option value="">Choose an example…</option></select></label>
  <label>Read-only SQLite<textarea rows="9" required spellcheck="false"></textarea></label>
  <small></small><div class="buttons"><button type="button" id="sqlHelp">Reference</button>
  <button type="button" id="sqlCancel">Cancel</button><button type="submit">Run query</button></div></form>`;
  const help=add(root,'dialog','');
  help.id='graphHelp';
  function show(html){
    help.innerHTML=html;
    add(add(help,'div',''),'button','Close',()=>help.close()).parentElement.className='buttons';
    help.showModal();
  }
  function menu(title,html){
    const button=add(helpActions,'button',title,()=>show(html));
    button.className='button';button.setAttribute('role','menuitem');
  }
  menu('Using Knowledge Graph',`<h2>Using Knowledge Graph</h2>
    <p>Start with the folder containing the metadata document. Use Folder focus to inspect a different folder. Choose Declaration focus to see a top-level declaration across that subtree. Entries are grouped by declaring component. Select a component to see its entries or an arrow to see the connections between entries. Promote to explore files and calls. Registrations appear inside the expanded component. Other declarations show their documents and indexed targets. A Task folder also shows entry points used by its interpreters and their parent definitions. The diagram places dependencies below their users where possible. Links trace imports, includes and indexed calls through private files until the next entry. Explicit editor bindings also count. Boundary links highlights direct imports outside public entries with pink dashed arrows. Select one to review the file pairs. Shared code reveals the first files reached from more than one entry. Review these for reuse or direct access to internal code. Registrations show which document provides an entry. Dashed ID matches are exact name matches in other declarations, not proof of a call. Select a box or an arrow for file evidence. Clear the selection with × to return to the folder diagram. Arrows point to dependencies. Brighter arrows indicate more file pairs.</p>
    <p>Select a box or arrow for a closer look below. Select a file link to see indexed calls. Promote moves a detail into the upper pane. Back returns to the previous view.</p>
    <p>Code size shows current source counts by component and file. Check factorization lists reuse candidates for the current focus. Select a finding to inspect the files. Check dependencies lists issues such as undeclared links and cycles. Refresh reloads the current index. Query lets you inspect the same index using SQL.</p>`);
  menu('Query reference',reference);
  menu('About FullMeta','<h2>FullMeta</h2><p>Knowledge Graph explores documents, components, files and function calls in the FullMeta metadata index.</p>');
  const field=dialog.querySelector('textarea'),select=dialog.querySelector('select');
  for(const key of Object.keys(examples))add(select,'option',key);
  field.value=Object.values(examples)[0];
  select.onchange=()=>{if(select.value)field.value=examples[select.value];select.value=''};
  dialog.querySelector('small').textContent='Document folder · '+(file.split('/').slice(0,-1).join('/')||'FullMeta');
  dialog.querySelector('#sqlHelp').onclick=()=>show(reference);
  dialog.querySelector('#sqlCancel').onclick=()=>dialog.close();
  root.querySelector('#query').onclick=()=>{dialog.showModal();field.focus()};
  dialog.querySelector('form').onsubmit=e=>{e.preventDefault();dialog.close();run(field.value,0)};
  async function run(sql,offset,mode){
    let graph,drawing;
    const {panel,status,signal}=begin(()=>graph?.dispose(),()=>graph&&({model:drawing,box:graph.box()}));
    panel.textContent='Running query…';
    try{
      const search=JSON.stringify(sql);
      if(new TextEncoder().encode(search).length>2048)throw Error('Query exceeds 2,048 bytes.');
      const q=new URLSearchParams({document:file,level:'query',search,offset,...factorScope()});
      const response=await fetch('/api/metadata/graph?'+q,{signal,cache:'no-store'});
      if(!response.ok)throw Error('Query request failed ('+response.status+').');
      const data=await response.json();
      if(signal.aborted)return;
      if(data.error)throw Error(data.error);
      const {columns,rows,total,size}=data;
      const [a,b,w]=['source','target','weight'].map(key=>columns.findIndex(x=>x.toLowerCase()===key));
      const drawable=rows.length&&rows.every(row=>row[a]!=null&&row[b]!=null);
      panel.replaceChildren();
      const nav=add(panel,'div','');nav.className='archTools';
      add(nav,'small',rows.length?(offset+1)+'–'+(offset+rows.length)+' of '+total+' rows':'No rows');
      if(total>size){
        add(nav,'button','Previous',()=>run(sql,offset-size,mode)).disabled=!offset;
        add(nav,'button','Next',()=>run(sql,offset+size,mode)).disabled=offset+size>=total;
      }
      const toggle=add(nav,'button','',()=>paint(!mode));
      toggle.hidden=!drawable;
      const svg=add(nav,'button','Export SVG',()=>graph.download());
      const view=add(panel,'div','');
      function paint(draw){
        graph?.dispose();graph=null;view.replaceChildren();view.className='';
        svg.hidden=!draw;mode=draw;toggle.textContent=draw?'Table':'Diagram';
        status.textContent=draw?'Diagram of this page · Select Table for all columns':'';
        if(draw){
          const edges=rows.map(r=>({from:String(r[a]),to:String(r[b]),weight:Number(r[w])||1}));
          const nodes=[...new Set(edges.flatMap(e=>[e.from,e.to]))].map(id=>({id,label:id.split('/').pop()||id||'(empty)',tooltip:id}));
          graph=mountDiagram(view,{label:'Query results',filename:'query'});
          drawing={nodes,edges};graph.render(drawing);
        }else{
          view.className='kgQueryTable';
          const table=add(view,'table','');
          const header=table.createTHead().insertRow();
          for(const name of columns)add(header,'th',name);
          const body=table.createTBody();
          for(const row of rows){
            const tr=body.insertRow();
            for(const value of row)add(tr,'td',value??'NULL');
          }
        }
      }
      paint(Boolean(drawable&&(mode??true)));
    }catch(error){if(!signal.aborted)panel.textContent=error.message+' Open Query to edit the statement.'}
  }
}
