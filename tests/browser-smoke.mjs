import { assertInteractiveLabs } from './lib/interactive-labs-flow.mjs';
import { assertComponentLayouts } from './lib/component-layout-flow.mjs';
import { assertInterfaceConsistency } from './lib/interface-consistency-flow.mjs';
import { assertReadingFlow } from './lib/reading-flow.mjs';
import { assertAmbientMotion } from './lib/ambient-motion-flow.mjs';
import { assertRuntimePerformance } from './lib/runtime-performance-flow.mjs';
import { assertNavigationLifecycle } from './lib/navigation-lifecycle-flow.mjs';
import { assertJournalPerformance } from './lib/journal-performance-flow.mjs';
import { assertSubscriptionFlow } from './lib/subscription-flow.mjs';
import { assertProjectHeroLayouts } from './lib/project-hero-layout.mjs';
import { assertPersonaLayouts } from './lib/personas-v2-layout.mjs';
import { assertProductizationFlow } from './lib/productization-flow.mjs';
import { readFrameworkReviewedContent } from '../scripts/lib/framework-reviewed-content.mjs';
import { chromium } from '@playwright/test';
import { createReadStream } from 'node:fs';
import { access, mkdir, readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [journalSource, blogPublication, blogTaxonomy, contentSearchIndex, evidenceChains, evidenceChainAuthorities, projectData, irisEngineering, consumerLab, frameworkQuickstart, frameworkStory, frameworkEngineering, frameworkArchitecture, frameworkEvidence, frameworkCaseStudies, frameworkEvolution, frameworkKnowledgeGraph, frameworkModuleReference, frameworkEvidenceAuthorities, siteData, themeConfig, sitemap] = await Promise.all([
  readJson('data/journal-source.json'),
  readJson('config/blog-publication.json'),
  readJson('data/blog-taxonomy.json'),
  readJson('data/search-index.json'),
  readJson('data/evidence-chains.json'),
  readJson('config/evidence-chain-authorities.json'),
  readFrameworkReviewedContent().then(review => review.projects),
  readJson('data/iris-engineering.json'),
  readJson('data/consumer-lab.json'),
  readFrameworkReviewedContent().then(review => review.quickstart),
  readJson('data/framework-story.json'),
  readJson('data/framework-engineering.json'),
  readJson('data/framework-architecture.json'),
  readJson('data/framework-evidence.json'),
  readJson('data/framework-case-studies.json'),
  readJson('data/framework-evolution.json'),
  readJson('data/framework-knowledge-graph.json'),
  readJson('data/framework-module-reference.json'),
  readJson('tests/contracts/framework-evidence-authorities.json'),
  readJson('data/site.json'),
  readJson('data/themes.json'),
  readFile(path.join(root, 'sitemap.xml'), 'utf8')
]);
const indexedRoutes = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)]
  .map(([, location]) => new URL(location).pathname);
if (indexedRoutes.length === 0) throw new Error('sitemap does not expose any indexable routes');
const journalBlogsById = new Map(journalSource.blogs.map((article) => [article.id, article]));
const publishedBlogs = blogPublication.articles
  .filter((article) => ['approved', 'published'].includes(article.status))
  .map((article) => ({ ...journalBlogsById.get(article.sourceId), ...article }));
const routableBlogTags = blogTaxonomy.tags.filter((tag) => (
  publishedBlogs.filter((article) => article.tags.includes(tag.name)).length >= 2
));
const activeBlogSeriesCount = blogTaxonomy.series.filter((series) => (
  publishedBlogs.some((article) => article.series === series.name)
)).length;
const [representativeBlog] = publishedBlogs;
if (!representativeBlog) throw new Error('blog registry does not contain a representative complete article');
const gameProject = projectData.projects.find((project) => project.id === 'sword-of-words');
if (!gameProject) throw new Error('project registry does not contain the flagship game case');
const normalizedGodotQuery = 'godot';
const godotSearchCount = contentSearchIndex.entries.filter((entry) => (
  [entry.title, entry.summary, entry.typeLabel, entry.series, ...entry.tags, ...entry.engines]
    .join(' ')
    .normalize('NFKC')
    .toLocaleLowerCase('zh-CN')
    .includes(normalizedGodotQuery)
)).length;
const unitySearchCount = contentSearchIndex.entries.filter((entry) => entry.engines.includes('unity')).length;

const { adoption: reviewedFrameworkAdoption } = await readFrameworkReviewedContent();

async function assertSupportedAdoption(page) {
  const packages = page.locator('#adoption .supported-package-list > li');
  const routes = page.locator('#adoption .stable-route-list > article');
  if (await packages.count() !== reviewedFrameworkAdoption.supportedPackages.length || await routes.count() !== reviewedFrameworkAdoption.stableRoutes.length) {
    throw new Error('Framework adoption must match the complete snapshot-bound Supported packages and stable routes');
  }
  for (const entry of reviewedFrameworkAdoption.supportedPackages) {
    if (await packages.filter({ has: page.getByText(entry.packageName, { exact: true }) }).count() !== 1) {
      throw new Error(`Supported package ${entry.packageName} is missing or duplicated`);
    }
  }
  for (const route of reviewedFrameworkAdoption.stableRoutes) {
    const card = routes.filter({ has: page.getByText(route.id, { exact: true }) });
    if (await card.count() !== 1
      || (await card.locator('code').allTextContents()).join(',') !== route.packages.join(',')) {
      throw new Error(`Stable route ${route.id} does not expose its complete package closure`);
    }
  }
  if (!reviewedFrameworkAdoption.supportedPackages.some(entry => entry.id === 'pathfinding')
    && await packages.filter({ hasText: 'com.unitygame.framework.pathfinding' }).count() !== 0) {
    throw new Error('An uncommitted Pathfinding review must not appear as the current snapshot');
  }
  const configPackage = packages.filter({ hasText: 'com.unitygame.framework.config-core' });
  const configRoute = routes.filter({ hasText: 'config-core-only' });
  if (await configPackage.count() !== 1 || await configRoute.count() !== 1
    || await configRoute.locator('code').count() !== 1
    || await configRoute.locator('code').innerText() !== 'config-core') {
    throw new Error('Config Core adoption must expose exactly its single-package closure');
  }
  if (!(await configRoute.innerText()).includes('最终 Runner 验证仍待补齐')) {
    throw new Error('Config Core adoption overstates its pending Runner evidence');
  }
}

async function assertEvidenceChainPage(page, route, viewportName) {
  await page.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' });
  if (await page.locator('.evidence-chain-card').count() !== evidenceChains.chains.length) {
    throw new Error(`${viewportName} ${route} does not expose every reviewed evidence chain`);
  }
  const state = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    columns: getComputedStyle(document.querySelector('.evidence-chain-path')).gridTemplateColumns.split(/\s+/u).length,
    relationshipColumns: getComputedStyle(document.querySelector('.evidence-chain-relationships')).gridTemplateColumns.split(/\s+/u).length,
    chains: [...document.querySelectorAll('.evidence-chain-card')].map((card) => ({
      id: card.id,
      segments: [...card.querySelectorAll('.evidence-chain-path > *')].map((segment) => segment.querySelector(':scope > span')?.textContent?.trim()),
      workflowTargets: card.querySelectorAll('a[href^="engineering.html#workflow-"]').length,
      capabilityTargets: card.querySelectorAll('a[href^="engineering.html#capability-"]').length,
      frameworkTargets: card.querySelectorAll('a[href="framework.html#game-adoption"]').length,
      gameTargets: card.querySelectorAll('a[href^="game.html#"]').length
    }))
  }));
  if (state.overflow > 1) throw new Error(`${viewportName} ${route} evidence chain overflows by ${state.overflow}px`);
  const expectedSegments = ['RESEARCH', 'CONTROL PLANE', 'FRAMEWORK', 'GAME'];
  for (const [index, chain] of state.chains.entries()) {
    if (chain.id !== `evidence-chain-${evidenceChains.chains[index].id}`) throw new Error(`${viewportName} ${route} evidence chain order drifted`);
    if (JSON.stringify(chain.segments) !== JSON.stringify(expectedSegments)) throw new Error(`${viewportName} ${route} has wrong evidence chain segments`);
    if (chain.workflowTargets !== 3 || chain.capabilityTargets !== 1 || chain.frameworkTargets !== 1 || chain.gameTargets !== 1) {
      throw new Error(`${viewportName} ${route} has incomplete evidence chain targets`);
    }
    for (const relationship of Object.values(evidenceChainAuthorities.relationships)) {
      const cardText = await page.locator(`#${chain.id}`).innerText();
      const publicRelationship = relationship.replaceAll('Sakura Framework', 'SakuraGameFramework');
      if (!cardText.includes(publicRelationship)) throw new Error(`${viewportName} ${route} is missing relationship text`);
    }
  }
  const expectedColumns = viewportName === 'desktop' ? 4 : 1;
  if (state.columns !== expectedColumns) throw new Error(`${viewportName} ${route} evidence chain uses ${state.columns} columns, expected ${expectedColumns}`);
  const expectedRelationshipColumns = viewportName === 'desktop' ? 3 : 1;
  if (state.relationshipColumns !== expectedRelationshipColumns) throw new Error(`${viewportName} ${route} relationship section uses ${state.relationshipColumns} columns, expected ${expectedRelationshipColumns}`);
}

const footerContrastChecks = [
  ['Footer description', '.footer-description'],
  ['Footer headings', '.footer h2'],
  ['Footer navigation links', '.footer-links a'],
  ['Footer social icons', '.footer .social-icon'],
  ['Footer copyright, motto and motion control', '.footer-bottom > p, .footer-motion-toggle > span:not([aria-hidden])']
];
const footerChecksFor = (route) => route === '/pages/engineering.html'
  ? footerContrastChecks.filter(([, selector]) => selector !== '.footer-description')
  : footerContrastChecks;

const brandContrastRoutes = [
  {
    route: '/',
    checks: [
      ['homepage profile title', '.profile-copy .hero-title'],
      ['homepage profile role', '.profile-role'],
      ['homepage profile introduction', '.profile-copy .hero-description'],
      ['homepage project descriptions', '.ecosystem-bridge article > p']
    ]
  },
  {
    route: '/pages/engineering.html',
    checks: [
      ['Engineering hero description', '.engineering-hero .project-hero-summary'],
      ['Engineering work item descriptions', '#build-workflow p'],
      ['Engineering execution descriptions', '#execution p'],
      ['Engineering delivery descriptions', '#continuity p'],
      ['Engineering access and permissions', '.engineering-access li']
    ]
  },
  {
    route: '/pages/framework.html',
    readySelector: '#framework-module-list[data-framework-loaded="true"]',
    checks: [
      ['Framework positioning summary', '#positioning .framework-story-intro p'],
      ['Framework architecture map title', '#architecture-map h2'],
      ['Framework architecture chips', '#architecture-map .framework-story-chip'],
      ['Framework architecture status', '.framework-map-branch-unity .framework-map-status'],
      ['Framework architecture boundary', '.framework-map-boundaries article h3'],
      ['Framework pillar title', '.framework-pillar h3'],
      ['Framework reference card', '.framework-reference-card strong'],
      ['Framework reference introduction', '.framework-reference .section-intro'],
      ['Framework reference descriptions', '.framework-reference-card p'],
      ['Framework module result count', '#framework-module-result-count'],
      ['Framework active module filter', '.module-filter.is-active'],
      ['Framework layer metric labels', '.layer-metrics span'],
      ['Framework layer metric values', '.layer-metrics strong'],
      ['Framework lifecycle package count', '#framework-lifecycle-detail-count'],
      ['Framework lifecycle package share', '#framework-lifecycle-detail-share'],
      ['Framework adoption column headings', '.adoption-table thead th'],
      ['Framework adoption row headings', '.adoption-table tbody th']
    ]
  },
  {
    route: '/pages/framework-quickstart.html',
    checks: [
      ['Quickstart hero duration', '.quickstart-hero-summary strong'],
      ['Quickstart route package names', '.quickstart-package-sequence code'],
      ['Quickstart timeline markers', '.quickstart-step-marker'],
      ['Quickstart completion labels', '.quickstart-done strong'],
      ['Quickstart Preview badge', '.preview-badge']
    ]
  },
  {
    route: '/pages/framework-engineering.html',
    checks: [
      ['Framework Engineering hero description', '.framework-engineering-hero-copy > p:not(.section-kicker)'],
      ['Framework Engineering depth cards', '.framework-depth-card h3'],
      ['Framework Engineering reader cards', '.framework-reader-card h3'],
      ['Framework Engineering domain cards', '.framework-domain-card h3'],
      ['Framework Engineering evidence cards', '.framework-evidence-authority-card p'],
      ['Framework Engineering adoption routes', '.framework-adoption-route-card strong']
    ]
  },
  {
    route: '/pages/journal.html',
    checks: [
      ['Journal breadcrumb', '.journal-hero .project-breadcrumb'],
      ['Evidence chain heading', '.evidence-chain-card h3'],
      ['Evidence chain question', '.evidence-chain-question'],
      ['Evidence chain path', '.evidence-chain-path strong'],
      ['Evidence chain boundary', '.evidence-chain-limit']
    ]
  },
  {
    route: '/pages/game.html',
    checks: [
      ['Game back link', '.game-back'],
      ['Game screenshot caption', '.game-hero-visual figcaption strong'],
      ['Game fact labels', '.game-facts dt']
    ]
  },
  {
    route: '/pages/portfolio.html',
    checks: [
      ['Portfolio cover description', '.portfolio-header p:not(.section-kicker)']
    ]
  },
  {
    route: '/pages/mods.html',
    checks: [
      ['Freesia hero tagline', '.mods-hero-tagline'],
      ['Freesia work title', '.mod-work-card h4'],
      ['Freesia foundation title', '.mod-foundation-card h3']
    ]
  },
  {
    route: '/pages/blog.html',
    checks: [
      ['Blog cover description', '.blog-hero .illustrated-cover-copy > p:not(.section-kicker)'],
      ['Blog series card', '.blog-series-list > a'],
      ['Blog tag chip', '.blog-tag-list > a']
    ]
  },
  {
    route: '/pages/contact.html',
    checks: [
      ['Contact cover description', '.contact-header p:not(.section-kicker)']
    ]
  }
];
async function assertComponentBoundaries(page) {
  const otherLink = page.locator('.nav-menu .nav-link:not(.active)').first();
  await otherLink.hover();
  await page.waitForFunction(() => [...document.querySelectorAll('.nav-menu .nav-link')].every(link =>
    Number(getComputedStyle(link, '::after').opacity) === (link.classList.contains('active') ? 1 : 0)));
  const failures = await page.evaluate(() => {
    const failures = [];
    const links = [...document.querySelectorAll('.nav-menu .nav-link')];
    if (links.filter(link => link.classList.contains('active')).length !== 1) failures.push('navigation has multiple current items');
    for (const link of links) {
      const box = link.getBoundingClientRect();
      const indicator = getComputedStyle(link, '::after');
      const start = parseFloat(indicator.left);
      const end = start + parseFloat(indicator.width);
      if (!(start > 0 && end < box.width && box.height >= 44)) {
        failures.push(`${link.textContent}: indicator ${start}..${end} outside ${box.width}px or target below 44px`);
      }
    }
    for (const card of document.querySelectorAll('.writing-entry')) {
      const box = card.getBoundingClientRect();
      const css = getComputedStyle(card);
      if (parseFloat(css.paddingLeft) < 20 || parseFloat(css.paddingRight) < 20 || parseFloat(css.borderRadius) < 8) {
        failures.push(`${card.dataset.articleId}: missing card inset or rounded boundary`);
      }
      // Check rendered text lines as well as the box: a long word can overflow
      // a correctly sized heading even when the card itself has valid padding.
      const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        if (!walker.currentNode.textContent.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(walker.currentNode);
        for (const line of range.getClientRects()) {
          if (line.left < box.left + 19 || line.right > box.right - 19) failures.push(`${card.dataset.articleId}: text escapes its safe inset`);
        }
      }
    }
    return failures;
  });
  if (failures.length) throw new Error(`Component boundary failures: ${failures.join('; ')}`);
}

const server = createServer(async (request, response) => {
  const requestPath = decodeURIComponent(new URL(request.url ?? '/', 'http://127.0.0.1').pathname);
  let filePath = path.resolve(root, `.${requestPath === '/' ? '/index.html' : requestPath}`);
  if (!filePath.startsWith(root + path.sep)) {
    response.writeHead(403).end();
    return;
  }
  try {
    if ((await stat(filePath)).isDirectory()) filePath = path.join(filePath, 'index.html');
    await access(filePath);
    response.writeHead(200, { 'Content-Type': contentType(filePath) });
    createReadStream(filePath).pipe(response);
  } catch {
    response.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    createReadStream(path.join(root, '404.html')).pipe(response);
  }
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
if (!address || typeof address === 'string') throw new Error('failed to bind static test server');
const baseUrl = `http://127.0.0.1:${address.port}`;
const coreVisualRoutes = [
  ['home', '/'],
  ['now', '/pages/now.html'],
  ['writing', '/pages/blog.html'],
  ['about', '/pages/contact.html'],
  ['portfolio', '/pages/portfolio.html'],
  ['projects', '/pages/development.html'],
  ['engineering', '/pages/engineering.html'],
  ['framework', '/pages/framework.html'],
  ['myosotis', '/pages/journal.html'],
  ['violet-shelf', '/pages/tools.html']
];
const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });

try {
  if (process.argv.includes('--labs-only')) {
    await assertInteractiveLabs(browser, baseUrl, root);
  } else if (process.argv.includes('--navigation-only')) {
    await assertNavigationLifecycle(browser, baseUrl);
  } else if (process.argv.includes('--runtime-only')) {
    await assertAmbientMotion(browser, baseUrl);
    await assertRuntimePerformance(browser, baseUrl);
    await assertNavigationLifecycle(browser, baseUrl);
    await assertJournalPerformance(browser, baseUrl, contentSearchIndex);
    console.log('Runtime performance browser flows passed.');
  } else if (process.argv.includes('--productization-only')) {
    await assertProductizationFlow(browser, baseUrl, root);
    console.log('Productization browser flows passed.');
  } else if (process.argv.includes('--interface-only')) {
    await assertInterfaceConsistency(browser, baseUrl, process.env.SITE_INTERFACE_EVIDENCE_DIR);
    console.log('Shared interface browser flows passed.');
  } else {
  await assertNavigationLifecycle(browser, baseUrl);
  // Focused reruns reuse separately recorded layout evidence; the default runs both.
  if (!process.argv.includes('--flows-only')) {
    await assertProjectHeroLayouts(browser, baseUrl, process.env.SITE_SCREENSHOT_DIR);
    await assertPersonaLayouts(browser, baseUrl, process.env.SITE_SCREENSHOT_DIR);
  }
  await assertComponentLayouts(browser, baseUrl);
  await assertInterfaceConsistency(browser, baseUrl, process.env.SITE_INTERFACE_EVIDENCE_DIR);
  await assertReadingFlow(browser, baseUrl, process.env.SITE_SCREENSHOT_DIR);
  if (themeConfig.id !== 'iris-sakura' || themeConfig.colorScheme !== 'light') {
    throw new Error('single-brand registry is not IRIS × SAKURA light');
  }
  const brandPage = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await keepSmokeTestLocal(brandPage);
  await brandPage.emulateMedia({ reducedMotion: 'reduce' });
  const contrastViewports = [
    ['desktop', { width: 1280, height: 900 }],
    ['mobile', { width: 390, height: 844 }]
  ];
  const contrastFailures = [];
  for (const [viewportName, viewport] of contrastViewports) {
    await brandPage.setViewportSize(viewport);
    for (const routeContract of brandContrastRoutes) {
      await brandPage.goto(`${baseUrl}${routeContract.route}`, { waitUntil: 'networkidle' });
      const shell = await brandPage.evaluate(() => ({
        brand: document.documentElement.dataset.brand,
        themeControls: document.querySelectorAll('.theme-select, .theme-picker, .theme-transition-overlay').length
      }));
      if (shell.brand !== 'iris-sakura' || shell.themeControls !== 0) {
        throw new Error(`Single-brand shell drifted on ${routeContract.route}: ${JSON.stringify(shell)}`);
      }
      if (routeContract.readySelector) {
        await brandPage.locator(routeContract.readySelector).waitFor();
      }
      if (routeContract.route === '/pages/engineering.html' && await brandPage.locator('.footer-description').count()) {
        throw new Error(`${routeContract.route} restored promotional footer copy`);
      }
      for (const [label, selector] of [...routeContract.checks, ...footerChecksFor(routeContract.route)]) {
        const measurements = await measureTextContrast(brandPage, selector);
        if (measurements.length === 0) {
          contrastFailures.push(
            `${viewportName} ${routeContract.route} ${label}: no visible matches for ${selector}`
          );
          continue;
        }
        for (const measurement of measurements) {
          const foreground = compositeColor(measurement.foreground, measurement.background);
          const ratio = contrastRatio(foreground, measurement.background);
          if (ratio < 4.5) {
            contrastFailures.push(
              `${viewportName} ${routeContract.route} ${label} "${measurement.text}" `
              + `${ratio.toFixed(2)}:1 (${measurement.foregroundCss} on ${formatColor(measurement.background)})`
            );
          }
        }
      }
    }
  }
  if (contrastFailures.length > 0) {
    throw new Error(`Single-brand text contrast failures:\n${contrastFailures.join('\n')}`);
  }
  await brandPage.close();

  const responsiveContext = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const responsivePage = await responsiveContext.newPage();
  await keepSmokeTestLocal(responsivePage);
  const intermediateViewportFailures = [];
  for (const width of [1600, 1280, 992, 900, 769, 390]) {
    await responsivePage.setViewportSize({ width, height: 900 });
    await responsivePage.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
    const containerGeometry = await responsivePage.locator('.hero-section .container').evaluate((container) => {
      const rect = container.getBoundingClientRect();
      return { left: rect.left, right: window.innerWidth - rect.right };
    });
    const minimumInset = width <= 400 ? 19 : Math.min(width * 0.039, 63);
    if (containerGeometry.left < minimumInset || containerGeometry.right < minimumInset) {
      intermediateViewportFailures.push(
        `${width}px content inset ${JSON.stringify(containerGeometry)} below ${minimumInset}px`
      );
    }
    if (width <= 900) {
      const compactNavigation = await responsivePage.locator('.nav-container').evaluate((container) => {
        const menu = container.querySelector('.nav-menu');
        const toggle = container.querySelector('.mobile-toggle');
        const menuRect = menu?.getBoundingClientRect();
        return {
          menuPosition: menu ? getComputedStyle(menu).position : 'missing',
          menuRight: menuRect?.right ?? Number.POSITIVE_INFINITY,
          toggleDisplay: toggle ? getComputedStyle(toggle).display : 'missing'
        };
      });
      if (
        compactNavigation.menuPosition !== 'fixed'
        || compactNavigation.menuRight > 1
        || compactNavigation.toggleDisplay === 'none'
      ) {
        intermediateViewportFailures.push(`${width}px compact navigation ${JSON.stringify(compactNavigation)}`);
      }
      continue;
    }
    const navigationGeometry = await responsivePage.locator('.nav-container').evaluate((container) => {
      const logo = container.querySelector('.logo')?.getBoundingClientRect();
      const menu = container.querySelector('.nav-menu')?.getBoundingClientRect();
      const actions = container.querySelector('.nav-actions')?.getBoundingClientRect();
      return {
        logoRight: logo?.right ?? 0,
        menuLeft: menu?.left ?? 0,
        menuRight: menu?.right ?? 0,
        actionsLeft: actions?.left ?? 0,
        actionsRight: actions?.right ?? 0,
        viewportWidth: window.innerWidth
      };
    });
    if (
      navigationGeometry.logoRight > navigationGeometry.menuLeft
      || navigationGeometry.menuRight > navigationGeometry.actionsLeft
      || navigationGeometry.actionsRight > navigationGeometry.viewportWidth
    ) {
      intermediateViewportFailures.push(`${width}px ${JSON.stringify(navigationGeometry)}`);
    }
  }
  if (intermediateViewportFailures.length > 0) {
    throw new Error(`responsive spacing or navigation failures:\n${intermediateViewportFailures.join('\n')}`);
  }
  await responsivePage.close();
  await responsiveContext.close();

  const resiliencePage = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await keepSmokeTestLocal(resiliencePage);
  const portfolioLayout = () => resiliencePage.locator('.portfolio-header').evaluate((element) => {
    const cover = getComputedStyle(element);
    const title = getComputedStyle(element.querySelector('h1'));
    return { paddingTop: cover.paddingTop, minHeight: cover.minHeight,
      borderBottomWidth: cover.borderBottomWidth, titleSize: title.fontSize, titleColor: title.color };
  });
  await resiliencePage.goto(`${baseUrl}/pages/portfolio.html`, { waitUntil: 'networkidle' });
  const expectedPortfolioLayout = await portfolioLayout();
  await resiliencePage.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
  await resiliencePage.evaluate(() => {
    document.documentElement.dataset.smokeDocument = 'stylesheet-fallback';
  });
  let failedPortfolioStylesheet = false;
  await resiliencePage.route('**/style/portfolio.css', (route) => {
    if (!failedPortfolioStylesheet) {
      failedPortfolioStylesheet = true;
      return route.abort('failed');
    }
    return route.continue();
  });
  await resiliencePage.locator('.nav-menu').getByRole('link', { name: '作品', exact: true }).click();
  await resiliencePage.waitForURL(`${baseUrl}/pages/portfolio.html`);
  await resiliencePage.waitForLoadState('networkidle');
  if (await resiliencePage.getAttribute('html', 'data-smoke-document') === 'stylesheet-fallback') {
    throw new Error('stylesheet failure committed a partially styled soft-navigation response');
  }
  if (!failedPortfolioStylesheet) throw new Error('Portfolio stylesheet failure was not exercised');
  if (JSON.stringify(await portfolioLayout()) !== JSON.stringify(expectedPortfolioLayout)) {
    throw new Error('full-navigation stylesheet fallback did not recover the Portfolio layout');
  }

  await resiliencePage.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
  await resiliencePage.evaluate(() => {
    const link = document.createElement('a');
    link.href = '/pages/about.html';
    link.textContent = 'Compatibility route';
    link.dataset.compatibilityRoute = '';
    document.body.append(link);
  });
  await resiliencePage.locator('[data-compatibility-route]').click();
  await resiliencePage.waitForURL(`${baseUrl}/index.html`);
  if (await resiliencePage.getByRole('heading', { level: 1, name: '关于内容已整合到首页' }).count() !== 0) {
    throw new Error('soft navigation suppressed a compatibility-route redirect');
  }

  const fragmentErrors = [];
  resiliencePage.on('pageerror', (error) => fragmentErrors.push(error.message));
  await resiliencePage.goto(`${baseUrl}/pages/journal.html#%`, { waitUntil: 'networkidle' });
  await resiliencePage.locator('[data-content-search-results] .content-search-result').first().waitFor({ state: 'visible' });
  if (fragmentErrors.some((message) => message.includes('URI malformed'))) {
    throw new Error('malformed fragment aborted page enhancement');
  }
  await resiliencePage.close();

  const desktop = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await keepSmokeTestLocal(desktop);
  for (const route of [...new Set([...indexedRoutes, '/404.html', '/pages/wisteria.html'])]) {
    const response = await desktop.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' });
    if (!response?.ok()) throw new Error(`${route} returned ${response?.status()}`);
    if (await desktop.locator('main#main-content').count() !== 1) throw new Error(`${route} lacks one main landmark`);
    for (const [label, selector] of footerChecksFor(route)) {
      const measurements = await measureTextContrast(desktop, selector);
      if (measurements.length === 0) throw new Error(`${route} ${label} is missing or hidden`);
      for (const measurement of measurements) {
        const ratio = contrastRatio(compositeColor(measurement.foreground, measurement.background), measurement.background);
        if (ratio < 4.5) throw new Error(`${route} ${label} "${measurement.text}" has contrast ${ratio.toFixed(2)}:1`);
      }
    }
  }
  await desktop.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
  const identity = await readJson('config/brand.json');
  const expectedIcons = [
    ['icon', '16x16', identity.assets.faviconSmall, 16],
    ['icon', '32x32', identity.assets.favicon, 32],
    ['apple-touch-icon', '180x180', identity.assets.appleTouchIcon, 180]
  ];
  for (const [rel, sizes, asset, size] of expectedIcons) {
    const href = await desktop.locator(`head link[rel="${rel}"][sizes="${sizes}"]`).getAttribute('href');
    if (!href || new URL(href, baseUrl).href !== `${baseUrl}/${asset}`) throw new Error(`${rel} ${sizes} does not use the current site icon`);
    const dimensions = await desktop.evaluate(async (url) => {
      const image = new Image();
      image.src = url;
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    }, `${baseUrl}/${asset}`);
    if (dimensions[0] !== size || dimensions[1] !== size) throw new Error(`${rel} ${sizes} failed browser decoding`);
  }
  if (process.env.SITE_ICON_SCREENSHOT_DIR) {
    const output = process.env.SITE_ICON_SCREENSHOT_DIR;
    await mkdir(output, { recursive: true });
    await desktop.emulateMedia({ reducedMotion: 'reduce' });
    for (const [name, width] of [['desktop', 1280], ['mobile', 390]]) {
      await desktop.setViewportSize({ width, height: 900 });
      await desktop.locator('.navbar').screenshot({ path: path.join(output, `${name}-navbar.png`) });
      await desktop.locator('.footer').screenshot({ path: path.join(output, `${name}-footer.png`) });
    }
    await desktop.setViewportSize({ width: 1280, height: 900 });
    await desktop.emulateMedia({ reducedMotion: 'no-preference' });
  }
  if (await desktop.locator('[data-bgm-player], [data-bgm-audio], [data-bgm-toggle]').count() !== 0) {
    throw new Error('homepage still ships the retired BGM player');
  }
  if (await desktop.locator('.nav-menu .nav-link').count() !== 6) {
    throw new Error('desktop navigation does not expose the reviewed six routes');
  }
  await assertComponentBoundaries(desktop);
  const livingConfig = await readJson('config/site-presentation.json');
  const livingNow = await readJson('data/now.json');
  const expectedArticles = [...publishedBlogs].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.slug.localeCompare(b.slug)).slice(0, livingConfig.home.recentArticleLimit);
  const sections = await desktop.locator('#home-page > section').evaluateAll((elements) => elements.map(({ id }) => id));
  if (JSON.stringify(sections) !== JSON.stringify(livingConfig.home.sectionOrder)) throw new Error('home section order differs from presentation');
  const articleIds = await desktop.locator('.writing-entry').evaluateAll((elements) => elements.map((element) => element.dataset.articleId));
  if (JSON.stringify(articleIds) !== JSON.stringify(expectedArticles.map(({ id }) => id))) throw new Error('home latest writing is not the latest published articles');
  await desktop.locator('.profile-hero a[href="pages/now.html"]').click();
  await desktop.waitForURL(`${baseUrl}/pages/now.html`);
  if (await desktop.locator('h1').innerText() !== '最近在做什么') throw new Error('Now H1 is missing');
  if (await desktop.locator('#current .now-list li').count() !== livingNow.current.length) throw new Error('Now current entries are missing');
  if (await desktop.locator('.now-hero time').getAttribute('datetime') !== livingNow.updatedAt) throw new Error('Now date drifted');
  await keepSmokeTestLocal(desktop);
  for (const width of [1600, 1280, 992, 900, 769, 390]) {
    await desktop.setViewportSize({ width, height: 900 });
    for (const route of ['/', '/pages/now.html', '/pages/portfolio.html', '/pages/blog.html', '/pages/contact.html']) {
      await desktop.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' });
      if (await desktop.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) throw new Error(`${route} overflows at ${width}px`);
    }
  }
  await desktop.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
  const nowTop = await desktop.locator('#now h2').evaluate((element) => element.getBoundingClientRect().top);
  if (nowTop > 844) throw new Error(`mobile homepage delays Now beyond first screen: ${nowTop}`);
  await desktop.unroute('**/*');
  await desktop.setViewportSize({ width: 1280, height: 900 });
  await desktop.goto(`${baseUrl}/pages/mods.html`, { waitUntil: 'networkidle' });
  const modsDesktopState = await desktop.evaluate(() => ({
    active: [...document.querySelectorAll('.nav-menu .nav-link.active')].map((link) => link.textContent.trim()),
    columns: getComputedStyle(document.querySelector('.mods-hero-grid')).gridTemplateColumns.split(' ').length,
    artColumns: getComputedStyle(document.querySelector('.mods-hero-art')).gridTemplateColumns.split(' ').length,
    artworkSeparated: (() => {
      const character = document.querySelector('.mods-hero-character');
      const botanical = document.querySelector('.mods-hero-botanical');
      return character.offsetLeft + character.offsetWidth <= botanical.offsetLeft + 1;
    })(),
    indexTargets: [...document.querySelectorAll('[data-page-index-link]')].every((link) => document.querySelector(link.getAttribute('href'))),
    text: document.querySelector('main').textContent
  }));
  if (JSON.stringify(modsDesktopState.active) !== JSON.stringify(['Mods'])) throw new Error('Mods route does not activate only the Mods navigation item');
  if (modsDesktopState.columns !== 2 || modsDesktopState.artColumns !== 2 || !modsDesktopState.artworkSeparated || !modsDesktopState.indexTargets) {
    throw new Error(`Freesia desktop structure, artwork separation or page index is incomplete: ${JSON.stringify(modsDesktopState)}`);
  }
  if (!modsDesktopState.text.includes('The Weaver') || !modsDesktopState.text.includes('Iris Core')) throw new Error('Freesia route is missing registered work or foundation');
  if (/Download|Play Now|Workshop/u.test(modsDesktopState.text)) throw new Error('Freesia route exposes an unsupported release action');
  await desktop.setViewportSize({ width: 768, height: 900 });
  await desktop.goto(`${baseUrl}/pages/mods.html`, { waitUntil: 'networkidle' });
  const modsTabletState = await desktop.evaluate(() => {
    const copy = document.querySelector('.mods-hero-copy').getBoundingClientRect();
    const art = document.querySelector('.mods-hero-art').getBoundingClientRect();
    const character = document.querySelector('.mods-hero-character');
    const botanical = document.querySelector('.mods-hero-botanical');
    return {
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      columns: getComputedStyle(document.querySelector('.mods-hero-grid')).gridTemplateColumns.split(' ').length,
      copyBeforeArt: copy.bottom <= art.top + 1,
      artworkSeparated: character.offsetLeft + character.offsetWidth <= botanical.offsetLeft + 1
    };
  });
  if (modsTabletState.overflow > 1 || modsTabletState.columns !== 1 || !modsTabletState.copyBeforeArt || !modsTabletState.artworkSeparated) {
    throw new Error(`Freesia tablet layout overlaps or overflows: ${JSON.stringify(modsTabletState)}`);
  }
  await desktop.setViewportSize({ width: 1280, height: 900 });
  await desktop.goto(`${baseUrl}/pages/mods.html`, { waitUntil: 'networkidle' });
  if (await desktop.locator('#profile-drawer, [data-profile-quick-link]').count() !== 0) {
    throw new Error('retired profile navigation is still present');
  }
  if (!new URL(await desktop.locator('.nav-profile-link').getAttribute('href')).pathname.endsWith('/pages/contact.html')) {
    throw new Error('profile identity does not link directly to contact');
  }
  await desktop.evaluate(() => {
    document.documentElement.dataset.smokeDocument = 'persistent-navigation';
  });
  await desktop.locator('.nav-menu').getByRole('link', { name: '关于', exact: true }).click();
  await desktop.waitForURL(`${baseUrl}/pages/contact.html`);
  if (await desktop.getAttribute('html', 'data-smoke-document') !== 'persistent-navigation') {
    throw new Error('cross-page navigation replaced the active document');
  }
  await desktop.locator('.logo').click();
  await desktop.waitForURL(`${baseUrl}/index.html`);
  if (await desktop.getAttribute('html', 'data-smoke-document') !== 'persistent-navigation') {
    throw new Error('return navigation replaced the active document');
  }
  await desktop.locator('.nav-menu').getByRole('link', { name: '项目', exact: true }).click();
  await desktop.waitForURL(`${baseUrl}/pages/development.html`);
  if (await desktop.locator('.project-route').count() !== 6) {
    throw new Error('Development hub does not present six project routes');
  }
  const overflowingDevelopmentHeading = await desktop.locator('.project-route h2').evaluateAll((headings) => (
    headings.some((heading) => heading.scrollWidth - heading.clientWidth > 1)
  ));
  if (overflowingDevelopmentHeading) {
    throw new Error('Development hub project heading overflows its card');
  }
  for (const [name, href] of [
    ['进入 Myosotis', '../pages/journal.html'],
    ['进入 Violet Shelf', '../pages/tools.html']
  ]) {
    if (await desktop.getByRole('link', { name, exact: true }).getAttribute('href') !== href) {
      throw new Error(`Development hub route drifted: ${name} must target ${href}`);
    }
  }
  await desktop.getByRole('link', { name: '进入 SakuraGameFramework', exact: true }).click();
  await desktop.waitForURL(`${baseUrl}/pages/framework.html`);
  await desktop.locator('#framework-module-list[data-framework-loaded="true"]').waitFor();
  await assertSupportedAdoption(desktop);
  if (await desktop.locator('.framework-story-chip').count() !== frameworkStory.positioning.claims.length) {
    throw new Error('Framework positioning claims are incomplete');
  }
  if (await desktop.locator('.framework-map-layer').count() !== frameworkStory.architectureMap.layers.length) {
    throw new Error('Framework architecture map layers are incomplete');
  }
  if (await desktop.locator('.framework-pillar').count() !== frameworkStory.pillars.length) {
    throw new Error('Framework engineering pillars are incomplete');
  }
  if (await desktop.locator('.framework-reference-card').count() !== frameworkStory.reference.items.length) {
    throw new Error('Framework technical reference entries are incomplete');
  }
  const frameworkStoryState = await desktop.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    storyText: document.querySelector('#main-content')?.innerText ?? '',
    referenceAnchors: [...document.querySelectorAll('.framework-reference-card')].map((card) => card.getAttribute('href'))
  }));
  if (frameworkStoryState.overflow > 1) {
    throw new Error(`Framework story overflows the desktop viewport by ${frameworkStoryState.overflow}px`);
  }
  for (const phrase of ['Portable Core', 'Godot Parallel Preview', 'Godot Runtime Host', 'local-passed / runner-pending']) {
    if (!frameworkStoryState.storyText.includes(phrase)) throw new Error(`Framework story is missing ${phrase}`);
  }
  if (frameworkStoryState.storyText.includes('Godot Runtime Supported')) {
    throw new Error('Framework story overclaims Godot Runtime support');
  }
  if (JSON.stringify(frameworkStoryState.referenceAnchors) !== JSON.stringify(frameworkStory.reference.items.map((item) => item.href))) {
    throw new Error('Framework reference anchors drifted from the story contract');
  }
  if (await desktop.getAttribute('html', 'data-brand-mode') !== 'sakura') {
    throw new Error('soft navigation retained a stale Engineering brand mode');
  }
  if (await desktop.locator('meta[name="theme-color"]').getAttribute('content') !== '#fff7fa') {
    throw new Error('soft navigation retained a stale Engineering theme color');
  }
  if (await desktop.locator('.skip-link').getAttribute('href') !== `${baseUrl}/pages/framework.html#main-content`) {
    throw new Error('soft navigation retained a stale skip-link URL');
  }
  if (await desktop.locator('#framework-data-status, #framework-source-commit, #framework-generated-at').count() !== 0) {
    throw new Error('Framework page still exposes maintainer-only source metadata');
  }
  if (await desktop.locator('link[href$="/style/framework.css"]').count() !== 1) {
    throw new Error('soft navigation did not load the Framework page stylesheet');
  }
  const frameworkEngineeringPage = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await keepSmokeTestLocal(frameworkEngineeringPage);
  await frameworkEngineeringPage.goto(`${baseUrl}/pages/framework-engineering.html`, { waitUntil: 'networkidle' });
  if (await frameworkEngineeringPage.locator('.framework-depth-card').count() !== frameworkEngineering.depthModel.length
    || await frameworkEngineeringPage.locator('.framework-reader-card').count() !== frameworkEngineering.readerPaths.length
    || await frameworkEngineeringPage.locator('.framework-domain-card').count() !== frameworkEngineering.domains.length) {
    throw new Error('Framework Engineering Hub does not expose the complete depth, reader, and domain contract');
  }
  const frameworkEngineeringState = await frameworkEngineeringPage.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    title: document.title,
    text: document.querySelector('#main-content')?.innerText ?? '',
    pageIndex: [...document.querySelectorAll('[data-page-index-link]')].map((link) => link.getAttribute('href')),
    routeLinks: [...document.querySelectorAll('.framework-adoption-route-card')].map((link) => link.getAttribute('href')),
    themeColor: document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
    statusValueColor: getComputedStyle(document.querySelector('.framework-engineering-status-row strong')).color,
    secondaryActionColor: getComputedStyle(document.querySelector('.framework-actions .btn-secondary')).color
  }));
  if (frameworkEngineeringState.overflow > 1) {
    throw new Error(`Framework Engineering Hub overflows the desktop viewport by ${frameworkEngineeringState.overflow}px`);
  }
  if (frameworkEngineeringState.title !== frameworkEngineering.positioning.seoTitle) {
    throw new Error('Framework Engineering page title drifted from the closed SEO contract');
  }
  if (frameworkEngineeringState.themeColor !== '#fff7fa'
    || frameworkEngineeringState.statusValueColor !== 'rgb(255, 250, 255)'
    || frameworkEngineeringState.secondaryActionColor !== 'rgb(196, 47, 107)') {
    throw new Error('Framework Engineering page drifted from the IRIS × SAKURA palette or lost dark-surface contrast');
  }
  const normalizedEngineeringText = frameworkEngineeringState.text.toLocaleUpperCase('en-US');
  for (const phrase of ['D0 · Signal', 'D1 · System', 'D2 · Architecture', 'D3 · Evidence', 'Understand Sakura', 'Explore Engineering', 'Start Using', 'local-passed / runner-pending', 'Production: unknown', 'Implemented']) {
    if (!normalizedEngineeringText.includes(phrase.toLocaleUpperCase('en-US'))) throw new Error(`Framework Engineering Hub is missing ${phrase}`);
  }
  if (JSON.stringify(frameworkEngineeringState.pageIndex) !== JSON.stringify(['#depth-model', '#reader-paths', '#architecture-domains', '#evidence-boundary', '#adoption-route'])) {
    throw new Error('Framework Engineering page index order drifted');
  }
  for (const href of [frameworkEngineering.links.framework, frameworkEngineering.links.quickstart, 'framework.html#consumer-lab', frameworkEngineering.links.cases, frameworkEngineering.links.knowledge, frameworkEngineering.links.reference, frameworkEngineering.links.home]) {
    if (!frameworkEngineeringState.routeLinks.includes(href)) throw new Error(`Framework Engineering Hub is missing route ${href}`);
  }
  if (frameworkEngineeringState.text.includes('href="pages/')) {
    throw new Error('Framework Engineering Hub contains an invalid nested page route');
  }
  const frameworkDeepRoutes = [
    ...frameworkArchitecture.pages.map((entry) => entry.route),
    ...frameworkEvidence.pages.map((entry) => entry.route),
    ...frameworkCaseStudies.cases.map((entry) => entry.route),
    frameworkEvolution.route,
    frameworkKnowledgeGraph.route,
    frameworkModuleReference.route
  ];
  if (frameworkDeepRoutes.length !== 18) throw new Error('Framework deep route topology must contain exactly 18 pages');
  for (const route of frameworkDeepRoutes) {
    await frameworkEngineeringPage.goto(`${baseUrl}/${route}`, { waitUntil: 'networkidle' });
    const state = await frameworkEngineeringPage.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      h1: document.querySelectorAll('h1').length,
      indexes: document.querySelectorAll('[data-page-index-link]').length,
      next: document.querySelectorAll('#next-route a').length,
      text: document.querySelector('#main-content')?.innerText ?? ''
    }));
    if (state.overflow > 1) throw new Error(`${route} overflows the desktop viewport by ${state.overflow}px`);
    if (state.h1 !== 1 || state.indexes < 3 || state.next < 2) throw new Error(`${route} has an incomplete deep-page shell`);
    if (state.text.includes('undefined') || state.text.includes('/Users/')) throw new Error(`${route} exposes unresolved or private content`);
  }
  await frameworkEngineeringPage.goto(`${baseUrl}/pages/framework/decisions.html`, { waitUntil: 'networkidle' });
  if (await frameworkEngineeringPage.locator('.framework-decision-card').count() !== 10
    || await frameworkEngineeringPage.locator('.framework-decision-card section').count() !== 70) {
    throw new Error('Architecture Decisions page does not expose ten seven-section decisions');
  }
  for (const caseStudy of frameworkCaseStudies.cases) {
    await frameworkEngineeringPage.goto(`${baseUrl}/${caseStudy.route}`, { waitUntil: 'networkidle' });
    if (await frameworkEngineeringPage.locator('.framework-case-sections > .container > section').count() !== 12) throw new Error(`${caseStudy.id} does not expose twelve sections`);
  }
  await frameworkEngineeringPage.goto(`${baseUrl}/pages/framework/evidence.html`, { waitUntil: 'networkidle' });
  if (await frameworkEngineeringPage.locator('.framework-evidence-ladder > li').count() !== frameworkEvidenceAuthorities.levels.length) throw new Error('Evidence page does not expose the full eight-level ladder');
  await frameworkEngineeringPage.goto(`${baseUrl}/pages/framework/consumers.html`, { waitUntil: 'networkidle' });
  if (await frameworkEngineeringPage.locator('.framework-consumer-card').count() !== consumerLab.cases.length) throw new Error('Consumer Matrix does not expose all reviewed snapshots');
  await frameworkEngineeringPage.goto(`${baseUrl}/pages/framework/reference.html`, { waitUntil: 'networkidle' });
  if (await frameworkEngineeringPage.locator('.framework-module-reference-card').count() !== frameworkModuleReference.modules.length) throw new Error('Module Reference does not expose every curated module');
  await frameworkEngineeringPage.close();
  await desktop.evaluate(() => history.go(-2));
  await desktop.waitForURL(`${baseUrl}/index.html`);
  await desktop.locator('.profile-identity').waitFor();
  if (await desktop.getAttribute('html', 'data-brand-mode') !== 'master') {
    throw new Error('history navigation retained a stale Framework brand mode');
  }
  if (await desktop.locator('meta[name="theme-color"]').getAttribute('content') !== '#f4efff') {
    throw new Error('history navigation retained a stale Framework theme color');
  }
  if (await desktop.locator('link[href$="/style/framework.css"]').count() !== 0) {
    throw new Error('history navigation retained a stale Framework page stylesheet');
  }
  if (await desktop.getAttribute('html', 'data-smoke-document') !== 'persistent-navigation') {
    throw new Error('history navigation replaced the active document');
  }
  await desktop.locator('.profile-hero-inner > [data-reveal].is-visible').first().waitFor();
  if (await desktop.locator('.depth-card').count() === 0) throw new Error('shared depth treatment was not applied');
  await desktop.evaluate(() => window.scrollTo(0, 240));
  await desktop.waitForFunction(() => document.querySelector('.navbar')?.classList.contains('scrolled'));
  await desktop.locator('.writing-entry').first().scrollIntoViewIfNeeded();
  await desktop.locator('.writing-entry.is-visible').first().waitFor();

  const reducedMotionContext = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    reducedMotion: 'reduce'
  });
  const reducedMotionPage = await reducedMotionContext.newPage();
  await keepSmokeTestLocal(reducedMotionPage);
  await reducedMotionPage.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
  const reducedMotionState = await reducedMotionPage.locator('[data-reveal]').first().evaluate((element) => ({
    visible: element.classList.contains('is-visible'),
    opacity: getComputedStyle(element).opacity,
    motionReady: document.documentElement.classList.contains('motion-ready')
  }));
  if (!reducedMotionState.visible || reducedMotionState.opacity !== '1' || reducedMotionState.motionReady) {
    throw new Error('reduced-motion visitors do not receive immediately visible content');
  }
  await reducedMotionContext.close();

  if (process.env.SITE_SCREENSHOT_DIR) {
    await mkdir(process.env.SITE_SCREENSHOT_DIR, { recursive: true });
    await desktop.emulateMedia({ reducedMotion: 'reduce' });
    await desktop.setViewportSize({ width: 1440, height: 1000 });
    for (const [slug, route] of coreVisualRoutes) {
      await desktop.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' });
      await desktop.screenshot({ path: path.join(process.env.SITE_SCREENSHOT_DIR, `${slug}-1440.png`), fullPage: true });
    }
    await desktop.setViewportSize({ width: 1280, height: 900 });
    await desktop.emulateMedia({ reducedMotion: 'no-preference' });
  }

  await desktop.goto(`${baseUrl}/pages/framework-quickstart.html`, { waitUntil: 'networkidle' });
  if (await desktop.locator('.quickstart-step').count() !== frameworkQuickstart.steps.length) {
    throw new Error('Quickstart does not render every registered step');
  }
  if (await desktop.locator('.quickstart-code pre').count() !== frameworkQuickstart.steps.filter((step) => step.code).length) {
    throw new Error('Quickstart does not render every registered code probe');
  }
  if (!await desktop.locator('.nav-menu .nav-link.active', { hasText: '项目' }).isVisible()) {
    throw new Error('Quickstart does not keep the 项目 navigation context');
  }
  const quickstartDesktopOverflow = await desktop.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (quickstartDesktopOverflow > 1) {
    throw new Error(`Quickstart overflows the desktop viewport by ${quickstartDesktopOverflow}px`);
  }

  await desktop.goto(`${baseUrl}/pages/engineering.html`, { waitUntil: 'networkidle' });
  const irisWorkbenchUrl = await desktop.getByRole('link', { name: '打开工作台', exact: true }).getAttribute('href');
  if (irisWorkbenchUrl !== 'https://iris.irissakura.com/') throw new Error('Iris workbench entry must use its production URL');
  const irisScreens = desktop.locator('.engineering-screen img');
  if (await irisScreens.count() !== 3) throw new Error('Iris page is missing actual product screenshots');
  for (const image of await irisScreens.all()) {
    await image.scrollIntoViewIfNeeded();
    await image.evaluate((img) => img.decode());
  }
  await desktop.locator('[data-page-index] a[href="#execution"]').click();
  if (!desktop.url().endsWith('#execution')) throw new Error('Iris section link did not reach the execution request');
  const irisRules = desktop.locator('.engineering-rules');
  await irisRules.locator('summary').focus();
  await desktop.keyboard.press('Enter');
  if (await irisRules.locator('dl').first().locator('dt:visible').count() !== irisEngineering.capabilities.length) {
    throw new Error('Iris product rules did not open by keyboard or render every source capability');
  }
  const irisHistory = desktop.locator('#early-tools');
  await irisHistory.locator('summary').focus();
  await desktop.keyboard.press('Enter');
  if (!await irisHistory.locator('p').isVisible()) throw new Error('Iris history could not be opened with the keyboard');
  const engineeringDesktopState = await desktop.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    text: document.body.innerText
  }));
  if (engineeringDesktopState.overflow > 1) {
    throw new Error(`Engineering page overflows the desktop viewport by ${engineeringDesktopState.overflow}px`);
  }
  for (const forbidden of ['/Users/', '154.37.215.57', 'external-read-passed']) {
    if (engineeringDesktopState.text.includes(forbidden)) {
      throw new Error(`Engineering page exposes private or overstated text: ${forbidden}`);
    }
  }
  for (const route of ['/pages/framework.html', '/pages/journal.html', '/pages/game.html']) {
    await assertEvidenceChainPage(desktop, route, 'desktop');
  }

  await desktop.goto(`${baseUrl}/pages/portfolio.html`, { waitUntil: 'networkidle' });
  if (!await desktop.locator('#project-sword-of-words').isVisible()) throw new Error('flagship work is missing');
  if (!await desktop.locator('#project-udgap').isVisible()) throw new Error('registered experiment is missing');
  if (!await desktop.locator('#engineering-tools #project-iris-engineering').isVisible()) throw new Error('Iris Engineering portfolio project is missing');
  if (await desktop.locator('.consumer-lab-card').count() !== 0) throw new Error('technical matrix still dominates portfolio');
  await desktop.locator('#consumer-lab a[href="../pages/framework.html#game-adoption"]').click();
  await desktop.waitForURL(`${baseUrl}/pages/framework.html#game-adoption`);
  if (await desktop.locator('.consumer-lab-card').count() !== consumerLab.cases.length) {
    throw new Error('portfolio does not expose every Consumer Lab project');
  }
  const consumerLabSection = desktop.locator('.consumer-lab');
  if (await consumerLabSection.locator('.consumer-lab-category').count() !== consumerLab.cases.length) {
    throw new Error('Consumer Lab project categories are incomplete');
  }
  if (await consumerLabSection.locator('.consumer-lab-highlights li').count() !== consumerLab.cases.length * 4) {
    throw new Error('Consumer Lab core-system highlights are incomplete');
  }
  if (await consumerLabSection.locator('.consumer-lab-relation').innerText() !== '7 个玩法案例') {
    throw new Error('Consumer Case and source repository relationship is not explicit');
  }
  if (await consumerLabSection.locator('.consumer-lab-compact-proof').count() !== 2) {
    throw new Error('Consumer Lab does not expose the selected compact local evidence');
  }
  if (!await desktop.locator('a[href="framework-quickstart.html"]').first().isVisible()) {
    throw new Error('portfolio does not expose the 15-minute Framework Quickstart');
  }
  if (await consumerLabSection.locator([
    '[data-consumer-commit]',
    '.consumer-lab-status',
    '.consumer-lab-baseline',
    '.consumer-lab-packages',
    '.consumer-lab-verification',
    '.consumer-lab-commit',
    '.consumer-lab-boundary',
    '.consumer-lab-disclaimer'
  ].join(', ')).count() !== 0) {
    throw new Error('Consumer Lab exposes owner-only evidence metadata');
  }

  await desktop.goto(`${baseUrl}/pages/portfolio.html`, { waitUntil: 'networkidle' });
  for (const width of [2048, 390]) {
    await desktop.setViewportSize({ width, height: 900 });
    const bounds = await desktop.locator('.living-featured .container').evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left, right: innerWidth - rect.right, overflow: document.documentElement.scrollWidth - innerWidth };
    });
    if (bounds.left < 19 || bounds.right < 19 || bounds.overflow > 1) throw new Error(`portfolio breathing room failed: ${JSON.stringify(bounds)}`);
  }
  await desktop.setViewportSize({ width: 1280, height: 900 });

  await desktop.getByRole('link', { name: '品牌与视觉资料', exact: true }).click();
  await desktop.waitForURL(`${baseUrl}/pages/brand.html`);
  if (await desktop.locator('meta[name="robots"][content^="noindex"]').count() !== 0) {
    throw new Error('public brand portfolio must remain indexable');
  }
  if (!await desktop.getByRole('heading', { name: 'IrisSakura Brand System', exact: true }).isVisible()) {
    throw new Error('Brand navigation does not open the public brand guidelines');
  }
  if (!await desktop.locator('#brand-system').isVisible()) {
    throw new Error('public brand portfolio does not expose its brand system');
  }
  await desktop.goto(`${baseUrl}/pages/art-music.html`, { waitUntil: 'networkidle' });
  await desktop.waitForURL(`${baseUrl}/pages/brand.html`);

  await desktop.goto(`${baseUrl}/pages/journal.html`, { waitUntil: 'networkidle' });
  const journalText = await desktop.locator('body').innerText();
  for (const forbidden of ['确定性目录条目', '稳定 ID', '同步来源固定为 Journal 提交', '按 Journal 固定提交导出']) {
    if (journalText.includes(forbidden)) throw new Error(`Journal exposes maintainer-only copy: ${forbidden}`);
  }
  if (await desktop.locator('.evidence-chain-card').count() !== evidenceChains.chains.length) {
    throw new Error('research page does not expose every reviewed evidence chain');
  }
  const searchResults = desktop.locator('[data-content-search-results] .content-search-result');
  await searchResults.first().waitFor({ state: 'visible' });
  if (await desktop.locator('.note-card').count() !== 6 || await desktop.locator('.design-summary-card, .journal-update-card').count()) {
    throw new Error('Journal must show only the six featured notes');
  }
  if (await searchResults.count() !== Math.min(contentSearchIndex.totalCount, 12)) {
    throw new Error('Journal search does not show the initial bounded result set');
  }
  if (await desktop.locator('[data-content-search-status]').innerText() !== `找到 ${contentSearchIndex.totalCount} 项${contentSearchIndex.totalCount > 12 ? '，当前显示前 12 项' : ''}。`) {
    throw new Error('Journal search does not announce the complete public index count');
  }
  const queryInput = desktop.locator('[data-content-search-query]');
  await queryInput.fill('Godot');
  await desktop.waitForFunction((expectedCount) => (
    document.querySelectorAll('[data-content-search-results] .content-search-result').length === expectedCount
  ), Math.min(godotSearchCount, 12));
  const expectedGodotStatus = godotSearchCount > 12
    ? `找到 ${godotSearchCount} 项，当前显示前 12 项。`
    : `找到 ${godotSearchCount} 项。`;
  if (await desktop.locator('[data-content-search-status]').innerText() !== expectedGodotStatus) {
    throw new Error('Journal keyword search does not announce its filtered result count');
  }
  const searchUrlBeforeSubmit = desktop.url();
  await queryInput.press('Enter');
  if (desktop.url() !== searchUrlBeforeSubmit || await queryInput.inputValue() !== 'Godot') {
    throw new Error('submitting the Journal search reloaded or cleared the current filters');
  }
  if (await searchResults.count() !== Math.min(godotSearchCount, 12)) {
    throw new Error('submitting the Journal search changed the filtered result set');
  }
  await queryInput.fill('');
  await desktop.locator('[data-content-search-engine]').selectOption('unity');
  await desktop.waitForFunction((expectedCount) => (
    document.querySelectorAll('[data-content-search-results] .content-search-result').length === expectedCount
  ), Math.min(unitySearchCount, 12));
  await desktop.locator('[data-content-search-reset]').click();
  await desktop.waitForFunction(count => document.querySelectorAll('[data-content-search-results] .content-search-result').length === count, Math.min(contentSearchIndex.totalCount, 12));
  const journalTitleBoundaryFailures = [];
  for (const [viewportName, viewport] of [
    ['desktop', { width: 1440, height: 900 }],
    ['mobile', { width: 390, height: 844 }]
  ]) {
    await desktop.setViewportSize(viewport);
    const overflows = await desktop.locator('.journal-featured-scroll .note-card h3').evaluateAll((headings) => (
      headings.flatMap((heading) => {
        const overflow = heading.scrollWidth - heading.clientWidth;
        return overflow > 1
          ? [{ text: heading.textContent?.trim(), overflow }]
          : [];
      })
    ));
    for (const overflow of overflows) {
      journalTitleBoundaryFailures.push(
        `${viewportName} IRIS × SAKURA "${overflow.text}" overflows by ${overflow.overflow}px`
      );
    }
  }
  if (journalTitleBoundaryFailures.length > 0) {
    throw new Error(`Journal card titles intrude into their horizontal padding:\n${journalTitleBoundaryFailures.join('\n')}`);
  }
  await desktop.setViewportSize({ width: 1280, height: 900 });

  await desktop.goto(`${baseUrl}/pages/blog.html`, { waitUntil: 'networkidle' });
  if (await desktop.locator('.publication-list > li').count() !== publishedBlogs.length) throw new Error('blog index does not expose exactly the approved articles');
  if (await desktop.locator('.blog-featured-card').count() !== activeBlogSeriesCount) throw new Error('Featured Reading does not expose one entry per active series');
  if (await desktop.locator('.blog-series-list > a').count() !== activeBlogSeriesCount) throw new Error('blog index series registry is incomplete');
  if (await desktop.locator('.blog-tag-list > a').count() !== routableBlogTags.length) throw new Error('blog index exposes the wrong tag route set');
  if (await desktop.locator('main a[href="subscribe.html"]').count() !== 1) throw new Error('blog index RSS route is missing');
  const blogIndexText = await desktop.locator('body').innerText();
  if (blogIndexText.includes('来源提交') || blogIndexText.includes('经过登记与安全检查')) {
    throw new Error('blog index exposes the internal publication pipeline');
  }
  await desktop.evaluate(() => {
    document.documentElement.dataset.searchSoftNav = 'persistent';
  });
  await desktop.locator('main').getByRole('link', { name: '查看研究索引', exact: true }).click();
  await desktop.waitForURL(`${baseUrl}/pages/journal.html`);
  await desktop.locator('[data-content-search-results] .content-search-result').first().waitFor({ state: 'visible' });
  if (await desktop.locator('[data-content-search-results] .content-search-result').count() !== 12) {
    throw new Error('Journal search did not reinitialize after soft navigation');
  }
  if (await desktop.getAttribute('html', 'data-search-soft-nav') !== 'persistent') {
    throw new Error('Journal search navigation replaced the active document');
  }
  await desktop.goto(`${baseUrl}/pages/blog.html`, { waitUntil: 'networkidle' });
  const representativeSeries = blogTaxonomy.series.find((entry) => entry.name === representativeBlog.series);
  await desktop.goto(`${baseUrl}/pages/blog/series/${representativeSeries.slug}.html`, { waitUntil: 'networkidle' });
  if (!await desktop.getByRole('heading', { level: 1, name: representativeSeries.name }).isVisible()) {
    throw new Error('representative series route is not visible');
  }
  if (!await desktop.locator('.nav-menu .nav-link.active', { hasText: '文章' }).isVisible()) {
    throw new Error('series route does not keep the 知识 navigation context');
  }
  await desktop.goto(`${baseUrl}/pages/blog.html`, { waitUntil: 'networkidle' });
  await desktop.locator(`.publication-list .note-link[href="blog/${encodeURIComponent(representativeBlog.slug)}.html"]`).click();
  await desktop.getByRole('heading', {
    level: 1,
    name: representativeBlog.title,
    exact: true
  }).waitFor({ state: 'visible' });
  if (!await desktop.locator('.article-prose-section').first().isVisible()) throw new Error('complete blog body is not visible');
  if (await desktop.locator('.blog-source-note').count() !== 0) throw new Error('blog article exposes a generator source note');
  if (await desktop.locator('[data-related-link]').count() === 0) throw new Error('complete blog article lacks evidence-backed related routes');

  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await keepSmokeTestLocal(mobile);
  await mobile.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
  if (await mobile.locator('[data-bgm-player], [data-bgm-audio], [data-bgm-toggle]').count() !== 0) {
    throw new Error('mobile homepage still ships the retired BGM player');
  }
  const toggle = mobile.locator('.mobile-toggle');
  if (await toggle.getAttribute('aria-label') !== '打开导航菜单') throw new Error('mobile menu lacks its initial accessible name');
  if (!await toggle.isVisible()) {
    const mobileState = await mobile.evaluate(() => {
      const element = document.querySelector('.mobile-toggle');
      return {
        innerWidth: window.innerWidth,
        mediaMatches: window.matchMedia('(max-width: 900px)').matches,
        display: element ? getComputedStyle(element).display : 'missing',
        styleSheets: Array.from(document.styleSheets).map((sheet) => sheet.href)
      };
    });
    throw new Error(`mobile menu is not visible: ${JSON.stringify(mobileState)}`);
  }
  await toggle.click();
  if (await toggle.getAttribute('aria-expanded') !== 'true') throw new Error('mobile menu did not expose expanded state');
  if (await toggle.getAttribute('aria-label') !== '关闭导航菜单') throw new Error('mobile menu did not update its accessible name');
  await assertComponentBoundaries(mobile);
  await mobile.keyboard.press('Escape');
  if (await toggle.getAttribute('aria-expanded') !== 'false') throw new Error('Escape did not close mobile menu');

  await mobile.goto(`${baseUrl}/pages/mods.html`, { waitUntil: 'networkidle' });
  await mobile.locator('.mobile-toggle').click();
  const mobileNavLabels = await mobile.locator('.nav-menu .nav-link').allTextContents();
  if (JSON.stringify(mobileNavLabels.map((label) => label.trim())) !== JSON.stringify(['首页', '作品', '文章', '项目', 'Mods', '关于'])) {
    throw new Error(`mobile Freesia navigation order drifted: ${JSON.stringify(mobileNavLabels)}`);
  }
  await mobile.locator('.mobile-toggle').click();
  const modsMobileState = await mobile.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    heroColumns: getComputedStyle(document.querySelector('.mods-hero-grid')).gridTemplateColumns.split(' ').length,
    copyTop: document.querySelector('.mods-hero-copy').getBoundingClientRect().top,
    artTop: document.querySelector('.mods-hero-art').getBoundingClientRect().top,
    targetCount: [...document.querySelectorAll('.mods-hero a[href^="#"]')].filter((link) => document.querySelector(link.getAttribute('href'))).length
  }));
  if (modsMobileState.overflow > 1 || modsMobileState.heroColumns !== 1 || modsMobileState.copyTop > modsMobileState.artTop || modsMobileState.targetCount !== 2) {
    throw new Error(`Freesia mobile layout is incomplete: ${JSON.stringify(modsMobileState)}`);
  }

  await mobile.goto(`${baseUrl}/pages/brand.html`, { waitUntil: 'networkidle' });
  for (const image of await mobile.locator('.brand-current-characters img').all()) {
    await image.scrollIntoViewIfNeeded();
    await image.evaluate((element) => element.decode());
  }
  for (const image of await mobile.locator('.brand-creative-series img').all()) {
    await image.scrollIntoViewIfNeeded();
    await image.evaluate((element) => element.decode());
  }
  const brandMobileState = await mobile.evaluate(() => {
    const characters = [...document.querySelectorAll('.brand-current-characters img')];
    const creativeCopy = document.querySelector('.brand-creative-series-grid > div').getBoundingClientRect();
    const creativeLockup = document.querySelector('.brand-freesia-lockup').getBoundingClientRect();
    const creativePersona = document.querySelector('.brand-freesia-persona').getBoundingClientRect();
    return {
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      headerReady: characters.length === 6 && characters.every((image) => image.complete && image.naturalWidth > 0),
      creativeImagesReady: [document.querySelector('.brand-freesia-lockup'), document.querySelector('.brand-freesia-persona')]
        .every((image) => image.complete && image.naturalWidth > 0),
      creativeFlowSeparated: creativeCopy.bottom <= creativeLockup.top + 1 && creativeLockup.bottom <= creativePersona.top + 1
    };
  });
  if (brandMobileState.overflow > 1) {
    throw new Error(`Brand portfolio overflows the mobile viewport by ${brandMobileState.overflow}px`);
  }
  if (!brandMobileState.headerReady) {
    throw new Error('mobile brand portfolio did not load its six current characters');
  }
  if (!brandMobileState.creativeImagesReady || !brandMobileState.creativeFlowSeparated) {
    throw new Error(`brand mobile creative series overlaps or is not ready: ${JSON.stringify(brandMobileState)}`);
  }
  if (process.env.SITE_SCREENSHOT_DIR) {
    await mobile.screenshot({ path: path.join(process.env.SITE_SCREENSHOT_DIR, 'brand-mobile.png'), fullPage: true });
  }

  await mobile.goto(`${baseUrl}/pages/engineering.html`, { waitUntil: 'networkidle' });
  const engineeringMobileState = await mobile.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    screens: [...document.querySelectorAll('.engineering-screen img')].map((img) => ({
      width: img.getBoundingClientRect().width,
      viewport: window.innerWidth,
      alt: img.alt
    }))
  }));
  if (engineeringMobileState.overflow > 1) {
    throw new Error(`Engineering page overflows the mobile viewport by ${engineeringMobileState.overflow}px`);
  }
  if (engineeringMobileState.screens.length !== 3 || engineeringMobileState.screens.some(({ width, viewport, alt }) => width > viewport || width <= 0 || !alt)) {
    throw new Error('Iris product screenshots do not fit the mobile page or lack text alternatives');
  }
  await mobile.goto(`${baseUrl}/pages/framework.html`, { waitUntil: 'networkidle' });
  await mobile.locator('#framework-module-list[data-framework-loaded="true"]').waitFor();
  await assertSupportedAdoption(mobile);
  const frameworkMobileState = await mobile.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    layers: document.querySelectorAll('.framework-map-layer').length,
    branches: document.querySelectorAll('.framework-map-branch').length,
    pillars: document.querySelectorAll('.framework-pillar').length,
    reference: document.querySelectorAll('.framework-reference-card').length
  }));
  if (frameworkMobileState.overflow > 1) {
    throw new Error(`Framework story overflows the mobile viewport by ${frameworkMobileState.overflow}px`);
  }
  if (frameworkMobileState.layers !== frameworkStory.architectureMap.layers.length
    || frameworkMobileState.branches !== frameworkStory.architectureMap.branches.length
    || frameworkMobileState.pillars !== frameworkStory.pillars.length
    || frameworkMobileState.reference !== frameworkStory.reference.items.length) {
    throw new Error('mobile Framework story does not expose the complete architecture and reference contract');
  }
  await mobile.goto(`${baseUrl}/pages/framework-engineering.html`, { waitUntil: 'networkidle' });
  const frameworkEngineeringMobileState = await mobile.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    viewportWidth: window.innerWidth,
    heroWidth: document.querySelector('.framework-engineering-hero-inner').getBoundingClientRect().width,
    depthCards: document.querySelectorAll('.framework-depth-card').length,
    readerCards: document.querySelectorAll('.framework-reader-card').length,
    domainCards: document.querySelectorAll('.framework-domain-card').length,
    evidenceCards: document.querySelectorAll('.framework-evidence-authority-card').length
  }));
  if (frameworkEngineeringMobileState.overflow > 1) {
    throw new Error(`Framework Engineering Hub overflows the mobile viewport by ${frameworkEngineeringMobileState.overflow}px`);
  }
  if (frameworkEngineeringMobileState.heroWidth < frameworkEngineeringMobileState.viewportWidth - 48) {
    throw new Error(`Framework Engineering Hub hero collapsed to ${frameworkEngineeringMobileState.heroWidth}px on mobile`);
  }
  if (frameworkEngineeringMobileState.depthCards !== frameworkEngineering.depthModel.length
    || frameworkEngineeringMobileState.readerCards !== frameworkEngineering.readerPaths.length
    || frameworkEngineeringMobileState.domainCards !== frameworkEngineering.domains.length
    || frameworkEngineeringMobileState.evidenceCards !== frameworkEvidenceAuthorities.authorities.length) {
    throw new Error('mobile Framework Engineering Hub does not expose the complete contract');
  }
  for (const route of ['/pages/framework/decisions.html', '/pages/framework/consumers.html', '/pages/framework/cases/paradigm-neutral-ui.html', '/pages/framework/reference.html']) {
    await mobile.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' });
    const deepMobileState = await mobile.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      h1: document.querySelectorAll('h1').length,
      index: document.querySelectorAll('[data-page-index-link]').length
    }));
    if (deepMobileState.overflow > 1) throw new Error(`${route} overflows the mobile viewport by ${deepMobileState.overflow}px`);
    if (deepMobileState.h1 !== 1 || deepMobileState.index < 3) throw new Error(`${route} is incomplete on mobile`);
  }
  for (const route of ['/pages/framework.html', '/pages/journal.html', '/pages/game.html']) {
    await assertEvidenceChainPage(mobile, route, 'mobile');
  }
  if (process.env.SITE_SCREENSHOT_DIR) {
    await mobile.screenshot({ path: path.join(process.env.SITE_SCREENSHOT_DIR, 'engineering-mobile.png'), fullPage: true });
  }

  await mobile.goto(`${baseUrl}/pages/framework-quickstart.html`, { waitUntil: 'networkidle' });
  const quickstartMobileState = await mobile.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    steps: document.querySelectorAll('.quickstart-step').length,
    codeBlocks: document.querySelectorAll('.quickstart-code pre').length
  }));
  if (quickstartMobileState.overflow > 1) {
    throw new Error(`Quickstart overflows the mobile viewport by ${quickstartMobileState.overflow}px`);
  }
  if (quickstartMobileState.steps !== frameworkQuickstart.steps.length) {
    throw new Error('mobile Quickstart does not expose every registered step');
  }
  if (quickstartMobileState.codeBlocks !== frameworkQuickstart.steps.filter((step) => step.code).length) {
    throw new Error('mobile Quickstart does not expose every registered code probe');
  }
  if (process.env.SITE_SCREENSHOT_DIR) {
    await mobile.screenshot({ path: path.join(process.env.SITE_SCREENSHOT_DIR, 'framework-quickstart-mobile.png'), fullPage: true });
  }

  await mobile.goto(`${baseUrl}/pages/contact.html`, { waitUntil: 'networkidle' });
  await mobile.locator('.mobile-toggle').click();
  const contactNavLink = mobile.locator('.nav-menu').getByRole('link', { name: '关于', exact: true });
  if (await contactNavLink.count() !== 1) throw new Error('Open contact navigation is not labeled 关于');
  if ((await contactNavLink.getAttribute('class'))?.split(/\s+/).includes('nav-cta')) {
    throw new Error('Contact navigation still has special CTA styling');
  }
  await mobile.keyboard.press('Escape');
  const expectedContactCards = siteData.contacts.length + siteData.socials.length;
  if (await mobile.locator('.public-route-card').count() !== expectedContactCards) throw new Error('direct contacts or verified public routes are missing');
  for (const contact of siteData.contacts) {
    if (!await mobile.getByText(contact.value, { exact: true }).isVisible()) throw new Error(`direct contact is missing: ${contact.id}`);
    if (contact.href && !await mobile.locator(`.direct-contact-card[href="${contact.href}"]`).isVisible()) throw new Error(`direct contact link is missing: ${contact.id}`);
  }
  for (const social of siteData.socials) {
    if (!await mobile.locator(`.public-route-card[href="${social.url}"]`).isVisible()) throw new Error(`verified public route is missing: ${social.id}`);
  }
  if (!await mobile.getByRole('heading', { name: '适合交流的主题' }).isVisible()) throw new Error('discussion scope is missing');
  if (!await mobile.getByText(siteData.independenceNotice, { exact: true }).isVisible()) throw new Error('personal and employer boundary is missing');
  if (await mobile.getByRole('heading', { name: '当前公开沟通边界' }).count() !== 0) {
    throw new Error('Contact page exposes the owner-only communication boundary');
  }
  if (process.env.SITE_SCREENSHOT_DIR) {
    await mobile.screenshot({ path: path.join(process.env.SITE_SCREENSHOT_DIR, 'contact-mobile.png'), fullPage: true });
    await mobile.emulateMedia({ reducedMotion: 'reduce' });
    for (const [slug, route] of coreVisualRoutes) {
      await mobile.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' });
      await mobile.screenshot({ path: path.join(process.env.SITE_SCREENSHOT_DIR, `${slug}-390.png`), fullPage: true });
    }
    await mobile.emulateMedia({ reducedMotion: 'no-preference' });
  }

  await assertSubscriptionFlow(browser, baseUrl, siteData.siteUrl);
  await assertAmbientMotion(browser, baseUrl);
  await assertRuntimePerformance(browser, baseUrl);
  await assertJournalPerformance(browser, baseUrl, contentSearchIndex);
  await assertProductizationFlow(browser, baseUrl, root);

  await assertInteractiveLabs(browser, baseUrl, root);

  console.log('Browser smoke passed: routes, global search, related graph, accessibility, performance, mobile navigation and contact routes checked.');
  }
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}

function contentType(filePath) {
  const extension = path.extname(filePath);
  return {
    '.css': 'text/css; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.mp3': 'audio/mpeg',
    '.png': 'image/png',
    '.svg': 'image/svg+xml'
  }[extension] ?? 'application/octet-stream';
}

async function readJson(relativePath) {
  return JSON.parse(await readFile(path.join(root, relativePath), 'utf8'));
}

async function keepSmokeTestLocal(page) {
  await page.route('**/*', (route) => (
    route.request().url().startsWith(baseUrl)
      ? route.continue()
      : route.abort('blockedbyclient')
  ));
}

function compositeColor(foreground, background) {
  return {
    red: foreground.red * foreground.alpha + background.red * (1 - foreground.alpha),
    green: foreground.green * foreground.alpha + background.green * (1 - foreground.alpha),
    blue: foreground.blue * foreground.alpha + background.blue * (1 - foreground.alpha),
    alpha: 1
  };
}

function contrastRatio(left, right) {
  const luminance = (color) => {
    const channels = [color.red, color.green, color.blue].map((channel) => {
      const normalized = channel / 255;
      return normalized <= 0.03928
        ? normalized / 12.92
        : ((normalized + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  };
  const brighter = Math.max(luminance(left), luminance(right));
  const darker = Math.min(luminance(left), luminance(right));
  return (brighter + 0.05) / (darker + 0.05);
}

async function measureTextContrast(page, selector) {
  const measurements = await page.locator(selector).evaluateAll((elements) => {
    const parseColor = (value) => {
      const srgb = value.match(
        /^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)$/i
      );
      if (srgb) {
        return {
          red: Number(srgb[1]) * 255,
          green: Number(srgb[2]) * 255,
          blue: Number(srgb[3]) * 255,
          alpha: srgb[4] === undefined ? 1 : Number(srgb[4])
        };
      }
      const channels = value.match(/[\d.]+/g)?.map(Number) ?? [];
      return {
        red: channels[0] ?? 0,
        green: channels[1] ?? 0,
        blue: channels[2] ?? 0,
        alpha: channels[3] ?? 1
      };
    };
    const composite = (foreground, background) => ({
      red: foreground.red * foreground.alpha + background.red * (1 - foreground.alpha),
      green: foreground.green * foreground.alpha + background.green * (1 - foreground.alpha),
      blue: foreground.blue * foreground.alpha + background.blue * (1 - foreground.alpha),
      alpha: foreground.alpha + background.alpha * (1 - foreground.alpha)
    });
    return elements.flatMap((element) => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      if (
        style.display === 'none'
        || style.visibility !== 'visible'
        || Number(style.opacity) < 0.1
        || rect.width <= 1
        || rect.height <= 1
      ) {
        return [];
      }
      const ancestors = [];
      for (let current = element; current; current = current.parentElement) ancestors.unshift(current);
      let background = { red: 255, green: 255, blue: 255, alpha: 1 };
      for (const ancestor of ancestors) {
        background = composite(parseColor(getComputedStyle(ancestor).backgroundColor), background);
      }
      return [{
        text: (element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80),
        foregroundCss: style.color,
        foreground: parseColor(style.color),
        background
      }];
    });
  });
  return measurements;
}

function formatColor(color) {
  return `rgb(${color.red.toFixed(0)}, ${color.green.toFixed(0)}, ${color.blue.toFixed(0)})`;
}
