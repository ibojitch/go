import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { run, scan, render } from './catalog.mjs';

const repo = name => ({name,private:false,visibility:'public',owner:{login:'ibojitch'}});
const fixture = async t => {
  const dir = await mkdtemp(join(tmpdir(),'go-catalog-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  const htmlUrl = pathToFileURL(join(dir,'index.html'));
  const catalogUrl = pathToFileURL(join(dir,'catalog.json'));
  const rows = [{repo:'first',group:'遊ぶ',title:'一番',description:'公開作品'}];
  const source = render('<main>\n<!-- catalog:start -->\n<!-- catalog:end -->\n</main>\n',rows);
  await writeFile(htmlUrl,source);
  await writeFile(catalogUrl,JSON.stringify(rows,null,2)+'\n');
  const log = [];
  const fetcher = async (url,opts) => {
    if (url.startsWith('https://api.github.com/')) {
      assert(!opts.headers.Authorization);
      return Response.json([repo('first'),repo('plus'),repo('other'),{...repo('hidden'),private:true,visibility:'private'},
        {...repo('foreign'),owner:{login:'someone-else'}}]);
    }
    return new Response(null,{headers:{'content-type':'text/html; charset=utf-8'}});
  };
  return {htmlUrl,catalogUrl,source,opts:{htmlUrl,catalogUrl,fetcher,log:x=>log.push(x)},log};
};

test('check lists only public owner candidates without writing',async t=>{
  const f=await fixture(t);
  const before=await readFile(f.catalogUrl,'utf8');
  assert.equal(await run(['--check'],f.opts),0);
  assert.match(f.log.join('\n'),/plus/);
  assert.doesNotMatch(f.log.join('\n'),/hidden|foreign/);
  assert.equal(await readFile(f.catalogUrl,'utf8'),before);
  assert.equal(await readFile(f.htmlUrl,'utf8'),f.source);
});
test('apply adds only the selected repo, escapes HTML and is idempotent',async t=>{
  const f=await fixture(t);
  await run(['--apply','--add','plus','ツール','<img & test>','公開ツール'],f.opts);
  const html=await readFile(f.htmlUrl,'utf8');
  assert.match(html,/&lt;img &amp; test&gt;/);
  assert.match(html,/github.io\/plus\//);
  assert.doesNotMatch(html,/github.io\/other\/|<img/);
  assert.equal(await run(['--apply'],f.opts),0);
  assert.equal(await readFile(f.htmlUrl,'utf8'),html);
});
test('private or unknown repo, and duplicate entries are rejected before writing',async t=>{
  const f=await fixture(t);
  for(const name of ['hidden','unknown','first','foreign','go','../private']) {
    await assert.rejects(run(['--apply','--add',name,'聴く','題名','説明'],f.opts));
  }
  assert.equal(await readFile(f.htmlUrl,'utf8'),f.source);
  assert.equal(JSON.parse(await readFile(f.catalogUrl,'utf8')).length,1);
});
test('missing pages and GitHub API failure leave both files untouched',async t=>{
  const f=await fixture(t);
  const before=await readFile(f.catalogUrl,'utf8');
  for(const status of [404,403]) {
    await assert.rejects(run(['--apply','--add','plus','聴く','題名','説明'],{
      ...f.opts,fetcher:(url,opts)=> status===403||url.endsWith('/plus/') ?
        new Response(null,{status}) : f.opts.fetcher(url,opts)
    }));
  }
  assert.equal(await readFile(f.htmlUrl,'utf8'),f.source);
  assert.equal(await readFile(f.catalogUrl,'utf8'),before);
});
test('scan follows pagination and excludes private records',async()=>{
  const pages = [];
  const result=await scan(async url=>{
    const page=Number(new URL(url).searchParams.get('page'));
    pages.push(page);
    return page===1 ? Response.json(Array.from({length:100},(_,i)=>repo('item-'+i))) :
      Response.json([repo('last'),{...repo('hidden'),private:true}]);
  });
  assert.deepEqual(pages,[1,2]);
  assert.equal(result.size,101);
  assert(!result.has('hidden'));
});
test('out-of-sync index is visible in check and repairable by apply',async t=>{
  const f=await fixture(t);
  await writeFile(f.htmlUrl,f.source.replace('一番','古い'));
  assert.equal(await run(['--check'],f.opts),1);
  assert.match(await readFile(f.htmlUrl,'utf8'),/古い/);
  await run(['--apply'],f.opts);
  assert.equal(await readFile(f.htmlUrl,'utf8'),f.source);
});
