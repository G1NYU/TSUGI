import { test } from 'vitest';
import assert from 'node:assert/strict';
import { readNovelPositionMarks, toggleNovelPositionMark } from '../src/app/read/novel-reader-desk-marks';
const fixture=()=>{let raw:string|null=null;return {getItem:()=>raw,setItem:(_:string,value:string)=>{raw=value;}};};
const a={edition:'a'.repeat(64),section:'1'.repeat(64),paragraph:20,at:1};
const b={...a,edition:'b'.repeat(64),paragraph:5};
const c={...a,section:'2'.repeat(64),paragraph:7};
test('marks are scoped to exact novel edition and chapter and survive reads',()=>{
  const storage=fixture();
  assert.deepEqual(readNovelPositionMarks(storage),[]);
  assert.deepEqual(toggleNovelPositionMark(a,storage),[a]);
  toggleNovelPositionMark(b,storage);
  toggleNovelPositionMark(c,storage);
  assert.deepEqual(readNovelPositionMarks(storage),[a,b,c]);
  toggleNovelPositionMark({...a,paragraph:72},storage);
  assert.deepEqual(readNovelPositionMarks(storage),[b,c]);
});
test('malformed storage is rejected without replacing the existing marks',()=>{
  const storage=fixture();
  const original='[{"chapter":"not a scoped position"}]';
  storage.setItem('',original);
  assert.throws(()=>readNovelPositionMarks(storage),/novel-position-marks/);
  assert.throws(()=>toggleNovelPositionMark(a,storage),/novel-position-marks/);
  assert.equal(storage.getItem(),original);
});
