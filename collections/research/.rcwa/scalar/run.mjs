import {readFileSync} from 'node:fs';
import {solveWave} from './engine.mjs';
try{
  const args=process.argv.slice(2);
  if(args.length!==2)throw Error('Usage: node scalar/run.mjs SCENARIO.json TASK.json');
  const read=p=>JSON.parse(readFileSync(p,'utf8').replace(/^\uFEFF/,''));
  console.log(JSON.stringify(solveWave(read(args[0]),read(args[1])),null,2));
}catch(e){console.error(e.message);process.exitCode=1}
