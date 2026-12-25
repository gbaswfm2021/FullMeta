import test from 'node:test';
import assert from 'node:assert/strict';
import {writeCheckedDocument} from '../checked-document-write.js';
import {createOptimizer,restoreOptimizer} from '../optimizer.js';

const hash = letter => letter.repeat(64);
const path = 'projects/paper/example/optimizer-run-abc.json';
const input = {format:'fullmeta-optimization-run/1', snapshot:{history:[{index:1,value:3.20294366490323e-9}]}};

test('uses the checked saved hash when a floating value changes by one step', async () => {
  let posted;
  const request = async (url, options) => {
    assert.equal(url, '/api/program/document/save');
    assert.equal(options.headers['x-fullmeta-document'], encodeURIComponent(path));
    assert.equal(options.documentContext, false);
    posted = JSON.parse(options.body);
    assert.equal(posted.expectedHash, hash('a'));
    return {contentHash:hash('b')};
  };
  const readDocument = async target => {
    assert.equal(target, path);
    const model = structuredClone(posted.value);
    model.snapshot.history[0].value = 3.2029436649032304e-9;
    return {model, contentHash:hash('c')};
  };
  const result = await writeCheckedDocument({path,value:input,expectedHash:hash('a'),request,readDocument,newId:()=> 'write-1'});
  assert.equal(result.contentHash, hash('c'));
  assert.equal(result.model.snapshot.history[0].value, 3.2029436649032304e-9);
  assert.equal(posted.value.persistenceId, 'write-1');
  assert.equal(input.persistenceId, undefined);
});

test('refuses another writer or a materially changed readback', async () => {
  for (const mutate of [
    value => { value.persistenceId = 'another-write'; },
    value => { value.snapshot.history[0].value *= 1.01; },
    value => { value.snapshot.history.push({value:1}); },
    value => { value.snapshot.history[0].index=0.9999999999999999; },
  ]) {
    let submitted;
    const request = async (_url, options) => { submitted = JSON.parse(options.body).value; return {contentHash:hash('b')}; };
    const readDocument = async () => { const model = structuredClone(submitted); mutate(model); return {model,contentHash:hash('c')}; };
    await assert.rejects(writeCheckedDocument({path,value:input,request,readDocument,newId:()=> 'write-1'}), /could not be verified/);
  }
});

test('rejects nonfinite or dropped input before writing', async () => {
  for (const bad of [NaN, Infinity, undefined]) {
    let writes=0;
    await assert.rejects(writeCheckedDocument({path,value:{bad},newId:()=> 'write-1',
      request:async()=>{writes++;},readDocument:async()=>{}}), /finite JSON values/);
    assert.equal(writes,0);
  }
});

test('subsequent proposals use the verified snapshot that is reopened', async () => {
  const optimizer=createOptimizer({variables:[{name:'x',lower:0.5,upper:2,scale:'linear'}],
    budget:5,initialPoints:2,seed:7,direction:'minimize',strategy:'bayesian'});
  optimizer.ask(); optimizer.tell(3.20294366490323e-9);
  let savedModel;
  const request=async(_url,options)=>{savedModel=JSON.parse(options.body).value;
    savedModel.snapshot.history[0].value=3.2029436649032304e-9; return {contentHash:hash('b')};};
  const readDocument=async()=>({model:structuredClone(savedModel),contentHash:hash('c')});
  const saved=await writeCheckedDocument({path,value:{snapshot:optimizer.snapshot()},request,readDocument,newId:()=> 'write-1'});
  assert.notEqual(saved.model.snapshot.history[0].value,optimizer.snapshot().history[0].value);
  const next=restoreOptimizer(saved.model.snapshot).ask();
  const reopened=restoreOptimizer((await readDocument()).model.snapshot).ask();
  assert.deepEqual(next,reopened);
});

test('does not retry a write with an unknown outcome or a hash conflict', async () => {
  for (const message of ['connection lost after save', 'expected hash conflict']) {
    let writes=0, reads=0;
    await assert.rejects(writeCheckedDocument({path,value:input,expectedHash:hash('a'),newId:()=> 'write-1',
      request:async()=>{writes++;throw new Error(message);},readDocument:async()=>{reads++;}}), new RegExp(message));
    assert.equal(writes,1); assert.equal(reads,0);
  }
});

test('competing same-document writes retain the expected-hash guard', async () => {
  let currentHash=hash('a'), stored, queue=Promise.resolve(), accepted=0;
  const request = (_url, options) => {
    const operation = queue.then(async () => {
      const body=JSON.parse(options.body);
      if (body.expectedHash!==currentHash) throw new Error('expected hash conflict');
      accepted++; stored=body.value; currentHash=hash('b');
      return {contentHash:currentHash};
    });
    queue=operation.catch(()=>{});
    return operation;
  };
  const readDocument=async()=>({model:structuredClone(stored),contentHash:currentHash});
  const run=id=>writeCheckedDocument({path,value:input,expectedHash:hash('a'),request,readDocument,newId:()=>id});
  const results=await Promise.allSettled([run('first'),run('second')]);
  assert.equal(accepted,1);
  assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
  assert.match(results.find(result=>result.status==='rejected').reason.message,/hash conflict/);
});

test('lost acknowledgement and transient read failure do not duplicate an archive write', async () => {
  let posted, writes=0, reads=0;
  const result=await writeCheckedDocument({path,value:input,request:async (_,opts)=>{
    writes++;
    posted=JSON.parse(opts.body).value;
    throw new TypeError('Failed to fetch');
  },readDocument:async()=>{
    if (++reads===1) throw new TypeError('Failed to fetch');
    return {model:posted,contentHash:hash('b')};
  }});
  assert.equal(writes,1);
  assert.equal(reads,2);
  assert.equal(result.contentHash,hash('b'));
});

test('a lost acknowledgement cannot accept another write or a changed payload', async () => {
  for (const edit of [{persistenceId:'other'},{snapshot:{}}]) {
    let posted;
    await assert.rejects(writeCheckedDocument({path,value:input,request:async (_,opts)=>{
      posted=JSON.parse(opts.body).value;
      throw new TypeError('Failed to fetch');
    },readDocument:async()=>({model:{...posted,...edit},contentHash:hash('b')})}),/could not be verified/);
  }
});
