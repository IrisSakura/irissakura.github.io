import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import path from 'node:path';

import { buildSiteSearchIndex, rankSiteSearch } from '../scripts/lib/site-search-index.mjs';
import { buildSiteSearchAssets } from '../scripts/lib/site-search-assets.mjs';
import { buildContentGraph, relatedForPage } from '../scripts/lib/content-relations.mjs';

const root = path.resolve(import.meta.dirname, '..');
const readText = (name) => readFile(path.join(root, name), 'utf8');
const readJson = async (name) => JSON.parse(await readText(name));

test('generated Journal HTML stays within its UTF-8 payload budget', async () => {
  const [payload, budget] = await Promise.all([
    readFile(path.join(root, 'pages/journal.html')), readJson('config/performance-budget.json')
  ]);
  assert.ok(payload.byteLength <= budget.htmlBytes,
    `Journal HTML exceeds performance budget: ${payload.byteLength} > ${budget.htmlBytes} bytes`);
});

test('search assets stay within budget and reproduce the complete generated index', async () => {
  const [canonical, budget] = await Promise.all([
    readJson('data/site-search-index.json'), readJson('config/performance-budget.json')
  ]);
  const files = buildSiteSearchAssets(canonical, budget.searchIndexBytes);
  const manifest = JSON.parse(files.get('index.json'));
  assert.deepEqual([...files.keys()].sort(), ['index.json', ...manifest.parts].sort());
  for (const [file, payload] of files) {
    const bytes = Buffer.byteLength(payload);
    assert.ok(bytes <= budget.searchIndexBytes, `${file} exceeds search asset budget: ${bytes} > ${budget.searchIndexBytes} bytes`);
  }
  assert.equal(manifest.totalCount, canonical.totalCount);
  assert.deepEqual(manifest.suggestions, canonical.documents.filter(({ type }) => type === 'project').slice(0, 8));
  const documents = manifest.parts.flatMap((file) => JSON.parse(files.get(file)));
  assert.deepEqual(documents, canonical.documents);
});

test('search assets split a growing multilingual corpus without dropping any fields or entries', async () => {
  const [index, budget] = await Promise.all([readJson('data/site-search-index.json'), readJson('config/performance-budget.json')]);
  const maxBytes = budget.searchIndexBytes;
  const copies = Math.ceil(5 * maxBytes / Buffer.byteLength(JSON.stringify(index.documents)));
  const documents = Array.from({ length: copies }, (_, batch) => index.documents.map((document) => ({
    ...document, id: `${document.id}-fixture-${batch}`
  }))).flat();
  const input = { documents };
  const files = buildSiteSearchAssets(input, maxBytes);
  const manifest = JSON.parse(files.get('index.json'));
  assert.ok(Buffer.byteLength(JSON.stringify(input)) > 4 * maxBytes);
  assert.ok(manifest.parts.length > 4);
  assert.ok([...files.values()].every((file) => Buffer.byteLength(file) <= maxBytes));
  assert.deepEqual(manifest.parts.flatMap((name) => JSON.parse(files.get(name))), documents);
  assert.deepEqual(buildSiteSearchAssets(input, maxBytes), files);
});

test('search serialization omits absent project associations and preserves search results', () => {
  const index = buildSiteSearchIndex({
    pages: [{ file: 'help.html', title: '使用帮助', description: '搜索与导航', canonical: '/help.html' }],
    journalIndex: { entries: [] },
    presentations: [],
    projects: { projects: [] },
    framework: { featuredModules: [{ id: 'pooling', displayName: '对象池' }] }
  });
  const serialized = JSON.parse(JSON.stringify(index));
  const page = serialized.documents.find((entry) => entry.id === 'page:help.html');
  const module = serialized.documents.find((entry) => entry.id === 'framework:pooling');
  assert.ok(!Object.hasOwn(page, 'projectId'));
  assert.equal(module.projectId, 'sakura-framework');

  const legacy = serialized.documents.map((entry) => ({ ...entry, projectId: entry.projectId ?? null }));
  for (const query of ['', '使用帮助', '搜索', '对象池', 'object pool', 'unmatched-query']) {
    assert.deepEqual(
      rankSiteSearch(serialized.documents, query).map((entry) => entry.id),
      rankSiteSearch(legacy, query).map((entry) => entry.id)
    );
  }
});

test('global discovery covers public pages and finds Chinese, English and CamelCase terms deterministically', async () => {
  const index = await readJson('data/site-search-index.json');
  assert.equal(index.schemaVersion, 1);
  assert.equal(index.totalCount, index.documents.length);
  assert.equal(new Set(index.documents.map((doc) => doc.id)).size, index.totalCount);
  const lookup = (query) => rankSiteSearch(index.documents, query).map((doc) => doc.id);
  assert.ok(lookup('SakuraGameFramework').includes('project:sakura-framework'));
  assert.ok(lookup('object pool').includes('framework:pooling'));
  assert.ok(lookup('对象池').includes('framework:pooling'));
  assert.ok(lookup('unity').some((id) => id.startsWith('article:')));
  assert.ok(lookup('游戏系统的共同语言').includes('article:authoritative-time-source'));
  assert.deepEqual(lookup('Sakura'), lookup('Sakura'));
  assert.deepEqual(lookup('not-present-in-public-index-xyz'), []);
  assert.ok(index.documents.every((doc) => doc.url.startsWith('/')));
  assert.doesNotMatch(JSON.stringify(index), /\/Users\/|sourceCommit|contentPath|sha256|sakura-design-journal\.git/iu);
});

test('relations use valid public IDs and derive only from declared content facts', async () => {
  const [index, graph, source, presentation, chains] = await Promise.all([
    readJson('data/site-search-index.json'), readJson('data/content-graph.json'),
    readJson('data/content-relations.json'), readJson('config/site-presentation.json'), readJson('data/evidence-chains.json')
  ]);
  assert.deepEqual(graph, buildContentGraph(index, source, presentation.projects, chains));
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const identities = new Set();
  for (const relation of graph.relations) {
    assert.ok(nodes.has(relation.from) && nodes.has(relation.to));
    const identity = `${relation.from}|${relation.to}|${relation.type}`;
    assert.ok(!identities.has(identity), `duplicate relation ${identity}`);
    identities.add(identity);
    assert.ok(['explicit', 'presentation', 'publication', 'evidence-chain'].includes(relation.origin));
  }
  assert.ok(relatedForPage(graph, '/pages/blog/authoritative-time-source.html')
    .some((node) => node.id === 'game-design:metroidvania'));
  assert.ok(relatedForPage(graph, '/pages/game.html').some((node) => node.type === 'article'));
  assert.doesNotMatch(JSON.stringify(graph), /\/Users\/|sourceCommit|contentPath|sha256|sakura-design-journal\.git/iu);
});

test('generated JSON-LD is parseable, canonical, typed and keeps publication dates truthful', async () => {
  const files = ['index.html', ...(await htmlFiles(path.join(root, 'pages'), 'pages'))];
  for (const file of files) {
    const html = await readText(file);
    const canonical = html.match(/<link rel="canonical" href="([^"]+)"/u)?.[1];
    const json = html.match(/<script type="application\/ld\+json">([^<]+)<\/script>/u)?.[1];
    assert.ok(canonical && json, `${file} lacks canonical or JSON-LD`);
    const data = JSON.parse(json);
    const entities = data['@graph'] ?? [data];
    assert.ok(entities.some((entity) => entity.url === canonical), `${file} entity URL differs from canonical`);
    for (const entity of entities) {
      if (entity.url) assert.equal(new URL(entity.url).protocol, 'https:');
      if (entity.datePublished) assert.match(entity.datePublished, /^\d{4}-\d{2}-\d{2}/u);
      if (entity.dateModified) assert.match(entity.dateModified, /^\d{4}-\d{2}-\d{2}/u);
    }
    assert.doesNotMatch(json, /\/Users\/|sourceCommit|contentPath|sha256/iu);
  }
  const home = JSON.parse((await readText('index.html')).match(/<script type="application\/ld\+json">([^<]+)<\/script>/u)[1]);
  assert.ok(home['@graph'].some((entity) => entity['@type'] === 'WebSite'));
  assert.ok(home['@graph'].some((entity) => entity['@type'] === 'Person'));
  const article = JSON.parse((await readText('pages/blog/authoritative-time-source.html'))
    .match(/<script type="application\/ld\+json">([^<]+)<\/script>/u)[1]);
  const posting = article['@graph'].find((entity) => entity['@type'] === 'BlogPosting');
  assert.ok(posting?.datePublished && posting?.dateModified && posting?.author);
});

test('indexing and disabled analytics match generated page contracts', async () => {
  const [sitemap, robots, config, home, legacy] = await Promise.all([
    readText('sitemap.xml'), readText('robots.txt'), readJson('config/analytics.json'),
    readText('index.html'), readText('pages/about.html')
  ]);
  assert.match(robots, /Sitemap: https:\/\/irissakura\.com\/sitemap\.xml/u);
  assert.ok(sitemap.includes('https://irissakura.com/'));
  assert.ok(!sitemap.includes('/pages/about.html'));
  assert.match(legacy, /name="robots" content="noindex, follow"/u);
  assert.ok(config.enabled === false && config.siteDomain === null);
  assert.match(home, /id="site-analytics-config">\{"enabled":false/u);
  assert.doesNotMatch(home, /<script[^>]+src="https:\/\/plausible\.io/u);
  assert.match(home, /data-site-search/u);
  const sitemapUrls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/gu)].map((match) => match[1]);
  assert.equal(new Set(sitemapUrls).size, sitemapUrls.length, 'sitemap contains duplicate canonical URLs');
  const sitemapSet = new Set(sitemapUrls);
  for (const file of ['index.html', ...(await htmlFiles(path.join(root, 'pages'), 'pages')), '404.html']) {
    const html = await readText(file);
    const canonical = html.match(/<link rel="canonical" href="([^"]+)"/u)?.[1];
    assert.ok(canonical, `${file} lacks canonical`);
    if (/<meta name="robots" content="noindex, follow">/u.test(html)) {
      assert.ok(!sitemapSet.has(`https://irissakura.com/${file === 'index.html' ? '' : file}`), `${file} is noindex but appears in sitemap`);
    } else {
      assert.ok(sitemapSet.has(canonical), `${file} is indexable but absent from sitemap`);
    }
  }
});

async function htmlFiles(directory, prefix) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) files.push(...await htmlFiles(path.join(directory, entry.name), `${prefix}/${entry.name}`));
    else if (entry.name.endsWith('.html')) files.push(`${prefix}/${entry.name}`);
  }
  return files;
}
