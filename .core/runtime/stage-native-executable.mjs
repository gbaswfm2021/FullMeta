import {createHash, randomBytes} from 'node:crypto';
import {copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync} from 'node:fs';
import {dirname, resolve} from 'node:path';

// Replace the runtime copy only when bytes differ. A separate temporary file
// avoids overwriting a Cargo hard link or touching a running identical binary.
export function stageNativeExecutable(source, destination) {
  source=resolve(source); destination=resolve(destination);
  if(source===destination) return false;
  const hash=path=>createHash('sha256').update(readFileSync(path)).digest('hex');
  if(existsSync(destination) && hash(source)===hash(destination)) return false;
  mkdirSync(dirname(destination),{recursive:true});
  const temporary=`${destination}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  try {copyFileSync(source,temporary);renameSync(temporary,destination);}
  finally {if(existsSync(temporary)) unlinkSync(temporary);}
  return true;
}
