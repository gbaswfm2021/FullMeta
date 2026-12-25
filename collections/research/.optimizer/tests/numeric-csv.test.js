import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNumericCsv } from "@fullmeta/core/data/numeric-csv.js";

test('reads decimal scientific values and CRLF, normalizing cell whitespace',()=>{
  assert.deepEqual(parseNumericCsv('" case ",value\r\n0, 1.2e-3\r\n'),
    {headers:['case','value'],rows:[{case:0,value:0.0012}]});
});

test('rejects malformed data records instead of silently dropping them',()=>{
  for (const csv of ['a,b\n1,2\n,\n','a\n0x10\n','a\n1e+\n','a\n1e999\n','a\n""\n','a,b\n1\n'])
    assert.throws(()=>parseNumericCsv(csv));
  assert.throws(()=>parseNumericCsv('" a ",a\n1,2\n'),/distinct/i);
});
