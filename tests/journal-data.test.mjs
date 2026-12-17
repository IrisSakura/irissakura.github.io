import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';

const root = new URL('../', import.meta.url);

async function readText(path) {
  return readFile(new URL(path, root), 'utf8');
}

function escapeHtml(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

test('journal snapshot exposes a small curated public contract', async () => {
  const data = JSON.parse(await readText('data/journal.json'));
  const source = JSON.parse(await readText('data/journal-source.json'));

  assert.equal(data.schemaVersion, 1);
  assert.equal(data.title, 'IrisSakura Journal');
  assert.equal(data.summary.gameDesignCount, source.gameDesigns.length);
  assert.equal(data.summary.auditCount, source.audits.length);
  assert.equal(data.summary.importedBlogCount, source.blogs.length);
  assert.equal(source.summary.gameDesignCount, source.gameDesigns.length);
  assert.equal(source.summary.auditCount, source.audits.length);
  assert.equal(source.summary.blogCount, source.blogs.length);
  assert.ok(!Object.hasOwn(data.summary, 'blogCount'));
  assert.equal(data.summary.knowledgeStreamCount, data.streams.length);
  assert.ok(data.streams.length > 0);
  assert.deepEqual(data.featuredNotes.map(note => note.id), [
    'rhythm-audio-clock', 'metroidvania', 'immersive-sim', 'colony-sim', 'godot-runtime', 'godot-resource'
  ]);
  assert.match(data.sourceSnapshot.catalogDigest, /^[a-f0-9]{64}$/);
  assert.match(data.sourceSnapshot.sourceCommit, /^[a-f0-9]{40}$/);
  assert.equal(data.sourceSnapshot.sourceCommit, source.sourceCommit);

  for (const note of data.featuredNotes) {
    assert.deepEqual(
      Object.keys(note).sort(),
      ['description', 'finding', 'id', 'impact', 'method', 'question', 'tags', 'title', 'track', 'updatedAt']
    );
    assert.ok(note.tags.length > 0);
    assert.ok(note.question.length > 0);
    assert.ok(note.method.length > 0);
    assert.ok(note.finding.length > 0);
    assert.ok(note.impact.length > 0);
    assert.match(note.updatedAt, /^\d{4}-\d{2}-\d{2}$/);
  }
});

test('journal page statically renders every curated view and preserves the private boundary', async () => {
  const html = await readText('pages/journal.html');
  const data = JSON.parse(await readText('data/journal.json'));
  const source = JSON.parse(await readText('data/journal-source.json'));
  const detailIds = new Set(data.featuredNotes.map(note => note.id));
  const curation = JSON.parse(await readText('config/journal-curation.json'));
  const files = await readdir(new URL('pages/journal/', root));
  assert.deepEqual(files.sort(), [...detailIds].map(id => `${id}.html`).sort());
  assert.doesNotMatch(html, /id="(?:recent-audits|game-design-library)"|class="(?:design-summary-card|journal-update-card)"/u);
  const details = new Map(await Promise.all([...detailIds].map(async (id) => (
    [id, await readText(`pages/journal/${id}.html`)]
  ))));
  const publicFiles = [html, ...details.values(), JSON.stringify(data)].join('\n');

  assert.ok(html.includes('id="featured-notes"'));
  assert.ok(!html.includes('正在读取'));
  assert.doesNotMatch(html, /class="journal-dashboard"|class="journal-metric/u);
  assert.match(html, /href="blog.html">阅读文章/u);
  assert.ok(html.includes('class="journal-scroll-region journal-featured-scroll" role="region" aria-labelledby="featured-notes-title" tabindex="0"'));
  for (const stream of data.streams) {
    assert.ok(html.includes(`data-stream="${stream.id}"`), `missing journal stream ${stream.id}`);
  }
  for (const note of data.featuredNotes) {
    assert.ok(html.includes(`journal/${note.id}.html`), `missing journal detail link ${note.id}`);
    const detail = details.get(note.id);
    assert.ok(detail, `missing generated detail page ${note.id}`);
    for (const heading of ['问题背景', '研究方法', '核心发现', '对框架或游戏的影响', '更新时间']) {
      assert.ok(detail.includes(heading), `${note.id} missing ${heading}`);
    }
  }
  for (const note of curation.featuredNotes) {
    assert.ok(html.includes(`id="note-${note.id}"`));
    const detail = details.get(note.id);
    assert.ok(detail.includes(`<h1>${escapeHtml(note.title)}</h1>`));
    assert.ok(detail.includes(`../journal.html#note-${note.id}`));
    if (note.source.kind === 'catalog') {
      const design = source.gameDesigns.find(entry => entry.id === note.source.id);
      assert.ok(detail.includes(escapeHtml(design.summary)), `missing public summary for ${note.id}`);
      assert.ok(detail.includes('class="blog-prose research-prose"'));
    }
    const headingLevels = [...detail.matchAll(/<h([1-6])\b/gu)].map((match) => Number(match[1]));
    assert.equal(headingLevels.filter((level) => level === 1).length, 1, `${note.id} must expose exactly one page H1`);
    assert.ok(
      headingLevels.every((level, index) => index === 0 || level <= headingLevels[index - 1] + 1),
      `${note.id} contains a skipped heading level`
    );
    assert.doesNotMatch(detail, /COMPLETE RESEARCH/u, `${note.id} must not expose a full research body`);
  }
  for (const note of data.featuredNotes) {
    const detail = details.get(note.id);
    const ids = new Set([...detail.matchAll(/\sid="([^"]+)"/gu)].map((match) => match[1]));
    for (const match of detail.matchAll(/\shref="#([^"]+)"/gu)) {
      const target = decodeURIComponent(match[1]);
      assert.ok(ids.has(target), `${note.id} has unresolved local heading anchor ${target}`);
    }
  }
  for (const audit of source.audits) assert.ok(!html.includes(`id="${audit.id}"`));
  for (const { id } of source.gameDesigns) {
    if (!detailIds.has(id)) assert.ok(!html.includes(`journal/${id}.html`));
  }

  assert.ok(!publicFiles.includes('154.37.215.57'));
  assert.ok(!publicFiles.includes('sakura-design-journal.git'));
  assert.ok(!publicFiles.includes('/Users/'));
});

test('blogs retain reference text without linking to archived details', async () => {
  const html = await readText('pages/blog/authoritative-time-source.html');
  assert.ok(html.includes('../journal/rhythm-audio-clock.html'));
  for (const [slug, label] of [['fighting', '帧数据、动作仲裁与回滚'], ['racing-fixed-step', '固定步长、赛道拓扑与连续裁定']]) {
    assert.ok(html.includes(label));
    assert.ok(!html.includes('journal/' + slug + '.html'));
  }
});
