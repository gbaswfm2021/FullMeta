/** React owns the markup; child widget mounts have explicit container ownership. */
import React from '../shared/react/react-runtime.js';
import {mountReactComponent,disposeReactChildren} from '../shared/react/mount.js';
const surfaces=new WeakMap();
const retainedNodes=new WeakMap();
export function retainOwnedNodes(container,nodes){retainedNodes.set(container,nodes.filter(Boolean));}
export function joinView(children,separator=''){const items=(Array.isArray(children)?children.flat(Infinity):[children]).filter(child=>child!==null&&child!==undefined&&typeof child!=='boolean');return items.map((child,index)=><React.Fragment key={React.isValidElement(child)&&child.key!==null?child.key:index}>{index?separator:null}{child}</React.Fragment>);}
/** @param {{children?: import('react').ReactNode}} props */
function OwnedView({children}){return <>{children}</>;}
export function renderOwnedView(container,children){
  const retain=retainedNodes.get(container)||[];
  disposeReactChildren(container,{retain});
  for(const node of retain)if(container.contains(node))node.remove();
  let mount=surfaces.get(container);
  if(mount&&mount.inspect().mounted)mount.update({children});
  else {mount=mountReactComponent(container,OwnedView,{children});surfaces.set(container,mount);}
  return mount;
}
