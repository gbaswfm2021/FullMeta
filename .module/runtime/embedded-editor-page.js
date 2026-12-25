import {mountRegisteredEditor} from './editor-host.js';
import {embeddedNativeAction} from './embedded-native-action.js';

const parameters = new URLSearchParams(location.search);
const token = parameters.get('session');
const modelPath = parameters.get('model');
const container = document.querySelector('#editor-host');
const send = value => window.parent.postMessage({format:'fullmeta-embedded-editor/1',token,...value},location.origin);

try {
  if (window.parent === window || !/^[a-f0-9]{32}$/.test(token || '') || !modelPath)
    throw new Error('An embedded editor needs its owning page and a document.');
  const editor = await mountRegisteredEditor(container,{modelPath});
  const session = editor?.session;
  if (!session || typeof session.inspect !== 'function' || typeof session.snapshot !== 'function' || typeof session.dispatch !== 'function')
    throw new Error('This editor does not expose the host command session.');
  if (session.inspect()?.document?.path!==modelPath) throw new Error('The selected document could not be opened in the embedded editor.');
  let disposed = false;
  window.addEventListener('message',async event=>{
    const message=event.data;
    if (event.origin!==location.origin || event.source!==window.parent || message?.format!=='fullmeta-embedded-editor/1'
      || message.token!==token || typeof message.requestId!=='string') return;
    try {
      if (disposed) throw new Error('The embedded editor is disposed.');
      let value;
      if (message.method==='inspect') value=session.inspect();
      else if (message.method==='snapshot') value=session.snapshot();
      else if (message.method==='dispatch') {
        if (typeof message.command!=='string' || message.command==='dialog.restoreControls' || !session.commands().includes(message.command))
          throw new Error('Choose a public command offered by this editor.');
        if (!Number.isSafeInteger(message.expectedRevision) || message.expectedRevision<0)
          throw new Error('A current editing revision is required.');
        value=await session.dispatch(message.command,message.args||{},{expectedRevision:message.expectedRevision});
      } else if (message.method==='nativeAction') {
        const initial=session.inspect();
        const operation=initial.nativeOperations?.actions?.find(item=>item.id===message.action)?.execution?.operation;
        const observe=event=>{const detail=event.detail;
          if(event.target===container && detail?.operationId && detail.action===operation){
            const view=session.inspect();send({event:'operation',requestId:message.requestId,operation:{...detail,
              document:view.document,selection:view.selection}});
          }};
        container.addEventListener('fullmeta-native-operation-start',observe);
        try{value=await embeddedNativeAction(session,{action:message.action,expectedRevision:message.expectedRevision});}
        finally{container.removeEventListener('fullmeta-native-operation-start',observe);}
      }
      else if (message.method==='dispose') { editor.dispose(); disposed=true; value={disposed:true}; }
      else throw new Error('Unknown embedded editor request.');
      send({requestId:message.requestId,value});
    } catch(error) {
      send({requestId:message.requestId,error:{message:String(error?.message||error),cancelled:Boolean(error?.cancelled),
        ...(Array.isArray(error?.diagnostics)?{diagnostics:error.diagnostics}:{})}});
    }
  });
  send({event:'ready'});
} catch(error) {
  container.replaceChildren();
  const message=document.createElement('p');message.setAttribute('role','alert');message.textContent=String(error?.message||error);container.append(message);
  if (window.parent!==window && token) send({event:'failed',message:message.textContent});
}
