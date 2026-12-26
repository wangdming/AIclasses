import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const site = fileURLToPath(new URL('../', import.meta.url));
const mini = join(site, '../课程设计/WorkBuddy教师试训-2026-11-07/小程序原型');
const read = path => readFileSync(path, 'utf8');

test('网站与小程序使用相同的品牌资源', () => {
  assert.deepEqual(readFileSync(join(site, 'src/logo.png')), readFileSync(join(mini, 'assets/logo.png')));
  assert.equal(JSON.parse(read(join(mini,'app.json'))).window.navigationBarTitleText, '课业时修');
  assert.match(read(join(mini,'pages/index/index.wxml')), /src="\/assets\/logo.png"/);
  assert.match(read(join(site,'src/decks/keyeshixiu.html')), /课业时修/);
});

test('发布源码未回引旧名称和演示稿路径', () => {
  const obsolete = /\u86fe[\u672f\u8853]|\x65shuxiushi/i;
  function inspect(path) {
    for (const item of readdirSync(path, {withFileTypes:true})) {
      const file = join(path, item.name);
      if (item.isDirectory()) inspect(file);
      else if (/\.(?:html|css|m?js|json|svg|wxml|wxss)$/.test(item.name)) {
        assert.doesNotMatch(item.name, obsolete);
        assert.doesNotMatch(read(file), obsolete, file);
      }
    }
  }
  for (const dir of [join(site,'src'),join(site,'scripts'),mini]) inspect(dir);
  assert.doesNotMatch(read(join(site,'build.mjs')), obsolete);
});
