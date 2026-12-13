/** Diagnostic only: pair exact compiled CSS from one staged TSUGI build with the other's UI. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve,relative} from 'node:path';

const [recipient,donor,receipt] = process.argv.slice(2);
assert.ok(recipient && donor && receipt);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const entries = async dir => {
  const index = await readFile(resolve(dir,'index.html'),'utf8');
  const links = [...index.matchAll(/<link\b[^>]*>/gi)].map(([tag])=>{
    if (!/\brel\s*=\s*["']stylesheet["']/i.test(tag)) return null;
    const value=tag.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1];
    if (!value) return null;
    return value;
  }).filter(Boolean);
  assert.ok(links.length && links.length===new Set(links).size, 'No unique stylesheet list');
  return {
    index, links:await Promise.all(links.map(async file=>{
      assert.match(file, /^(?:\.\/)?[a-z\d][a-z\d_./-]*\.css$/i);
      assert.ok(!file.split('/').includes('..'), 'Stylesheet is not in this staged build');
      const path=resolve(dir,file);
      assert.ok(!relative(dir,path).startsWith('..'));
      return {file,path,bytes:await readFile(path)};
    }))
  };
};
const a=await entries(recipient), b=await entries(donor);
assert.equal(a.links.length,b.links.length,'Different stylesheet entry shape');
const changes=[];
for(let i=0;i<a.links.length;i++){
  const source=b.links[i], dest=a.links[i];
  await writeFile(dest.path,source.bytes);
  const loadedSha=sha(await readFile(dest.path));
  assert.equal(loadedSha,sha(source.bytes));
  changes.push({loaded:dest.file,donor:source.file,originalSha:sha(dest.bytes),loadedSha});
}
const actualIndex=await readFile(resolve(recipient,'index.html'),'utf8');
assert.equal(actualIndex,a.index,'No HTML or entrypoint changes allowed in this comparison');
await writeFile(receipt,JSON.stringify({ recipientIndexSha:sha(a.index), donorIndexSha:sha(b.index), changes },null,2));
