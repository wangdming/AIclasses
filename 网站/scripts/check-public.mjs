import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { company, origin, productPath, repo, publicPaths } from './public-pages.mjs';
const read = file => readFile(new URL('../dist/' + file, import.meta.url), 'utf8');
const urls = [...(await read('sitemap.xml')).matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
assert.deepEqual(urls, publicPaths.map(p => origin + p));
assert.equal(new Set(urls).size, urls.length);
assert.ok((await read('robots.txt')).includes('Sitemap: ' + origin + '/sitemap.xml'));
for (const path of publicPaths) {
  assert.match(path, /^\/(?:keyeshixiu\.html|docs\/[a-z-]+\.html)?$/);
  const html = await read(path.slice(1) || 'index.html');
  assert.doesNotMatch(html, /noindex/i);
  assert.equal(html.match(/rel="canonical"/g)?.length, 1);
  assert.ok(html.includes(`rel="canonical" href="${origin + path}"`));
  assert.ok(html.includes(`property="og:url" content="${origin + path}"`));
  const graph = JSON.parse(html.match(/application\/ld\+json">([^<]+)<\/script>/)[1])['@graph'];
  assert.equal(graph.find(n => n['@type']==='WebSite').name,'课业时修');
  assert.equal(graph.find(n => n['@type']==='Organization').name, company);
  const page = graph.find(n => n['@type']==='WebPage');
  assert.equal(page.url, origin + path);
  if (path===productPath) assert.equal(page.mainEntity.name,'课业时修');
  if (path==='/' || path===productPath) {
    for (const name of [company, repo, '课业时修','/logo.png']) assert.ok(html.split('<body>')[1].includes(name));
    assert.equal(html.match(/<h1>/g)?.length, 1);
  }
}
assert.ok((await read('index.html')).includes('href="'+productPath+'"'));
assert.match(await read('grading/teacher.html'), /name="robots" content="noindex/);
console.log(urls.length, 'public pages verified');
