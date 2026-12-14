import { readFile, writeFile, rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const owner = 'ibojitch';
const slug = /^[a-z0-9][a-z0-9._-]{0,99}$/i;
const groups = ['遊ぶ', '聴く', 'ツール'];
const begin = '<!-- catalog:start -->';
const end = '<!-- catalog:end -->';
const site = repo => 'https://' + owner + '.github.io/' + encodeURIComponent(repo) + '/';
const escape = s => s.replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);

export function validate(rows) {
  if (!Array.isArray(rows) || !rows.length) throw new Error('掲載リストが空か不正です。');
  const seen = new Set();
  for (const row of rows) {
    if (!row || Object.keys(row).length !== 4 || typeof row.repo !== 'string' ||
        !slug.test(row.repo) || row.repo.toLowerCase() === 'go' || !groups.includes(row.group) ||
        ![row.title,row.description].every(s => typeof s === 'string' && s.trim() && s.length <= 120 && !/[\r\n]/.test(s))) {
      throw new Error('掲載項目には有効なリポジトリ名・分類・タイトル・説明が必要です。');
    }
    if (seen.has(row.repo.toLowerCase())) throw new Error('掲載リポジトリが重複しています。');
    seen.add(row.repo.toLowerCase());
  }
  return rows;
}

export function render(html, rows) {
  validate(rows);
  const [start, rest, extra] = html.split(begin);
  if (rest === undefined || extra !== undefined || start.includes(end) || rest.split(end).length !== 2) {
    throw new Error('index.html のカタログ境界が不正です。');
  }
  const sections = groups.flatMap((group,i) => {
    const entries = rows.filter(r => r.group === group);
    if (!entries.length) return [];
    const links = entries.map(r => '<li><a href="' + site(r.repo) + '"><strong>' + escape(r.title) + '</strong><small>' +
      escape(r.description) + '</small><span aria-hidden="true">↗</span></a></li>');
    return ['<section aria-labelledby="section-' + i + '"><h2 id="section-' + i + '">' + group + '</h2><ul>\n' +
      links.join('\n') + '\n</ul></section>'];
  });
  return start + begin + '\n' + sections.join('\n') + '\n' + end + rest.split(end)[1];
}

async function request(url, options, fetcher) {
  for (let n = 0; n < 3; n++) {
    try {
      return await fetcher(url,{...options, redirect:'error', signal:AbortSignal.timeout(8000)});
    } catch (e) {
      if (n === 2) throw new Error('通信またはリダイレクトエラー: ' + url, {cause:e});
    }
  }
}

export async function scan(fetcher = fetch) {
  const result = new Map();
  for (let page = 1; page <= 100; page++) {
    const url = 'https://api.github.com/users/' + owner + '/repos?type=owner&per_page=100&page=' + page;
    const res = await request(url,{headers:{Accept:'application/vnd.github+json'}},fetcher);
    if (!res.ok) throw new Error('GitHub API: HTTP ' + res.status + '。変更は行いません。');
    const items = await res.json();
    if (!Array.isArray(items) || items.length > 100) throw new Error('GitHub APIの応答形式が不正です。');
    for (const item of items) {
      if (item?.private === false && item.visibility === 'public' && item.owner?.login?.toLowerCase() === owner &&
          typeof item.name === 'string' && slug.test(item.name)) result.set(item.name.toLowerCase(),item);
    }
    if (items.length < 100 && !/rel="next"/.test(res.headers.get('link') || '')) return result;
  }
  throw new Error('ページ数の上限を超えました。');
}

export async function inspect(rows, publicRepos, fetcher = fetch) {
  validate(rows);
  for (const row of rows) {
    if (publicRepos.get(row.repo.toLowerCase())?.name !== row.repo) {
      throw new Error('掲載対象に所有・公開状態・正式な名前を確認できない項目があります。書き込みません。');
    }
  }
  const checks = await Promise.allSettled(rows.map(async row => {
    const res = await request(site(row.repo),{method:'HEAD'},fetcher);
    if (res.status !== 200 || !/^text\/html\b/i.test(res.headers.get('content-type') || '')) {
      throw new Error(row.repo + ' の公開ページが確認できません（HTTP ' + res.status + '）。');
    }
  }));
  const failures = checks.filter(r => r.status === 'rejected');
  if (failures.length) throw new Error(failures.map(r => r.reason.message).join('\n'));
}

export async function run(args, {
  htmlUrl = new URL('../index.html',import.meta.url),
  catalogUrl = new URL('./catalog.json',import.meta.url),
  fetcher = fetch, log = console.log,
} = {}) {
  if (args.length === 1 && args[0] === '--help') {
    log('node tools/catalog.mjs --check\nnode tools/catalog.mjs --apply [--add REPO GROUP TITLE DESCRIPTION]');
    return 0;
  }
  const [mode,add,repo,group,title,description] = args;
  if (!(['--check','--apply'].includes(mode) &&
     (args.length === 1 || (mode === '--apply' && add === '--add' && args.length === 6)))) {
    throw new Error('使い方は --help を参照してください。');
  }
  const [html,original] = await Promise.all([readFile(htmlUrl,'utf8'),readFile(catalogUrl,'utf8')]);
  const rows = validate(JSON.parse(original));
  if (add) rows.push({repo,group,title,description});
  const next = render(html,rows);
  const repos = await scan(fetcher);
  await inspect(rows,repos,fetcher);

  const listed = new Set(rows.map(r => r.repo.toLowerCase()));
  const candidates = [...repos.values()].filter(r =>
    !listed.has(r.name.toLowerCase()) && r.name.toLowerCase() !== 'go' && !r.archived && !r.fork);
  candidates.sort((a,b) => a.name.localeCompare(b.name));
  log('掲載ページ: ' + rows.length + '件 OK');
  log('未掲載の公開リポジトリ（掲載候補・未追加）: ' +
    (candidates.length ? '\n' + candidates.map(r => '  ' + r.name + (r.has_pages ? ' [Pages]' : '')).join('\n') : 'なし'));

  if (mode === '--check') {
    log(next === html ? 'HTML整合: OK（変更なし）' : 'HTMLがカタログと不一致です。--apply で再生成してください。');
    return next === html ? 0 : 1;
  }

  const nextCatalog = JSON.stringify(rows,null,2) + '\n';
  const files = [[catalogUrl,original,nextCatalog],[htmlUrl,html,next]].filter(([,a,b]) => a !== b);
  const pending = files.map(([dest,,body]) => [dest,new URL('./.catalog-' + randomUUID() + '.tmp',dest),body]);
  try {
    for (const [,temp,body] of pending) await writeFile(temp,body,{flag:'wx'});
    for (const [dest,temp] of pending) await rename(temp,dest);
  } finally {
    await Promise.allSettled(pending.map(([,temp]) => rm(temp,{force:true})));
  }
  log(files.length ? 'ローカル更新完了。Gitのコミット・pushは行っていません。' : '変更なし。');
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2)).then(code => { process.exitCode = code; }).catch(e => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
