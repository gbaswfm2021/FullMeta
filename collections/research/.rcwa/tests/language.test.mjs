import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join,relative} from 'node:path';

const root=fileURLToPath(new URL('../',import.meta.url));
const decoder=new TextDecoder('utf-8',{fatal:true});
const han=/\p{Script=Han}/u;
function inspect(text){
  const decoded=text.replace(/\\u\{([a-f\d]{1,6})\}|\\u([a-f\d]{4})|&#x([a-f\d]+);|&#(\d+);/gi,
    (token,a,b,c,d)=>{
      const n=parseInt(a||b||c||d,d?10:16);
      return n<=0x10ffff?String.fromCodePoint(n):token;
    });
  if(han.test(decoded))return true;
  for(const char of decoded){
    const cp=char.codePointAt(0);
    if((cp>=0x3000&&cp<=0x303f)||(cp>=0xff01&&cp<=0xff60))return true;
  }
  return false;
}
test('Bundled RCWA sources and documentation contain no Han characters or fullwidth punctuation',()=>{
  const hits=[];
  function check(path){
    const name=relative(root,path);
    if(inspect(name)||inspect(decoder.decode(readFileSync(path))))hits.push(name);
  }
  function visit(folder){
    for(const entry of readdirSync(folder,{withFileTypes:true})){
      const path=join(folder,entry.name);
      if(entry.isDirectory()){
        if(!['.git','.runtime','target','node_modules','__pycache__'].includes(entry.name))visit(path);
      }else if(entry.isFile()&&!/\.(png|dll|exe|so|dylib|wasm|pdb)$/i.test(entry.name)&&entry.name!=='rcwa-engine')check(path);
    }
  }
  check(join(root,'..','rcwa.method'));
  visit(root);
  assert.deepEqual(hits,[]);
});
test('Language scan detects literal, escaped and HTML-encoded characters',()=>{
  const cp=0x4e2d;
  for(const v of [String.fromCodePoint(cp),String.fromCodePoint(0x3000),'\\u'+cp.toString(16),'\\u{'+cp.toString(16)+'}','&#'+cp+';','&#x'+cp.toString(16)+';'])assert.ok(inspect(v));
  assert.equal(inspect('Phase φ at 810 nm, ε = n², 45°'),false);
});
