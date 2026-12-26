import { registerHooks } from 'node:module';
registerHooks({resolve(name,context,next) {
  if(name.startsWith('@fullmeta/core/')) return next(new URL('../../../../.core/'+name.slice('@fullmeta/core/'.length),import.meta.url).href,context);
  if(name==='@fullmeta/graphics') return next(new URL('../../../../.graphics/plot-1d/runtime.js',import.meta.url).href,context);
  if(name.startsWith('@fullmeta/module/')) return next(new URL('../../../../.module/'+name.slice('@fullmeta/module/'.length),import.meta.url).href,context);
  return next(name,context);
}});
