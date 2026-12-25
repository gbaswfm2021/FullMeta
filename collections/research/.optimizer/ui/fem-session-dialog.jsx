import React from '@fullmeta/module/shared/react/react-runtime.js';
import {mountReactComponent} from '@fullmeta/module/shared/react/mount.js';

function FemSessionDialog({message,canClose,onClose}) {
  return <dialog aria-labelledby="optimizer-fem-dialog-title" style={{width:'96vw',height:'94vh',maxWidth:'none',maxHeight:'none',padding:0,border:'1px solid #526173',background:'#0b1018',color:'#edf4fb'}}>
    <div style={{display:'flex',flexDirection:'column',height:'100%',minHeight:0}}>
      <header style={{display:'flex',alignItems:'center',gap:'1rem',padding:'0.5rem 1rem'}}>
        <strong id="optimizer-fem-dialog-title">FEM evaluation</strong>
        <span role="status" style={{flex:1}}>{message}</span>
        <button type="button" disabled={!canClose} onClick={onClose}>Close</button>
      </header>
      <div data-optimizer-fem-editor="" style={{flex:1,minHeight:0}}/>
    </div>
  </dialog>;
}

/** The caller owns the embedded editor and must settle it before disposing this view. */
export function openFemSessionDialog({onClose}) {
  const host=document.createElement('div');document.body.append(host);
  let props={message:'Opening FEM…',canClose:false,onClose};
  const mount=mountReactComponent(host,FemSessionDialog,props),dialog=host.querySelector('dialog');
  dialog.addEventListener('cancel',event=>{event.preventDefault();if(props.canClose)props.onClose();});
  dialog.showModal();
  return Object.freeze({container:dialog.querySelector('[data-optimizer-fem-editor]'),
    update(changes){props={...props,...changes};mount.update(props);},
    dispose(){if(dialog.open)dialog.close();mount.dispose();host.remove();}});
}
