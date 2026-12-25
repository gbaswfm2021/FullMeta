// Only installed providers from the compiled component declarations are imported.
// An editor session owns its UI state. This registry shares module exports only.
import registrations from '../generated/providers.json' with { type: 'json' };
const pending = new Map(), ready = new Map();

export function loadWidgetTools(id) {
  if (!pending.has(id)) {
    const urls = registrations[id] ?? [];
    const promise = Promise.all(urls.map(path => import(path))).then(modules => {
      const tools = Object.create(null);
      tools.widgetStyles=modules.flatMap(module=>module.widgetStyles??[]);
      for (const module of modules) for (const [key,value] of Object.entries(module)) {
        if (key==='widgetStyles') continue;
        if (Object.hasOwn(tools,key)) throw new Error('Duplicate tool '+key+' for '+id);
        tools[key]=value;
      }
      ready.set(id,Object.freeze(tools));
      return tools;
    }).catch(error=>{pending.delete(id);throw error});
    pending.set(id,promise);
  }
  return pending.get(id);
}

// Controllers may be evaluated before their host mounts. Resolve at invocation.
export function widgetActions(id) {
  return new Proxy(Object.create(null),{
    get:(_,key)=>(...args)=>{
      const action=ready.get(id)?.[key];
      if(typeof action!=='function')throw Error('Missing '+id+' tool '+String(key));
      return action(...args);
    }
  });
}
