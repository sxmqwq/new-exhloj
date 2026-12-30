const { chromium } = require('playwright');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const script = fs.readFileSync(require('node:path').join(__dirname, '../dist/exhloj.user.js'), 'utf8');
const path = require('node:path');
const crypto = require('node:crypto');
const { fixturePdf, memoryIntro, memoryPages, combinedPages } = require('./fixtures/pdf-text.cjs');
const root = path.resolve(__dirname, '..');
process.chdir(root);
fs.mkdirSync('tests/output', { recursive: true });
const checks = [];
let browser, activeCheck, failure;
const html = (name, body = '', extra = '') => `<!doctype html><html data-page="${name}"><head><meta charset="utf-8"><title>Fixture</title></head>
<body class="page--${name}"><div class="main"><div class="row"><div class="medium-9 columns">${body}</div><div class="medium-3 columns"></div></div></div>${extra}</body></html>`;
async function fixture(name, body, context = {}, options = {}) {
  const page = await browser.newPage(options.timezoneId ? { timezoneId: options.timezoneId } : {});
  const errors = [], requests = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const req = route.request();
    requests.push({ url: req.url(), method: req.method(), kind: req.resourceType(), data: req.postData(), headers: req.headers() });
    if (req.isNavigationRequest()) return route.fulfill({ contentType: 'text/html', headers: options.pageHeaders, body: html(name, body, options.extra) });
    if (options.api) {
      const u = new URL(req.url());
      const spec = typeof options.api === 'function' ? await options.api(req) : options.api[`${req.method()} ${u.pathname}${u.search}`] || options.api[`${req.method()} ${u.pathname}`];
      if (spec) {
        if (spec.delay) await new Promise(resolve => setTimeout(resolve, spec.delay));
        try { return await route.fulfill({ status: spec.status || 200, contentType: spec.contentType || (spec.bytes ? 'application/octet-stream' : 'application/json'),
          headers: spec.headers || {}, body: spec.bytes ? Buffer.from(spec.bytes) : spec.text ?? JSON.stringify(spec.body ?? {}) }); } catch { return; }
      }
      if (options.strictApi) return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'Unexpected test endpoint' }) });
    }
    return route.fulfill({ status: options.status || 200, contentType: options.invalidJSON ? 'text/html' : 'application/json',
      body: options.invalidJSON ? '<html>login</html>' : JSON.stringify(req.method() === 'POST' ? { url: '/file/new-avatar.png' } : options.json || {}) });
  });
  await page.addInitScript(({ context, storage, remote, userId }) => {
    window.UiContext = context;
    window.UserContext = { _id: userId, bio: '<!-- exhloj: old marker -->' };
    window.unsafeWindow = window;
    window.__store = storage;
    window.__gm = [];
    window.__commands = [];
    window.__clipboard = [];
    window.__remote = remote;
    window.GM_getValue = (key, fallback) => Object.hasOwn(window.__store, key) ? window.__store[key] : fallback;
    window.GM_setValue = (key, value) => { window.__store[key] = value; };
    window.GM_registerMenuCommand = (name, fn) => window.__commands.push({ name, fn });
    window.GM_xmlhttpRequest = options => {
      if (options.method === 'GET' || window.__remote[options.url] || window.__remote[options.url.split('?')[0]]) {
        window.__gm.push({ url: options.url, method: options.method, headers: options.headers, anonymous: options.anonymous,
          ...(options.data ? { payload: JSON.parse(options.data) } : {}) });
        const response = window.__remote[options.url] || window.__remote[options.url.split('?')[0]];
        if (!response) return queueMicrotask(() => options.onerror(new Error('Unexpected external URL')));
        const timer = setTimeout(() => response.timeout ? options.ontimeout?.() : options.onload({ status: response.status || 200,
          responseText: response.text ?? JSON.stringify(response.json), finalUrl: response.finalUrl || options.url }), response.delay || 0);
        return { abort() { clearTimeout(timer); options.onabort?.(); } };
      }
      window.__gm.push({ url: options.url, method: options.method, payload: JSON.parse(options.data) });
      options.onload({ status: 200 });
    };
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => window.__clipboard.push(text) }, configurable: true });
  }, { context, storage: options.storage || {}, remote: options.remote || {}, userId: options.userId ?? 42 });
  await page.goto(`https://oj.hailiangedu.com${options.path || '/d/test/p/P1'}`);
  await page.addScriptTag({ content: script });
  return { page, errors, requests, async done() {
    assert.deepEqual(errors, [], 'No uncaught exceptions');
    assert.ok(requests.every(r => new URL(r.url).origin === 'https://oj.hailiangedu.com' || (options.attachments || []).includes(r.url) || (r.kind === 'image' && new URL(r.url).protocol === 'https:')), 'Only same-site active requests, explicit attachment links and passive Markdown images');
    await page.close();
  } };
}
async function check(name, work) {
  if (process.env.EXHLOJ_TEST_FILTER && !name.includes(process.env.EXHLOJ_TEST_FILTER)) return;
  activeCheck = name;
  await work(); checks.push(name); console.log('PASS', name);
}
async function openTitleMenu(page) {
  const popup = page.locator('#exhloj-title-popup');
  if (!await popup.isVisible()) await page.locator('#exhloj-title-toggle').click();
  await popup.waitFor(); return popup;
}
async function titleAction(page, action) { await (await openTitleMenu(page)).locator('[data-exh-action="' + action + '"]').click(); }
async function panelTab(page, tab) { await page.locator(`[data-panel-tab="${tab}"]`).click(); }
async function openControlCenter(page) {
  const menu = page.locator('.exhloj-local-menu a');
  if (await menu.isVisible()) await menu.click();
  else await page.evaluate(() => window.__commands.find(command => command.name === 'Extend HLOJ').fn());
  await page.locator('#exhloj-local-dialog[open]').waitFor();
}
async function openProfileInfo(page) {
  await page.getByRole('button', { name: '用户信息', exact: true }).click();
  await page.locator('#exhloj-profile-view').waitFor();
  return page.locator('#exhloj-profile-view');
}
async function openSettingsPage(page) { await openControlCenter(page); await panelTab(page, 'settings'); }
async function openDataPage(page) { await openControlCenter(page); await panelTab(page, 'data'); }
(async () => {
  browser = await chromium.launch({ ...(process.env.EXHLOJ_CHROME ? { executablePath: process.env.EXHLOJ_CHROME } : {}), headless: true, args: ['--no-sandbox'] });
  await check('core: search stays clickable, userscript command and lazy account menu open the same panel', async () => {
    const f = await fixture('homepage', '<input id="site-search" aria-label="搜索" style="position:fixed;bottom:18px;right:16px;width:125px;height:38px">'); const { page } = f;
    await page.locator('#site-search').click(); assert.equal(await page.locator('#site-search').evaluate(node => node === document.activeElement), true);
    assert.equal(await page.locator('[data-exh-fallback]').count(), 0);
    await openControlCenter(page);
    assert.equal(await page.locator('#exhloj-local-dialog').isVisible(), true);
    await page.locator('[data-exh-action="close"]').click();
    await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<ol id="menu-nav-user"><li><a href="/file">Files</a></li><li><a href="/home/domain">Domains</a></li><li><a href="Error: No route found for name: x">Broken</a></li></ol>'));
    await page.waitForSelector('.exhloj-local-menu');
    await page.addScriptTag({ content: script });
    await page.waitForTimeout(450);
    assert.equal(await page.locator('.exhloj-local-menu').count(), 1);
    assert.equal(await page.locator('[data-exh-fallback]').count(), 0);
    assert.equal(await page.locator('a[href="/home/domain"]').count(), 1);
    assert.equal(await page.locator('a[href^="Error:"]').count(), 0);
    assert.equal(f.requests.length, 1); assert.deepEqual(await page.evaluate(() => window.__gm), []);
    assert.equal(await page.evaluate(() => window.UserContext.bio), '<!-- exhloj: old marker -->');
    await f.done();
  });
  function compactRow(id, label, href, attrs = '') {
    return '<li class="menu__item"><a class="menu__link" id="' + id + '" href="' + href + '" ' + attrs + '><span class="icon"></span>' + label + '</a></li>';
  }
  const compactTopics = '<section class="section side section--problem-sidebar"><ol class="menu">' +
    compactRow('send', '递交', '/d/test/p/P1/submit') + '<li id="separator" class="menu__seperator"></li>' +
    compactRow('talk-zero', '讨论 (0)', '/discuss/problem/1') + compactRow('solution-zero', '题解 <span>（０）</span>', '/p/P1/solution') + '</ol></section>';
  const compactContest = '<section class="section side"><ol class="menu">' + compactRow('sim', '代码相似度查询', '/d/test/contest/42/sim') +
    compactRow('score', '成绩表', '/d/test/contest/42/scoreboard') + compactRow('contest-talk', '讨论', '/discuss/contest/42') + '</ol></section>';
  const compactNav = '<nav class="nav" id="menu"><ol class="nav__list nav__list--main">' +
    [['home','首页','/'],['problems','题库','/d/test/p'],['training','训练','/d/test/training/'],['contest','比赛','/contest'],
     ['homework','作业','/homework'],['discussion','讨论','/d/test/discuss'],['records','评测记录','/d/test/record'],
     ['rank','排名','/ranking'],['my','我的提交','/record?uid=42']].map(([id, label, href]) =>
      '<li class="nav__list-item"><a id="nav-' + id + '" class="nav__item" href="' + href + '">' + label + '</a></li>').join('') +
    '</ol><ol class="nav__list--secondary"><li><a id="other-nav" href="/p">题库</a></li></ol></nav>';
  const compactPage = { tdoc: { docId: '42', domainId: 'test' }, tsdoc: { uid: 42 }, pdoc: { docId: 1, title: 'Local', content: 'text' } };
  const compactSettings = { 'exhloj.coreui.settings.v1': { remote: false } };
  await check('menu visibility: problem, contest and navigation switches persist and restore the native links independently', async () => {
    const body = compactTopics + compactContest + '<div class="typo"><a id="in-statement" href="/p">题库</a></div>';
    const options = { storage: compactSettings, path: '/d/test/p/P1?tid=42', extra: compactNav };
    const f = await fixture('contest_detail_problem', body, compactPage, options), p = f.page;
    const switches = [['hideEmptyDiscussion','talk-zero'],['hideEmptySolution','solution-zero'],['showUnknownSimilarity','sim'],
      ['hideNavProblems','nav-problems'],['hideNavTraining','nav-training'],['hideNavDiscussion','nav-discussion'],['hideNavRecords','nav-records']];
    const snapshot = async () => Promise.all(switches.map(([,id]) => p.locator('#' + id).isVisible()));
    assert.deepEqual(await snapshot(), switches.map(() => false)); assert.equal(await p.locator('#separator').isVisible(), false);
    for (const id of ['send','score','contest-talk','nav-home','nav-contest','nav-homework','nav-rank','nav-my','in-statement','other-nav'])
      assert.equal(await p.locator('#' + id).isVisible(), true, id);
    await openSettingsPage(p); assert.equal(await p.locator('[name="showUnknownHomeworkSimilarity"]').isChecked(), false);
    for (const [key] of switches) {
      const box = p.locator('#exhloj-menu-options [name="' + key + '"]');
      assert.equal(await box.isChecked(), key !== 'showUnknownSimilarity'); await box.setChecked(key === 'showUnknownSimilarity');
      // Save one switch at a time. Previously exposed entries remain visible and the other defaults are unchanged.
      await p.locator('[data-exh-action="save-settings"]').click();
      assert.deepEqual(await snapshot(), switches.map(([other], j) => j <= switches.findIndex(([k]) => k === key)));
    }
    const saved = await p.evaluate(() => window.__store); assert.equal(f.requests.length, 1); await f.done();
    const g = await fixture('contest_detail_problem', body, compactPage, { ...options, storage: saved });
    for (const [,id] of switches) assert.equal(await g.page.locator('#' + id).isVisible(), true, id);
    assert.equal(await g.page.locator('#sim').getAttribute('href'), '/d/test/contest/42/sim'); assert.equal(g.requests.length, 1); await g.done();
  });
  await check('menu visibility: zero is explicit, counts and PJAX menus can change, unrelated actions keep their handlers', async () => {
    const f = await fixture('problem_detail', compactTopics + '<div id="late"></div>', compactPage, { storage: compactSettings, extra: compactNav }), p = f.page;
    await p.locator('#solution-zero').evaluate(a => { a.textContent = '题解（10）'; });
    await p.locator('#solution-zero').waitFor(); await p.locator('#talk-zero').evaluate(a => { a.textContent = '讨论'; });
    await p.locator('#talk-zero').waitFor();
    await p.locator('#talk-zero').evaluate(a => { a.dataset.count = '0'; }); await p.locator('#talk-zero').waitFor({ state: 'hidden' });
    await p.locator('#talk-zero').evaluate(a => { a.dataset.count = '1'; a.onclick = e => { e.preventDefault(); a.dataset.clicked = 'yes'; }; });
    await p.locator('#talk-zero').click(); assert.equal(await p.locator('#talk-zero').getAttribute('data-clicked'), 'yes');
    await p.evaluate(() => {
      history.pushState({}, '', '/d/test/p/P2'); document.querySelector('#talk-zero').textContent = '讨论 (0)';
      const nav = document.querySelector('#nav-problems'); nav.parentNode.replaceChildren(nav.cloneNode(true));
      window.dispatchEvent(new Event('pjax:end'));
    }); await p.locator('#talk-zero').waitFor({ state: 'hidden' }); assert.equal(await p.locator('#nav-problems').isVisible(), false);
    await openSettingsPage(p); await p.locator('[name="ui"]').uncheck(); await p.locator('[data-exh-action="save-settings"]').click();
    assert.equal(await p.locator('[data-exh-menu-hidden]').count(), 0); assert.equal(f.requests.length, 1); await f.done();
  });
  await check('menu visibility: contest similarity requires explicit permission, unknown is manual, known denial always wins', async () => {
    const f = await fixture('contest_detail', compactContest, { tdoc: { docId: '42', domainId: 'test', owner: 42 }, tsdoc: { uid: 42 } },
      { path: '/d/test/contest/42', storage: compactSettings }), p = f.page, entry = p.locator('#sim');
    assert.equal(await entry.isVisible(), false, 'ownership or an active href alone is not a grant');
    await entry.evaluate(a => { a.dataset.canViewSimilarity = 'true'; }); await entry.waitFor();
    await entry.evaluate(a => { a.setAttribute('aria-disabled','true'); }); await entry.waitFor({ state: 'hidden' });
    await openSettingsPage(p); await p.locator('[name="showUnknownSimilarity"]').check(); await p.locator('[data-exh-action="save-settings"]').click();
    assert.equal(await entry.isVisible(), false); await p.locator('[data-exh-action="close"]').click();
    await entry.evaluate(a => { a.removeAttribute('aria-disabled'); delete a.dataset.canViewSimilarity; }); await entry.waitFor();
    await openSettingsPage(p); await p.locator('[name="showUnknownSimilarity"]').uncheck(); await p.locator('[data-exh-action="save-settings"]').click();
    await p.locator('[data-exh-action="close"]').click(); await entry.waitFor({ state: 'hidden' });
    await p.evaluate(() => { UiContext.canViewSimilarity = true; document.body.append(document.createElement('div')); });
    await entry.waitFor();
    await p.evaluate(() => { window.UserContext._id = 71; document.body.append(document.createElement('div')); });
    await entry.waitFor({ state: 'hidden' });
    await p.evaluate(() => { history.pushState({}, '', '/d/test/homework/42'); document.documentElement.dataset.page = 'homework_detail'; window.UiContext.tdoc = { docId: '42', title: 'Homework', files: [] }; window.dispatchEvent(new Event('pjax:end')); });
    await entry.waitFor({ state: 'hidden' }); assert.equal(f.requests.length, 1); assert.deepEqual(await p.evaluate(() => window.__gm), []); await f.done();
  });
  await check('menu visibility: homework similarity is manual when unknown, independent of contest settings, and never overrides denial', async () => {
    const body = '<section class="section--homework-sidebar"><ol class="menu">' +
      compactRow('hw-sim','查重报告','/d/test/homework/57/sim') + compactRow('shared-sim','代码相似度查询','/d/test/contest/57/sim') +
      compactRow('hw-denied','代码查重','/d/test/homework/57/moss','data-permission-status="denied"') +
      compactRow('hw-scores','成绩表','/d/test/homework/57/scoreboard') + '</ol></section>';
    const ctx = { tdoc: { docId:'57', domainId:'test', rule:'homework', title:'作业 A', files:[] }, viewerId:42 };
    const opts = { path:'/d/test/homework/57', storage:{ 'exhloj.coreui.settings.v1':{ remote:false, options:{ showUnknownSimilarity:true } } } };
    const f = await fixture('homework_detail', body, ctx, opts), p = f.page;
    const wait = (id,yes) => p.locator('#'+id).waitFor({ state:yes ? 'visible' : 'hidden' });
    await wait('hw-sim',false); await wait('shared-sim',false); await wait('hw-denied',false); await wait('hw-scores',true);
    await openSettingsPage(p); await p.locator('[name="showUnknownHomeworkSimilarity"]').check(); await p.locator('[name="showUnknownSimilarity"]').uncheck();
    await p.locator('[data-exh-action="save-settings"]').click(); await p.locator('[data-exh-action="close"]').click();
    await wait('hw-sim',true); await wait('shared-sim',true); await wait('hw-denied',false);
    const saved = await p.evaluate(() => window.__store);
    await p.locator('#hw-sim').evaluate(a => a.parentElement.title = '权限不足'); await wait('hw-sim',false);
    await p.evaluate(() => {
      history.pushState({}, '', '/d/test/contest/57'); document.documentElement.dataset.page = 'contest_detail';
      window.UiContext.tdoc = {docId:'57',domainId:'test',rule:'oi'};
      window.dispatchEvent(new Event('pjax:end'));
    }); await wait('shared-sim',false);
    assert.equal(f.requests.length,1); assert.deepEqual(await p.evaluate(() => window.__gm),[]); await f.done();
    const g = await fixture('homework_scoreboard', body, ctx, { ...opts, path:'/d/test/homework/57/scoreboard', storage:saved });
    await g.page.locator('#hw-sim').waitFor(); await g.page.locator('#hw-denied').waitFor({state:'hidden'}); await g.done();
  });
  await check('menu visibility: homework permission must match the viewer, document and domain; lists and standalone problems stay untouched', async () => {
    const body = '<section class="section--homework-sidebar"><ol class="menu">'+compactRow('hs','代码相似度查询','/d/test/homework/57/sim')+'</ol></section>';
    const f = await fixture('problem_detail', body, { tdoc:{ docId:'57', domainId:'test', rule:'homework', title:'作业' }, viewerId:42, canViewSimilarity:true },
      { path:'/d/test/p/P1?tid=57', storage:compactSettings }), p=f.page, entry=p.locator('#hs');
    await entry.waitFor();
    await p.evaluate(() => { UiContext.canViewSimilarity=false; document.body.append(document.createElement('i')); }); await entry.waitFor({state:'hidden'});
    await p.evaluate(() => { history.replaceState({},'', '/d/test/homework/57/scoreboard'); document.documentElement.dataset.page='homework_scoreboard'; UiContext.canViewSimilarity=true; UiContext.viewerId=99; window.dispatchEvent(new Event('pjax:end')); }); await entry.waitFor({state:'hidden'});
    await p.evaluate(() => { UiContext.viewerId=42; document.body.append(document.createElement('i')); }); await entry.waitFor();
    await p.evaluate(() => { UiContext.tdoc.domainId='elsewhere'; document.body.append(document.createElement('i')); }); await entry.waitFor({state:'hidden'});
    await p.evaluate(() => { UiContext.tdoc.domainId='test'; UiContext.tdoc.docId='58'; document.body.append(document.createElement('i')); }); await entry.waitFor({state:'hidden'});
    await p.evaluate(() => { history.replaceState({},'', '/d/test/homework'); document.documentElement.dataset.page='homework_main'; window.dispatchEvent(new Event('pjax:end')); }); await entry.waitFor();
    await p.evaluate(() => { history.replaceState({},'', '/d/test/p/P1'); document.documentElement.dataset.page='problem_detail'; window.dispatchEvent(new Event('pjax:end')); }); await entry.waitFor();
    assert.equal(f.requests.length,1); assert.deepEqual(await p.evaluate(() => window.__gm),[]); await f.done();
  });
  await check('core: save UI switch and preserve ports across reinstall/page load', async () => {
    const f = await fixture('homepage', '');
    await openSettingsPage(f.page);
    await f.page.locator('[name="ui"]').uncheck();
    await f.page.locator('[name="cphPort"]').fill('12345');
    await f.page.locator('[data-exh-action="save-settings"]').click();
    const storage = await f.page.evaluate(() => window.__store); await f.done();
    const g = await fixture('problem_detail', '<ul class="problem__tags"></ul>', { pdoc: { content: 'test' } }, { storage });
    assert.equal(await (await openTitleMenu(g.page)).locator('[data-exh-action="problem-copy"],[data-exh-action="cph"],[data-exh-action="editor"]').count(), 0);
    assert.equal(await g.page.locator('html.exhloj-local-rounded').count(), 0);
    assert.equal(await g.page.locator('[data-exh-fallback]').count(), 0); await g.done();
  });
  await check('panel: a single menu entry replaces old tool links and preserves native account actions', async () => {
    const f = await fixture('homepage', '<ol id="menu-nav-user"><li><a href="/home/domain">我的域</a></li><li><a href="/file">我的文件</a></li><li><a href="/user/logout">登出</a></li><li data-exh-work-menu="contest-helper">比赛助手</li><li data-exh-work-menu="juan-open">卷王监视器</li><li data-exh-work-menu="user-open">用户工具</li></ol>');
    assert.equal(await f.page.locator('[data-exh-work-menu]').count(), 0); assert.equal(await f.page.locator('.exhloj-local-menu').count(), 1);
    assert.equal(await f.page.locator('#menu-nav-user a[href="/user/logout"]').count(), 1);
    await f.page.locator('.exhloj-local-menu a').click(); assert.equal(await f.page.locator('#exhloj-local-dialog').getAttribute('data-panel-section'), 'home');
    assert.equal(await f.page.locator('.exhloj-panel-card').count(), 6); assert.equal(await f.page.locator('.exhloj-panel-nav button').count(), 8);
    assert.deepEqual(await f.page.evaluate(() => window.__commands.map(x => x.name)), ['Extend HLOJ']);
    assert.equal(f.requests.length, 1); assert.deepEqual(await f.page.evaluate(() => window.__gm), []); await f.done();
  });
  await check('panel: all tools and automatic attendance settings share the same navigable dialog', async () => {
    const f = await fixture('homepage', ''); await openControlCenter(f.page);
    await f.page.locator('[data-exh-action="contest-helper"]').click(); assert.equal(await f.page.locator('#exhloj-contest-form').count(), 1);
    await f.page.locator('[data-exh-action="panel-attend"]').click(); assert.equal(await f.page.locator('#exhloj-attend-options').evaluate(node => node.open), true);
    assert.equal(await f.page.locator('[name="autoAttendTargets"]').isVisible(), true);
    for (const [tab, selector] of [['juan', '#exhloj-juan-form'], ['user', '#exhloj-user-options'], ['ranking', '#exhloj-ranking-options'], ['remote', '#exhloj-luogu-id'], ['settings', '#exhloj-local-settings'], ['data', '#exhloj-local-import'], ['home', '.exhloj-panel-grid']]) {
      await panelTab(f.page, tab); assert.equal(await f.page.locator(selector).count(), 1); assert.equal(await f.page.locator('dialog').count(), 1);
      assert.equal(await f.page.locator('.exhloj-panel-nav [aria-current="page"]').getAttribute('data-panel-tab'), tab);
    }
    assert.equal(f.requests.length, 1); assert.deepEqual(await f.page.evaluate(() => window.__gm), []); assert.deepEqual(await f.page.evaluate(() => window.__store), {}); await f.done();
  });
  await check('ranking layout: align and hide switches are independent across Hydro sticky tables, pagination and navigation', async () => {
    const columns = ['rank', 'user', 'rp', 'detail', 'detail', 'ac', 'bio'];
    const cg = '<colgroup>' + columns.map(key => '<col class="col--' + key + '">').join('') + '</colgroup>';
    const row = (tag, values) => '<tr>' + columns.map((key,i) => '<' + tag + ' class="col--' + key + '">' + values[i] + '</' + tag + '>').join('') + '</tr>';
    const native = '<style>.data-table{width:100%;table-layout:fixed;border-collapse:collapse}.col--rank,.col--detail,.col--ac{width:50px;text-align:center}.col--rp{width:60px;text-align:right}.col--user{width:280px}.col--bio{text-align:left}@media(max-width:600px){.col--detail,.col--bio{display:none}}</style>';
    const tables = '<div class="section__table-container"><table class="data-table section__table-header">' + cg + '<thead>' +
      row('th',['排名','用户名','RP','题目','比赛','通过','个人简介']) + '</thead></table><table class="data-table">' + cg + '<tbody>' +
      row('td',[1,'User',100,10,20,30,'简介文字']) + '</tbody></table></div>';
    const f = await fixture('ranking', native + '<div data-fragment-id="ranking">' + tables + '</div><table id="other"><tr><td class="col--bio">other</td></tr></table>', {}, { path: '/d/test/ranking' }), p = f.page;
    const field = name => p.locator('#exhloj-ranking-options [name="' + name + '"]');
    const cell = (tag, key) => p.locator('[data-fragment-id="ranking"] ' + tag + '.col--' + key).first();
    const x = el => el.evaluate(node => node.getBoundingClientRect().x);
    const initial = await x(cell('td','rp'));
    await openControlCenter(p); await panelTab(p, 'ranking');
    assert.ok(!await field('rankingAlignLeft').isChecked() && !await field('rankingHideBio').isChecked());
    await field('rankingAlignLeft').check();
    assert.equal(await cell('th','rp').evaluate(n => getComputedStyle(n).textAlign), 'left');
    assert.ok(await x(cell('td','rp')) < initial - 30, 'the stats move toward the username');
    assert.equal(await cell('td','bio').isVisible(), true);
    await field('rankingHideBio').check();
    assert.equal(await cell('th','bio').isVisible(), false); assert.equal(await cell('td','bio').isVisible(), false);
    for (const key of ['rp','detail','ac']) assert.ok(Math.abs(await x(cell('th',key)) - await x(cell('td',key))) < 1);
    assert.ok(await x(cell('td','rp')) < initial - 30, 'hiding the bio must not stretch the username column');
    assert.equal(await p.locator('#other td').isVisible(), true);
    await field('rankingAlignLeft').uncheck();
    assert.equal(await cell('td','rp').evaluate(n => getComputedStyle(n).textAlign), 'right');
    assert.equal(await cell('td','bio').isVisible(), false);
    await field('rankingAlignLeft').check();
    await panelTab(p, 'settings'); await p.locator('[data-exh-action="save-settings"]').click(); await p.locator('[data-exh-action="close"]').click();
    const saved = await p.evaluate(() => JSON.parse(window.__store['exhloj.coreui.settings.v1']).options);
    assert.ok(saved.rankingHideBio && saved.rankingAlignLeft, 'the general settings form keeps ranking preferences');
    await p.evaluate(html => { document.querySelector('[data-fragment-id="ranking"]').innerHTML = html; history.pushState({}, '', '?page=2'); window.dispatchEvent(new Event('pjax:end')); }, tables);
    assert.equal(await cell('td','bio').isVisible(), false);
    await p.setViewportSize({ width: 430, height: 800 }); assert.equal(await cell('td','detail').isVisible(), false);
    await p.setViewportSize({ width: 1280, height: 800 });
    await p.evaluate(() => { history.pushState({}, '', '/d/test/contest/42/scoreboard'); document.documentElement.dataset.page = 'contest_scoreboard'; window.dispatchEvent(new Event('pjax:end')); });
    await cell('td','bio').waitFor(); assert.equal(await cell('td','rp').evaluate(n => getComputedStyle(n).textAlign), 'right');
    assert.equal(f.requests.length, 1); await f.done();
  });
  await check('panel: disabled tools can be enabled in settings and the dashboard fits desktop and mobile', async () => {
    const f = await fixture('homepage', '', {}, { storage: { 'exhloj.coreui.settings.v1': { contestHelper: false } } });
    await openControlCenter(f.page); assert.equal(await f.page.locator('.exhloj-panel-card[data-exh-action="contest-helper"]').isDisabled(), true);
    await panelTab(f.page, 'contest'); await f.page.locator('[data-exh-action="panel-settings"]').click(); await f.page.locator('[name="contestHelper"]').check(); await f.page.locator('[data-exh-action="save-settings"]').click();
    await panelTab(f.page, 'contest'); assert.equal(await f.page.locator('#exhloj-contest-form').count(), 1); await panelTab(f.page, 'home');
    for (const [width, height, name] of [[1280, 900, 'desktop'], [400, 800, 'mobile']]) {
      await f.page.setViewportSize({ width, height }); const box = await f.page.locator('#exhloj-local-dialog').boundingBox(); assert.ok(box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= height);
      assert.equal(await f.page.locator('.exhloj-dialog-body').evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
      // Keep the README preview useful across releases. The live dialog still shows the installed version.
      await f.page.locator('#exhloj-local-dialog').screenshot({
        path: `tests/output/panel-${name}.png`,
        style: '#exhloj-local-dialog .exhloj-panel-brand { display: none !important; }',
      });
    }
    assert.equal(f.requests.length, 1); await f.done();
  });
  await check('core: JSON round trip, invalid imports atomic, sensitive legacy keys excluded, safe cache rendering', async () => {
    const f = await fixture('homepage', ''); const { page } = f;
    await openDataPage(page);
    const data = { format: 'exhloj-core-ui', schemaVersion: 1, settings: { ui: true }, cache: {
      'exhloj.user': { title: '<img src=x onerror="window.injected=1">' }, 'exhloj.token': 'secret', 'exhloj.passwords': [{ password: 'secret' }] } };
    await page.locator('#exhloj-local-import').fill(JSON.stringify(data));
    await page.locator('[data-exh-action="import"]').click();
    const before = await page.evaluate(() => JSON.stringify(window.__store));
    await page.locator('#exhloj-local-import').fill(JSON.stringify({ ...data, settings: { cphPort: 999999 } }));
    await page.locator('[data-exh-action="import"]').click();
    assert.equal(await page.evaluate(() => JSON.stringify(window.__store)), before);
    await page.locator('[data-exh-action="view-cache"]').click();
    const text = await page.locator('#exhloj-local-dialog pre').innerText();
    assert.ok(!text.includes('secret')); assert.equal(await page.locator('#exhloj-local-dialog img').count(), 0);
    assert.equal(await page.evaluate(() => window.injected), undefined);
    const result = JSON.parse(text); assert.deepEqual(Object.keys(result.cache), ['exhloj.user']);
    assert.equal(result.settings.ui, true); await f.done();
  });
  await check('core: downloadable backup is valid UTF-8 JSON; unified panel fits desktop and mobile', async () => {
    const f = await fixture('homepage', ''); const { page } = f;
    await page.setViewportSize({ width: 1280, height: 900 });
    await openDataPage(page);
    await page.screenshot({ path: 'tests/output/settings-desktop.png' });
    const waiting = page.waitForEvent('download');
    await page.locator('[data-exh-action="export"]').click();
    const download = await waiting;
    const backup = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
    assert.equal(backup.format, 'exhloj'); assert.equal(backup.schemaVersion, 1);
    await page.setViewportSize({ width: 400, height: 800 });
    await page.screenshot({ path: 'tests/output/settings-mobile.png' });
    const bounds = await page.locator('#exhloj-local-dialog').boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 400);
    assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 800); await f.done();
  });
  await check('ui: exact multilingual Markdown and CPH payload, sends only to chosen local endpoint', async () => {
    const body = '<div class="section__body"><ul class="problem__tags"></ul></div><pre><code class="language-input1">1 &lt; 2\n</code></pre><pre><code class="language-output1">3\n</code></pre>';
    const f = await fixture('problem_detail', body, { domain: { _id: 'test' }, pdoc: { _id: 'problem1', title: 'Title', content: JSON.stringify({ en: 'English', zh: '# 中文\n\n$x&lt;y$' }), config: { timeMax: 2000, memoryMax: 512, subType: 'a', type: 'interactive' } }, tdoc: { _id: 'contest1', title: 'Round', pids: [1, 2, 3] } });
    await titleAction(f.page, 'problem-copy');
    assert.deepEqual(await f.page.evaluate(() => window.__clipboard), ['# 中文\n\n$x&lt;y$']);
    await titleAction(f.page, 'cph');
    let gm = await f.page.evaluate(() => window.__gm);
    assert.equal(gm.length, 1); assert.equal(gm[0].url, 'http://localhost:27121/');
    assert.deepEqual(gm[0].payload.tests, [{ input: '1 < 2\n', output: '3\n' }]);
    assert.equal(gm[0].payload.batch.size, 1); assert.equal(gm[0].payload.interactive, true);
    assert.equal(gm[0].payload.input.fileName, 'a.in');
    assert.equal(gm[0].payload.memoryLimit, 512); assert.equal(gm[0].payload.timeLimit, 2000);
    await titleAction(f.page, 'editor');
    gm = await f.page.evaluate(() => window.__gm); assert.equal(gm.length, 2); assert.equal(gm[1].url, 'http://localhost:10045/');
    assert.equal(f.requests.length, 1); await f.done();
  });
  await check('ui: delayed context and JSON fallback for problem copying', async () => {
    const f = await fixture('problem_detail', '<ul class="problem__tags"></ul>', {}, { json: { pdoc: { title: 'Server', content: '# exact\n', config: {} } } });
    await titleAction(f.page, 'problem-copy');
    await f.page.waitForFunction(() => window.__clipboard.length === 1);
    assert.deepEqual(await f.page.evaluate(() => window.__clipboard), ['# exact\n']);
    await titleAction(f.page, 'problem-copy');
    assert.equal(f.requests.length, 2); assert.equal(f.requests[1].method, 'GET'); await f.done();
  });
  const fileHeader = '<div class="section"><div class="section__header"><h1>介绍</h1></div></div>';
  await check('attachments: homework PDF is inside its helper, direct downloads handle Unicode and zero bytes, mobile fits', async () => {
    const id = '6afc2eebffdcf3e7f6e6420e', root = '/d/pnoi/homework/' + id, file = '20261118-pre.pdf', unicode = 'a #&中文.txt';
    const tdoc = { docId: id, title: '<b>Title</b>', files: [
      { name: file, size: 144794 }, { name: unicode, size: 2048 }, { name: 'long'.repeat(32) + '.txt', size: 0 }, { name: file, size: 144794 },
    ] };
    const f = await fixture('homework_detail', fileHeader, {}, { path: root, api: {
      ['GET ' + root]: { body: { tdoc } },
    }, strictApi: true }); const p = f.page;
    await p.getByRole('heading', { name: 'Homework Introduction - <b>Title</b>', exact: true }).waitFor();
    assert.equal(await p.getByText(file, { exact: true }).count(), 0); assert.equal(await p.locator('#exhloj-local-homework-files').count(), 0);
    assert.equal(await p.locator('#exhloj-title-toggle').innerText(), '作业工具');
    const menu = await openTitleMenu(p); await menu.getByRole('menuitem', { name: '作业助手', exact: true }).click();
    const box = p.getByRole('region', { name: '作业附件（3）' });
    assert.equal(await box.getByRole('link', { name: unicode }).getAttribute('href'), root + '/file/public/' + encodeURIComponent(unicode));
    assert.deepEqual(await box.locator('small').allTextContents(), ['141.4 KiB', '2.0 KiB', '0 B']);
    assert.equal(f.requests.length, 2, 'one document navigation and one shared metadata request');
    assert.equal(await box.getByRole('link', { name: file }).getAttribute('href'), root + '/file/public/' + file);
    assert.equal(await box.getByRole('link', { name: file }).getAttribute('download'), file);
    await p.setViewportSize({ width: 375, height: 720 });
    assert.ok(await box.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
    await p.locator('[data-exh-action="close"]').click(); await titleAction(p, 'contest-helper');
    assert.equal(await box.locator('a').count(), 3); assert.equal(f.requests.length, 2); await f.done();
  });
  function nativeFileSection(path, control = '') {
    return '<section id="site-files" class="section"><div class="section__header"><h1>Files</h1>' + control + '</div>' +
      '<div class="section__body files" data-type="private" data-fragment-id="files-private"><table><tbody>' +
      '<tr data-filename="round.pdf" data-size="32"><td class="col--name"><a href="' + path + '">round.pdf</a></td><td class="col--size">32 B</td></tr>' +
      '</tbody></table></div></section>';
  }
  await check('attachments: contest helper keeps native participant download URLs and leaves management controls intact', async () => {
    const root = '/d/test/contest/42', url = root + '/file/private/round.pdf?from=site', tdoc = { docId: '42', files: [{ name: 'public.in' }], privateFiles: [{ name: 'not-released.zip' }] };
    const f = await fixture('contest_detail', fileHeader + nativeFileSection(url), { tdoc }, { path: root });
    const p = f.page; assert.equal(await p.locator('#site-files').isVisible(), false);
    await titleAction(p, 'contest-helper'); const box = p.getByRole('region', { name: '比赛附件（2）' });
    assert.equal(await box.getByRole('link', { name: 'round.pdf' }).getAttribute('href'), 'https://oj.hailiangedu.com' + url);
    assert.equal(await box.getByRole('link', { name: 'public.in' }).getAttribute('href'), root + '/file/public/public.in');
    assert.equal(await box.getByText('not-released.zip').count(), 0); assert.equal(await box.locator('small').first().innerText(), '—');
    assert.equal(f.requests.length, 1);
    await panelTab(p, 'settings'); await p.locator('[name="contestHelper"]').uncheck(); await p.locator('[data-exh-action="save-settings"]').click();
    await p.locator('[data-exh-action="close"]').click(); await p.locator('#site-files').waitFor(); await f.done();
    for (const [name, control] of [['contest_manage', ''], ['contest_detail', '<button type="button">管理</button>']]) {
      const g = await fixture(name, fileHeader + nativeFileSection(url, control), { tdoc }, { path: name === 'contest_manage' ? root + '/manage' : root });
      assert.equal(await g.page.locator('#site-files').isVisible(), true); await g.done();
    }
  });
  await check('attachments: scoreboard reads detail on open, retarget clears old links, a denied read can be retried', async () => {
    const a = '/d/test/contest/11', b = '/d/other/homework/12'; let attempts = 0;
    const f = await fixture('contest_scoreboard', fileHeader, { tdoc: { docId: '11' } }, { path: a + '/scoreboard', strictApi: true, api: req => {
      const path = new URL(req.url()).pathname;
      if (path === a) return { body: { tdoc: { docId: '11', files: [{ name: 'old.txt' }] } } };
      if (path === b) return ++attempts === 1 ? { status: 403 } : { body: { tdoc: { docId: '12' } } };
    } });
    const p = f.page, box = p.locator('#exhloj-contest-files'), form = p.locator('#exhloj-contest-form'); assert.equal(f.requests.length, 1);
    await titleAction(p, 'contest-helper'); await box.getByRole('link', { name: 'old.txt' }).waitFor();
    await form.locator('[name="domain"]').fill('other'); await form.locator('[name="kind"]').selectOption('homework'); await form.locator('[name="tid"]').fill('12');
    assert.equal(await box.locator('a').count(), 0); assert.equal(f.requests.length, 2);
    await box.getByRole('button', { name: '查看附件' }).click(); await box.getByText(/403/).waitFor();
    await box.getByRole('button', { name: '重试' }).click(); await box.getByText('暂无可下载的附件。').waitFor();
    assert.equal(await box.getByRole('heading').innerText(), '作业附件'); assert.equal(attempts, 2); await f.done();
  });
  await check('attachments: late replies cannot repopulate a different target or survive a route change', async () => {
    const a = '/d/test/homework/11', other = '/d/test/homework/12';
    const f = await fixture('homework_scoreboard', fileHeader, {}, { path: a + '/scoreboard', strictApi: true, api: {
      ['GET ' + a]: { delay: 450, body: { tdoc: { docId: '11', files: [{ name: 'old.txt' }] } } },
      ['GET ' + other]: { body: { tdoc: { docId: '12', files: [{ name: 'new.txt' }] } } },
    } });
    const p = f.page, box = p.locator('#exhloj-contest-files');
    await titleAction(p, 'contest-helper'); await p.locator('#exhloj-contest-form [name="tid"]').fill('12');
    await box.getByRole('button', { name: '查看附件' }).click(); await box.getByRole('link', { name: 'new.txt' }).waitFor();
    await p.waitForTimeout(500); assert.deepEqual(await box.locator('a').allTextContents(), ['new.txt']);
    await p.evaluate(() => { history.pushState({}, '', '/d/test/homework/13/scoreboard'); window.dispatchEvent(new Event('pjax:end')); });
    await p.locator('#exhloj-local-dialog').waitFor({ state: 'hidden' }); await f.done();
  });
  await check('ui: dynamic scoreboard medals and visible earliest record recalculation', async () => {
    const f = await fixture('homework_scoreboard', '<h2 class="text-center">Round</h2><div class="section__table-container"><table class="data-table"><tbody><tr><td class="col--rank">1</td><td class="col--problem"><a href="/record/680000020000000000000001">50</a></td></tr><tr><td class="col--rank">2</td><td class="col--problem"><a href="/record/680000010000000000000001">100</a></td></tr></tbody></table></div>', {}, { path: '/d/test/homework/hw/scoreboard' });
    assert.equal(await f.page.locator('.exhloj-local-medal').count(), 2);
    assert.equal(await f.page.locator('.exhloj-local-earliest').innerText(), '100 ◷');
    await f.page.locator('tbody tr').first().locator('.col--problem').evaluate(node => { node.innerHTML = '<a href="/record/680000000000000000000001">20</a>'; });
    await f.page.waitForFunction(() => document.querySelector('.exhloj-local-earliest')?.textContent.includes('20'));
    assert.equal(await f.page.locator('.exhloj-local-earliest').count(), 1);
    assert.equal(await f.page.locator('.exhloj-local-earliest-label').count(), 1);
    assert.equal(await f.page.locator('h2 a').getAttribute('href'), '/d/test/homework/hw'); await f.done();
  });
  await check('ui: solution Markdown by ID, including permission-denied/missing records', async () => {
    const body = '<ul class="dczcomments__list view--solution"><li class="dczcomments__item"><div class="media"><div class="media__left top"></div><div class="typo richmedia" data-raw-url="/d/test/p/P1/solution/sol1/raw">Rendered</div></div></li></ul>';
    const f = await fixture('problem_solution', body, {}, { json: { psdocs: [{ _id: 'sol1', content: '**raw**\n' }] } });
    assert.equal(f.requests.length, 1);
    await f.page.locator('[data-exh-action="solution-copy"]').click();
    await f.page.waitForFunction(() => window.__clipboard.length === 1);
    assert.deepEqual(await f.page.evaluate(() => window.__clipboard), ['**raw**\n']);
    await f.page.locator('[data-exh-action="solution-copy"]').evaluate(node => node.dataset.solutionId = 'missing');
    await f.page.locator('[data-exh-action="solution-copy"]').click();
    assert.match(await f.page.locator('#exhloj-local-toast').innerText(), /没有找到/); await f.done();
  });
  await check('ui: avatar only writes on click, URL validation, no unrelated account mutations', async () => {
    const f = await fixture('home_account', '<div class="section"><h1>Account</h1></div>');
    assert.equal(f.requests.length, 1);
    await f.page.locator('[name="exhloj-local-avatar-url"]').fill('javascript:alert(1)');
    await f.page.locator('[data-exh-action="avatar-save"]').click(); assert.equal(f.requests.length, 1);
    await f.page.locator('[name="exhloj-local-avatar-url"]').fill('/file/42/pic.png');
    await f.page.locator('[data-exh-action="avatar-save"]').click();
    await f.page.waitForFunction(() => document.querySelector('#exhloj-local-toast')?.textContent.includes('已更新'));
    assert.equal(f.requests.length, 2); assert.equal(f.requests[1].method, 'POST');
    assert.equal(f.requests[1].url, 'https://oj.hailiangedu.com/home/avatar');
    assert.deepEqual(JSON.parse(f.requests[1].data), { avatar: 'url:https://oj.hailiangedu.com/file/42/pic.png' }); await f.done();
  });
  await check('ui: 71-bit permission value and escaped role strings', async () => {
    const f = await fixture('user_detail', '', { udoc: { _id: 7, perm: `BigInt::${(1n << 70n) | (1n << 67n) | 1n}`, role: '<script>bad</script>' } }, { path: '/user/7' });
    const view = await openProfileInfo(f.page); await view.getByText('拥有权限（3）', { exact: true }).click();
    assert.match(await view.innerText(), /<script>bad<\/script>/);
    assert.equal(await f.page.locator('#exhloj-local-dialog script').count(), 0);
    assert.equal(await f.page.locator('#exhloj-local-dialog td').filter({ hasText: /^✓$/ }).count(), 3); await f.done();
  });
  await check('core: no context, corrupt storage, failed OJ JSON cause a visible error without request loops', async () => {
    const f = await fixture('problem_detail', '<ul class="problem__tags"></ul>', {}, { invalidJSON: true, storage: { 'exhloj.coreui.settings.v1': 'broken JSON' } });
    await titleAction(f.page, 'problem-copy');
    await f.page.waitForFunction(() => document.querySelector('#exhloj-local-toast')?.textContent.includes('JSON'));
    // The explicit click can share the initial remote-module request or retry it after failure.
    const count = f.requests.length; assert.ok(count === 2 || count === 3);
    await f.page.waitForTimeout(1200);
    assert.equal(f.requests.length, count, 'An error must not create background retries');
    const retry = f.page.waitForResponse(response => (response.request().headers().accept || '').includes('application/json'));
    await titleAction(f.page, 'problem-copy'); await retry;
    assert.equal(f.requests.length, count + 1, 'A later explicit click must make a fresh attempt'); await f.done();
  });
  await check('core: event replay, listener-free broadcasts and SPA route refresh', async () => {
    const f = await fixture('homepage', '<ul class="problem__tags"></ul>');
    const result = await f.page.evaluate(async () => {
      const core = window.UiContext.exhloj.core;
      core.broadcast('no-listeners', 7);
      let value = 0; core.on('no-listeners', data => { value = data; });
      await Promise.resolve();
      history.pushState({}, '', '/d/test/p/2');
      document.documentElement.dataset.page = 'problem_detail';
      window.UiContext.pdoc = { content: 'new route', config: {}, title: 'New' };
      return value;
    });
    assert.equal(result, 7);
    await f.page.waitForSelector('#exhloj-title-toggle');
    await titleAction(f.page, 'problem-copy');
    assert.deepEqual(await f.page.evaluate(() => window.__clipboard), ['new route']); await f.done();
  });
  const noAuto = { 'exhloj.coreui.settings.v1': JSON.stringify({ remoteAuto: false }) };
  const titleFixture = '<style>*{box-sizing:border-box}body{font:15px/1.5 system-ui;margin:0;padding:12px;background:#edf1f3;color:#243744}.row{max-width:800px;margin:auto}.section{background:white;overflow:hidden;border-radius:6px}.section__header,.section__body{padding:12px 15px}.section__header h1{font-size:20px;margin:0}.section__tools{position:absolute;right:0}.problem__tags{display:flex;flex-wrap:wrap;margin:0!important;padding:0!important;list-style:none!important;font-size:0;word-break:keep-all}.problem__tag-item{display:inline-flex;align-items:center;font-size:14px;line-height:30px!important;min-height:30px;min-width:30px;padding:0 10px!important;margin-left:3px;margin-bottom:5px;background:#eef1f3}#statement{min-height:265px}#native-star{padding:0;border:0;background:none}</style>' +
    '<section class="section"><div class="section__header"><h1 class="section__title"><button id="native-star" aria-label="收藏">☆</button> E. [QOJ17416] Prefix MEX Equation</h1><div class="section__tools"><a href="#next" id="next">下一题</a></div></div>' +
    '<div class="section__body"><ul class="problem__tags"><span class="problem__tag-item">传统题</span><span class="problem__tag-item">3000ms</span><span class="problem__tag-item">1024MiB</span></ul><div id="statement"><h2>题目描述</h2><p>题面正文</p></div></div></section>';
  const titleContext = { pdoc: { docId: 12, title: '[QOJ17416] Prefix MEX Equation', content: '题面正文', config: {} } };
  await check('source tags: QOJ link has readable text and its padded area opens the original from Hydro zero-font tags', async () => {
    const f = await fixture('problem_detail', titleFixture, titleContext, { storage: noAuto }), p = f.page;
    const link = p.getByRole('link', { name: 'QOJ 17416', exact: true }), target = 'https://qoj.ac/problem/17416';
    async function measureTag(item) {
      return item.evaluate(node => {
        const rect = node.getBoundingClientRect(), text = document.createRange(); text.selectNodeContents(node);
        const native = document.querySelector('.problem__tags > .problem__tag-item');
        return { font: getComputedStyle(node).fontSize, nativeFont: getComputedStyle(native).fontSize,
          width: rect.width, height: rect.height, nativeHeight: native.getBoundingClientRect().height, textWidth: text.getBoundingClientRect().width,
          hit: node.contains(document.elementFromPoint(rect.left + 3, rect.top + rect.height / 2)) };
      });
    }
    for (const width of [960, 320]) {
      await p.setViewportSize({ width, height: 600 });
      assert.equal(await p.locator('.problem__tags').evaluate(n => getComputedStyle(n).fontSize), '0px');
      const m = await measureTag(link); assert.equal(m.font, m.nativeFont, JSON.stringify(m));
      assert.ok(m.height >= m.nativeHeight && m.textWidth >= 45 && m.width >= m.textWidth + 12 && m.hit, JSON.stringify(m));
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await p.context().route(target, route => route.fulfill({ contentType: 'text/html', body: 'QOJ 17416' }));
    const pending = p.context().waitForEvent('page'); await link.click({ position: { x: 3, y: 14 } });
    const opened = await pending; await opened.waitForURL(target); await opened.close();
    assert.equal(await p.locator('#exhloj-title-popup').count(), 0); await f.done();
    const local = await fixture('problem_detail', titleFixture, { pdoc: { ...titleContext.pdoc, title: '本地练习' } });
    const search = local.page.getByRole('button', { name: '查找原题', exact: true });
    const m = await measureTag(search); assert.equal(m.font, m.nativeFont); assert.ok(m.height >= m.nativeHeight && m.hit);
    await search.click({ position: { x: 3, y: 14 } }); await local.page.locator('#exhloj-search-query').waitFor(); await local.done();
  });
  await check('title menu: source stays in native tags and opening does not move the statement on desktop or mobile', async () => {
    const f = await fixture('problem_detail', titleFixture, titleContext, { storage: noAuto }), p = f.page;
    for (const width of [960, 320]) {
      await p.setViewportSize({ width, height: 530 });
      const button = p.locator('.section__header > #exhloj-title-toggle'), statement = p.locator('#statement');
      assert.equal(await button.innerText(), '题目工具');
      assert.equal(await p.locator('ul.problem__tags > li#exhloj-local-remote > a').getAttribute('href'), 'https://qoj.ac/problem/17416');
      assert.equal(await p.locator('[data-exh-action="problem-copy"],.problem__tags button').count(), 0);
      const y = (await statement.boundingBox()).y, trigger = await button.boundingBox(), heading = await p.locator('h1').boundingBox();
      assert.ok(trigger.x >= heading.x + heading.width - 1, 'Tools sit to the right of the native title');
      await button.focus(); await p.keyboard.press('ArrowDown');
      const popup = p.getByRole('menu', { name: '题目工具' }); await popup.waitFor();
      assert.equal((await statement.boundingBox()).y, y);
      assert.equal(await p.locator(':focus').getAttribute('data-exh-action'), 'problem-copy');
      await p.keyboard.press('End'); assert.equal(await p.locator(':focus').getAttribute('data-exh-action'), 'editor-settings');
      const bounds = await popup.boundingBox(); assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width && bounds.y + bounds.height <= 530);
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      if (width === 960) {
        await p.keyboard.press('Escape'); await button.click();
        const card = await p.locator('.section').boundingBox();
        await p.screenshot({ path: 'tests/output/title-menu-desktop.png', clip: { x: card.x, y: card.y, width: card.width, height: Math.ceil(bounds.y + bounds.height - card.y + 12) } });
      }
      await p.keyboard.press('Escape'); assert.equal(await p.locator(':focus').getAttribute('id'), 'exhloj-title-toggle');
      assert.equal(await popup.count(), 0); assert.equal((await statement.boundingBox()).y, y);
    }
    await openTitleMenu(p); await p.locator('#native-star').click(); assert.equal(await p.getByRole('menu').count(), 0);
    assert.equal(await p.locator('#next').getAttribute('href'), '#next'); assert.deepEqual(await p.evaluate(() => window.__gm), []); await f.done();
  });
  await check('title menu: late Hydro header and replacement tag list reuse one entry and never attach to the sidebar', async () => {
    const f = await fixture('problem_detail', '<ul class="problem__tags"></ul>', titleContext, { storage: noAuto }), p = f.page;
    assert.equal(await p.locator('#exhloj-title-toggle.exhloj-title-fallback').count(), 1);
    await openTitleMenu(p);
    await p.evaluate(html => { document.querySelector('.medium-3').innerHTML = '<div class="section__header"><h1>我的信息</h1></div>';
      document.querySelector('.medium-9').innerHTML = html; window.dispatchEvent(new Event('vjContentNew')); }, titleFixture);
    await p.waitForSelector('.medium-9 .section__header > #exhloj-title-toggle');
    assert.equal(await p.locator('#exhloj-title-toggle').count(), 1); assert.equal(await p.locator('.medium-3 button').count(), 0);
    assert.equal(await p.locator('ul.problem__tags > li a[href="https://qoj.ac/problem/17416"]').count(), 1);
    await titleAction(p, 'problem-copy'); assert.deepEqual(await p.evaluate(() => window.__clipboard), ['题面正文']); await f.done();
  });
  await check('title menu: independent editors inherit the legacy switch and keep saved ports across upgrade', async () => {
    const key = 'exhloj.coreui.settings.v1', f = await fixture('problem_detail', titleFixture, titleContext, {
      storage: { [key]: { options: { cph: false }, cphPort: 40001, editorPort: 40002 } } }), p = f.page;
    let menu = await openTitleMenu(p); assert.equal(await menu.locator('[data-exh-action="editor"],[data-exh-action="cph"]').count(), 0);
    await titleAction(p, 'editor-settings');
    assert.equal(await p.locator(':focus').getAttribute('name'), 'cph'); assert.equal(await p.locator('[name="editorPort"]').isVisible(), false);
    await p.locator('[name="editor"]').check(); assert.equal(await p.locator('[name="editorPort"]').inputValue(), '40002');
    await p.locator('[data-exh-action="save-settings"]').click(); await p.locator('[data-exh-action="close"]').click();
    menu = await openTitleMenu(p); assert.equal(await menu.locator('[data-exh-action="cph"]').count(), 0);
    await titleAction(p, 'editor'); assert.equal(await p.evaluate(() => window.__gm[0].url), 'http://localhost:40002/');
    await titleAction(p, 'editor-settings'); await p.locator('[name="editor"]').uncheck(); await p.locator('[name="cph"]').check();
    await p.locator('[data-exh-action="save-settings"]').click();
    const storage = await p.evaluate(() => window.__store); assert.equal(JSON.parse(storage[key]).editorPort, 40002); await f.done();
    const g = await fixture('problem_detail', titleFixture, titleContext, { storage }); menu = await openTitleMenu(g.page);
    assert.equal(await menu.locator('[data-exh-action="editor"]').count(), 0);
    await titleAction(g.page, 'cph'); assert.equal(await g.page.evaluate(() => window.__gm[0].url), 'http://localhost:40001/'); await g.done();
  });
  await check('title menu: scoreboard preserves its native controls, shows Rating first and performs no settlement on open', async () => {
    const body = '<div class="section"><div class="section__header"><h1 class="section__title">比赛榜单 <a id="csv" href="#export">导出榜单</a></h1><div class="section__tools"><button id="filter">筛选</button></div></div></div>';
    const f = await fixture('contest_scoreboard', body, { tdoc: { docId: '12' } }, { path: '/d/test/contest/12/scoreboard' });
    const popup = await openTitleMenu(f.page); assert.equal(await f.page.locator('#exhloj-title-toggle').innerText(), '比赛工具');
    assert.equal(await popup.getByRole('menuitem').first().getAttribute('data-exh-action'), 'user-rate-current');
    assert.equal(await popup.locator('[data-exh-action="contest-helper"]').count(), 1);
    assert.equal(await f.page.locator('#csv').getAttribute('href'), '#export'); await f.page.locator('#filter').click();
    assert.equal(await popup.count(), 0); assert.equal(f.requests.length, 1); assert.deepEqual(await f.page.evaluate(() => window.__store), {}); await f.done();
  });
  await check('title menu: unrecognized source opens search without sending, and hidden contest sources stay hidden in both places', async () => {
    const local = { pdoc: { docId: 12, title: '练习', content: '题意', config: {} } };
    const f = await fixture('problem_detail', '<ul class="problem__tags"></ul>', local);
    await f.page.getByRole('button', { name: '查找原题', exact: true }).click();
    assert.equal(await f.page.locator('#exhloj-search-query').isVisible(), true);
    assert.deepEqual(await f.page.evaluate(() => window.__gm), []); await f.done();
    const g = await fixture('contest_detail_problem', titleFixture, titleContext, {
      storage: { 'exhloj.coreui.settings.v1': { remoteContest: 'shortcut' } } }), p = g.page;
    const menu = await openTitleMenu(p);
    assert.equal(await menu.locator('[data-exh-action^="remote-"]').count(), 0);
    assert.equal(await p.locator('#exhloj-local-remote').count(), 0);
    await p.keyboard.press('Control+q'); await menu.locator('[data-exh-action="remote-config"]').waitFor();
    assert.equal(await p.locator('#exhloj-local-remote a').textContent(), 'QOJ 17416');
    await p.keyboard.press('Control+q'); assert.equal(await p.locator('#exhloj-local-remote').count(), 0);
    assert.equal(await menu.locator('[data-exh-action^="remote-"]').count(), 0); assert.deepEqual(await p.evaluate(() => window.__gm), []); await g.done();
  });
  const remoteBody = '<div class="section__body"><ul class="problem__tags"></ul></div>';
  const originContext = (subType, target) => ({ domain: { _id: 'test' }, pdoc: { docId: 10, title: 'Remote', pid: 'P10', content: 'Statement', config: { type: 'remote_judge', subType, target } } });
  const metaURL = 'https://www.luogu.com.cn/problem/P1001';
  const sampleMeta = { data: { problem: { pid: 'P1001', name: 'A+B', difficulty: 1, content: { name: 'A+B', description: '$a+b$', formatI: 'two integers', formatO: 'sum', locale: 'zh-CN' }, samples: [['1 2', '3']] } } };
  const solutionsURL = number => `https://www.luogu.com.cn/problem/solution/P1001?page=${number}`;
  await check('captcha: real SVG auto-fill, fold/show, preserved password and no automatic login', async () => {
    const sample = JSON.parse(fs.readFileSync('tests/fixtures/captcha-real.json', 'utf8'));
    const login = '<form><input name="uname" value="test-user"><input name="password" type="password" value="unchanged-secret"><div class="row"><input name="captcha"></div><label><input name="rememberme" type="checkbox">Remember</label><button>Login</button></form>';
    const f = await fixture('user_login', login, { captcha: sample.data });
    await f.page.waitForFunction(text => document.querySelector('[name=captcha]').value === text, sample.text);
    assert.equal(await f.page.locator('[name="captcha"]').isVisible(), false);
    assert.equal(await f.page.locator('[name="password"]').inputValue(), 'unchanged-secret');
    assert.equal(await f.page.locator('[name="password"]').isVisible(), true);
    assert.equal(await f.page.locator('[name="rememberme"]').isChecked(), false);
    await f.page.locator('[data-exh-action="captcha-toggle"]').click();
    assert.equal(await f.page.locator('[name="captcha"]').isVisible(), true);
    await f.page.locator('[name="captcha"]').fill('manual');
    await f.page.evaluate(() => document.body.append(document.createElement('p')));
    await f.page.waitForTimeout(300);
    assert.equal(await f.page.locator('[name="captcha"]').inputValue(), 'manual');
    assert.ok(!(await f.page.evaluate(() => JSON.stringify(window.__store))).includes('unchanged-secret'));
    assert.equal(f.requests.length, 1); assert.deepEqual(await f.page.evaluate(() => window.__gm), []); await f.done();
  });
  await check('captcha: new unrecognized SVG clears stale auto-fill and keeps manual input visible', async () => {
    const sample = JSON.parse(fs.readFileSync('tests/fixtures/captcha-real.json', 'utf8'));
    const f = await fixture('user_login', '<form><div class="row"><input name="captcha"><img id="challenge"></div></form>', { captcha: sample.data });
    await f.page.waitForFunction(text => document.querySelector('[name=captcha]').value === text, sample.text);
    const unknown = sample.data.replace(/d="([^"]{450,})"/, (_, d) => 'd="' + d + ' '.repeat(10000) + '"');
    await f.page.locator('#challenge').evaluate((image, svg) => { image.src = 'data:image/svg+xml,' + encodeURIComponent(svg); }, unknown);
    await f.page.waitForFunction(() => document.querySelector('[name=captcha]').value === '');
    assert.equal(await f.page.locator('[name="captcha"]').isVisible(), true);
    assert.match(await f.page.locator('.exhloj-captcha-tools').innerText(), /未识别/);
    const records = await f.page.evaluate(() => JSON.parse(window.__store['exhloj.local.captcha.history']));
    assert.equal(records.length, 2); await f.done();
  });
  await check('captcha: independent module disable leaves challenge unchanged', async () => {
    const sample = JSON.parse(fs.readFileSync('tests/fixtures/captcha-real.json', 'utf8'));
    const f = await fixture('user_login', '<form><div class="row"><input name="captcha"></div></form>', { captcha: sample.data }, { storage: { 'exhloj.coreui.settings.v1': JSON.stringify({ ui: false, captcha: false }) } });
    assert.equal(await f.page.locator('[name="captcha"]').inputValue(), '');
    assert.equal(await f.page.locator('.exhloj-captcha-tools').count(), 0); await f.done();
  });
  await check('remote: infers Luogu/CF/QOJ/AtCoder config without guessing local P IDs', async () => {
    for (const [subType, target, expected] of [['luogu', 'P1001', 'https://www.luogu.com.cn/problem/P1001'], ['codeforces', 'P1234A', 'https://codeforces.com/contest/1234/problem/A'], ['qoj', 'P123', 'https://qoj.ac/problem/123'], ['atcoder', 'atcoder/ABC123A', 'https://atcoder.jp/contests/abc123/tasks/abc123_a']]) {
      const f = await fixture('problem_detail', remoteBody, originContext(subType, target), { storage: noAuto });
      assert.equal(await f.page.locator(`#exhloj-local-remote a[href="${expected}"]`).count(), 1);
      assert.deepEqual(await f.page.evaluate(() => window.__gm), []); await f.done();
    }
    const f = await fixture('problem_detail', remoteBody, { pdoc: { docId: 1001, pid: 'P1001', content: 'Local', config: {} } });
    assert.equal(await f.page.locator('#exhloj-local-remote a').count(), 0);
    assert.equal(await f.page.locator('#exhloj-local-remote button').innerText(), '查找原题'); await f.done();
  });
  await check('remote: QOJ title markers supply default links for the reported local problems without requests or writes', async () => {
    const cases = [
      ['[QOJ18209] 以你的名字呼唤你 3', 18209], ['[QOJ15502] 字符串问题', 15502],
      ['[QOJ18004] 以你的名字呼唤你', 18004], ['[QOJ18005] 以你的名字呼唤你 2', 18005],
      ['[QOJ22878] 以你的名字呼唤你 4', 22878], ['[QOJ21428] 远方之歌', 21428],
      ['QOJ18209', 18209], ['【qoj # 18209】 标题', 18209], ['[ＱＯＪ１８２０９] 标题', 18209],
      ['来自QOJ18209的题目', 18209], ['[QOJ018209] QOJ18209', 18209],
    ];
    for (const [title, id] of cases) {
      const context = { domain: { _id: 'pnoi' }, pdoc: { domainId: 'pnoi', docId: 1717, pid: 'S1717', title, content: 'Local', config: {} } };
      const f = await fixture('problem_detail', remoteBody, context, { path: '/d/pnoi/p/S1717' });
      assert.equal(await f.page.locator(`#exhloj-local-remote a[href="https://qoj.ac/problem/${id}"]`).count(), 1);
      assert.equal(f.requests.length, 1); assert.deepEqual(await f.page.evaluate(() => window.__gm), []); assert.deepEqual(await f.page.evaluate(() => window.__store), {});
      await titleAction(f.page, 'remote-config');
      assert.equal(await f.page.locator('#exhloj-origin-type').inputValue(), 'qoj'); assert.equal(await f.page.locator('#exhloj-origin-target').inputValue(), String(id)); await f.done();
    }
  });
  await check('remote: QOJ title markers reject embedded words, invalid IDs, other platforms and conflicting references', async () => {
    for (const title of ['[HDU8265] 三串共鸣', '[HDU8259] 又一个后缀数组问题', 'S1717 以你的名字呼唤你 3', 'NotQOJ18209', 'QOJ18209abc', 'QOJ_18209', 'QOJ0', 'QOJ99999999999999999999999', '[QOJ18209 / QOJ15502] 对比', '', null, {}]) {
      const f = await fixture('problem_detail', remoteBody + '<div class="typo">参考 QOJ18004</div>', { pdoc: { docId: 1717, pid: 'S1717', title, content: '题面中提到 QOJ18005', config: {} } });
      assert.equal(await f.page.locator('#exhloj-local-remote a').count(), 0); assert.deepEqual(await f.page.evaluate(() => window.__gm), []); await f.done();
    }
  });
  await check('remote: QOJ title defaults respect manual choices, disabled recognition and explicit origins', async () => {
    const title = '[QOJ18209] 以你的名字呼唤你 3', qoj = id => `https://qoj.ac/problem/${id}`;
    const cases = [
      { cache: { 'exhloj.remoteOrigins': { 'test/10': { type: 'qoj', target: '15502' } } }, expected: qoj(15502) },
      { cache: { 'exhloj.remoteOrigins': { 'test/10': { type: 'none' } } }, expected: null },
      { cache: { 'exhloj.problemOriginCache': { 'test/10': { type: 'qoj', target: '18004' } } }, expected: qoj(18004) },
      { config: { subType: 'qoj', target: '18005' }, expected: qoj(18005) },
      { pid: 'CF1A', expected: 'https://codeforces.com/contest/1/problem/A' },
      { extra: '<div class="remote__tags"><a href="https://qoj.ac/problem/22878">Explicit source</a></div>', expected: qoj(22878) },
    ];
    for (const item of cases) {
      const f = await fixture('problem_detail', remoteBody + (item.extra || ''), { domain: { _id: 'test' }, pdoc: { docId: 10, pid: item.pid || 'S1717', title, content: 'Local', config: item.config || {} } },
        { storage: { ...noAuto, 'exhloj.coreui.cache.v1': JSON.stringify(item.cache || {}) } });
      if (item.expected) assert.equal(await f.page.locator(`#exhloj-local-remote a[href="${item.expected}"]`).count(), 1);
      else { assert.equal(await f.page.locator('#exhloj-local-remote button').count(), 0); assert.match(await (await openTitleMenu(f.page)).textContent(), /已停用/); }
      assert.equal(await f.page.locator(`#exhloj-local-remote a[href="${qoj(18209)}"]`).count(), 0); assert.deepEqual(await f.page.evaluate(() => window.__gm), []); await f.done();
    }
    const f = await fixture('problem_detail', remoteBody, { pdoc: { docId: 10, pid: 'S1717', title, config: {} } },
      { storage: { ...noAuto, 'exhloj.coreui.cache.v1': JSON.stringify(cases[0].cache) } });
    await titleAction(f.page, 'remote-config'); await f.page.locator('[data-exh-action="remote-reset-origin"]').click();
    assert.equal(await f.page.locator(`#exhloj-local-remote a[href="${qoj(18209)}"]`).count(), 1); await f.done();
  });
  await check('remote: QOJ title defaults update with late titles and SPA navigation without duplicate or stale links', async () => {
    const f = await fixture('problem_detail', remoteBody, { pdoc: { docId: 1717, pid: 'S1717', title: '等待标题', config: {} } });
    for (const id of [18209, 15502]) {
      await f.page.evaluate(id => { window.UiContext.pdoc.title = `[QOJ${id}] 新标题`; document.body.append(document.createElement('p')); }, id);
      await f.page.waitForSelector(`#exhloj-local-remote a[href="https://qoj.ac/problem/${id}"]`);
      assert.equal(await f.page.locator('#exhloj-local-remote a').count(), 1);
    }
    await f.page.evaluate(() => {
      history.pushState({}, '', '/d/test/p/S1721'); window.UiContext.pdoc = { docId: 1721, pid: 'S1721', title: '[QOJ18005] 以你的名字呼唤你 2', config: {} };
      document.body.append(document.createElement('p'));
    });
    await f.page.waitForSelector('#exhloj-local-remote a[href="https://qoj.ac/problem/18005"]');
    assert.equal(await f.page.locator('#exhloj-local-remote a').count(), 1); assert.deepEqual(await f.page.evaluate(() => window.__gm), []); await f.done();
  });
  await check('remote: QOJ title defaults follow contest hide, shortcut and show settings on tid URLs', async () => {
    const context = { domain: { _id: 'pnoi' }, pdoc: { docId: 1717, pid: 'S1717', title: '[QOJ18209] 以你的名字呼唤你 3', config: {} } };
    for (const mode of ['hide', 'shortcut', 'show']) {
      const f = await fixture('contest_detail_problem', remoteBody, context, { path: '/d/pnoi/p/S1717?tid=6ae9a637ffdcf3e7f6dd5b1e', storage: { 'exhloj.coreui.settings.v1': JSON.stringify({ remoteContest: mode }) } });
      assert.equal(await f.page.locator('#exhloj-local-remote a').count(), mode === 'show' ? 1 : 0);
      if (mode === 'shortcut') { await f.page.keyboard.press('Control+q'); await f.page.waitForSelector('#exhloj-local-remote a[href="https://qoj.ac/problem/18209"]'); }
      assert.deepEqual(await f.page.evaluate(() => window.__gm), []); assert.equal(f.requests.length, 1); await f.done();
    }
  });
  const searchURLs = { yuantiji: 'https://yuantiji.ac/api/search', cpret: 'https://cpret.online/api/search' };
  const searchLive = {
    [searchURLs.yuantiji]: { json: JSON.parse(fs.readFileSync('tests/fixtures/semantic-yuantiji.json', 'utf8')) },
    [searchURLs.cpret]: { json: JSON.parse(fs.readFileSync('tests/fixtures/semantic-cpret.json', 'utf8')) },
  };
  async function searchFixture(options = {}) {
    return fixture('problem_detail', remoteBody, { pdoc: { docId: 10, pid: 'S10', title: '求和', content: '给定两个整数 $a,b$，输出 $a+b$。', config: {}, ...options.pdoc } },
      { storage: noAuto, ...options, remote: options.remote || searchLive });
  }
  async function openSearch(f) { await titleAction(f.page, 'remote-search'); }
  async function finishSearch(f) {
    await f.page.locator('[data-exh-action="remote-search-run"]').click();
    await f.page.waitForFunction(() => document.querySelector('[data-exh-action="remote-search-cancel"]').disabled);
  }
  const pdfTid = '6af000000000000000000000';
  const pdfPath = '/d/test/p/5067?tid=' + pdfTid;
  const pdfDownload = '/d/test/p/5067/file/memory.pdf?tid=' + pdfTid;
  const pdfMarkup = '[本题样例文件](./5067/file/memory.zip?tid=' + pdfTid + ')\n\n@[pdf](./5067/file/memory.pdf?tid=' + pdfTid + ')';
  async function pdfSearchFixture(content, response, opts = {}) {
    const { title = '记忆（memory）', ...rest } = opts;
    const f = await fixture('contest_detail_problem', remoteBody, {
      pdoc:{ docId:5067, pid:'S5067', title, content, config:{} },
      tdoc:{ docId:pdfTid, rule:'oi', pids:[1,2,3,5067,5] },
    }, { path:pdfPath, strictApi:true, api:{ ['GET '+pdfDownload]:response },
      storage:{ 'exhloj.coreui.settings.v1':{ remoteAuto:false, remoteContest:'show' } }, remote:searchLive, ...rest });
    return { ...f, input:f.page.locator('#exhloj-search-query'), status:f.page.locator('#exhloj-search-pdf-status'),
      async wait(message) {
        await f.page.waitForFunction(msg=>document.querySelector('#exhloj-search-pdf-status')?.textContent.includes(msg),message,{timeout:12000});
      } };
  }
  await check('search PDF: embedded contest attachment fills Chinese text, caches, refreshes and only searches on click', async () => {
    const f = await pdfSearchFixture(pdfMarkup, { bytes:fixturePdf(memoryPages), contentType:'application/pdf' });
    const pdfReads = () => f.requests.filter(r=>new URL(r.url).pathname.endsWith('/file/memory.pdf'));
    assert.equal(pdfReads().length,0,'visiting a problem should not duplicate its PDF request');
    await openSearch(f); await f.wait('已填入题意');
    const query = await f.input.inputValue();
    assert.ok(query.replace(/\s/g,'').includes(memoryIntro.replace(/\s/g,'')),query);
    assert.doesNotMatch(query,/memory\.zip|memory\.pdf|tid=/); assert.match(await f.status.textContent(),/题面来源：memory.pdf/);
    assert.equal(pdfReads().length,1); assert.equal(new URL(pdfReads()[0].url).searchParams.get('tid'),pdfTid);
    assert.deepEqual(await f.page.evaluate(()=>window.__gm),[]);
    await finishSearch(f);
    const sent = await f.page.evaluate(()=>window.__gm); assert.equal(sent.length,2);
    assert.equal(sent[0].payload.query,query.trim()); assert.equal(new URL(sent[1].url).searchParams.get('q'),query.trim());
    assert.ok(sent.every(r=>r.anonymous));
    await f.page.locator('[data-exh-action="close"]').click(); await openSearch(f); await f.wait('本页缓存');
    assert.equal(pdfReads().length,1);
    await f.page.locator('[data-exh-action="remote-search-fill"]').click(); await f.wait('已填入题意');
    assert.equal(pdfReads().length,2);
    assert.ok(f.requests.every(r=>!new URL(r.url).pathname.endsWith('.zip')));
    await f.done();
  });
  await check('search PDF: whole booklet isolates the selected problem; ambiguous matches allow edited page preview under CSP', async () => {
    const path = '/d/test/contest/' + pdfTid + '/file/public/booklet.pdf';
    const content = '@[pdf](' + path + ')';
    const api = { ['GET '+path]:{ bytes:fixturePdf(combinedPages), contentType:'application/pdf' } };
    const f = await pdfSearchFixture(content, null, { api });
    await openSearch(f); await f.wait('已填入题意');
    const query = await f.input.inputValue();
    assert.match(query.replace(/\s/g,''),/记忆/); assert.match(query,/每次询问的结果/); assert.doesNotMatch(query,/路径|方块|目录/);
    await f.done();
    const g = await pdfSearchFixture(content, null, { api, title:'另一道题', pageHeaders:{ 'Content-Security-Policy':"worker-src 'none'" } });
    await openSearch(g); await g.wait('不能确定当前题的范围');
    assert.equal(await g.input.inputValue(),''); assert.deepEqual(await g.page.evaluate(()=>window.__gm),[]);
    const pane = g.page.locator('#exhloj-search-pdf-pages');
    await pane.locator('[name=pdf-to]').fill('3'); await pane.locator('[name=pdf-from]').fill('3');
    const preview = pane.locator('#exhloj-search-pdf-preview');
    assert.match((await preview.inputValue()).replace(/\s/g,''),/记忆/);
    assert.doesNotMatch(await preview.inputValue(),/路径|方块/);
    await preview.fill(memoryIntro); await pane.getByRole('button',{name:'用预览文字填入搜索框'}).click();
    assert.equal(await g.input.inputValue(),memoryIntro); assert.deepEqual(await g.page.evaluate(()=>window.__gm),[]);
    await g.done();
  });
  await check('search PDF: denied or image-only attachments never become queries, and local file fallback is private', async () => {
    const f = await pdfSearchFixture(pdfMarkup, { status:403, body:{ error:'permission denied' } });
    await openSearch(f); await f.wait('没有附件访问权限'); assert.equal(await f.input.inputValue(),'');
    await finishSearch(f); assert.deepEqual(await f.page.evaluate(()=>window.__gm),[]);
    await f.input.fill(pdfMarkup); await finishSearch(f); assert.deepEqual(await f.page.evaluate(()=>window.__gm),[]);
    await f.input.fill('');
    await f.page.locator('#exhloj-search-pdf').getByText('读取本地 PDF').click();
    await f.page.locator('#exhloj-search-pdf input[type=file]').setInputFiles({ name:'scan.pdf',mimeType:'application/pdf',buffer:fixturePdf([[]]) });
    await f.wait('可能是扫描版'); assert.equal(await f.input.inputValue(),'');
    await f.page.locator('#exhloj-search-pdf input[type=file]').setInputFiles({ name:'memory.pdf',mimeType:'application/pdf',buffer:fixturePdf(memoryPages) });
    await f.wait('已填入题意'); assert.deepEqual(await f.page.evaluate(()=>window.__gm),[]);
    assert.equal(f.requests.filter(r=>!r.url.startsWith('blob:')).length,2);
    await f.done();
  });
  await check('search PDF: manual drafts survive a delayed read and account changes drop the PDF panel', async () => {
    const f = await pdfSearchFixture(pdfMarkup,{ bytes:fixturePdf(memoryPages),delay:500 });
    await openSearch(f); await f.input.fill('我已经自己写好了一份题意。');
    await f.wait('已保留输入框内容');
    assert.equal(await f.input.inputValue(),'我已经自己写好了一份题意。');
    await f.page.evaluate(()=>{ window.UserContext._id=77; window.dispatchEvent(new Event('pjax:end')); });
    await f.page.locator('#exhloj-local-dialog').waitFor({state:'hidden'});
    await openSearch(f); await f.wait('已填入题意');
    assert.equal(f.requests.filter(r=>new URL(r.url).pathname.endsWith('/file/memory.pdf')).length,2);
    await f.done();
  });

  await check('search: both live response schemas, explicit exact-query requests and manual-only source confirmation', async () => {
    const f = await searchFixture(); const before = await f.page.evaluate(() => JSON.stringify(window.__store));
    assert.deepEqual(await f.page.evaluate(() => window.__gm), []); await openSearch(f);
    assert.equal(await f.page.locator('#exhloj-search-query').inputValue(), '给定两个整数 $a,b$，输出 $a+b$。');
    assert.deepEqual(await f.page.evaluate(() => window.__gm), []);
    await f.page.locator('#exhloj-search-query').fill('Given two integers a and b, output their sum.'); await finishSearch(f);
    const requests = await f.page.evaluate(() => window.__gm); assert.equal(requests.length, 2); assert.ok(requests.every(r => r.anonymous === true));
    assert.equal(requests[0].method, 'POST'); assert.deepEqual(requests[0].payload, { query: 'Given two integers a and b, output their sum.', k: 20, rewrite: false, rerank: false, skip_short: false });
    assert.equal(requests[1].method, 'GET'); assert.equal(new URL(requests[1].url).searchParams.get('q'), requests[0].payload.query);
    assert.equal(await f.page.locator('[data-search-candidate]').count(), 6); assert.equal(await f.page.evaluate(() => JSON.stringify(window.__store)), before);
    for (const [width, height, size] of [[1280, 900, 'desktop'], [400, 800, 'mobile']]) {
      await f.page.setViewportSize({ width, height });
      assert.equal(await f.page.locator('.exhloj-dialog-body').evaluate(n => n.scrollWidth <= n.clientWidth + 1), true);
      await f.page.locator('#exhloj-local-dialog').screenshot({ path: `tests/output/search-${size}.png` });
    }
    await f.page.locator('[data-search-id="cpret-2"]').click(); assert.equal(await f.page.locator('#exhloj-origin-target').inputValue(), 'P1001');
    assert.equal(await f.page.evaluate(() => JSON.stringify(window.__store)), before);
    await f.page.locator('[data-exh-action="remote-save-origin"]').click();
    const origin = await f.page.evaluate(() => JSON.parse(window.__store['exhloj.coreui.cache.v1'])['exhloj.remoteOrigins']['test/10']);
    assert.equal(origin.type, 'luogu'); assert.equal(origin.target, 'P1001'); assert.equal(origin.luoguId, 'P1001');
    assert.equal(await f.page.locator('#exhloj-local-remote a[href="https://www.luogu.com.cn/problem/P1001"]').count(), 1); await f.done();
  });
  await check('search: candidate URLs map CF, Gym, QOJ, AtCoder and other sites without assuming a Luogu counterpart', async () => {
    for (const [url, type, target, lid] of [
      ['https://codeforces.com/problemset/problem/1234/A?locale=en', 'codeforces', 'CF1234A', 'CF1234A'],
      ['https://codeforces.com/gym/105924/problem/B', 'codeforces', 'CF105924B', 'CF105924B'],
      ['https://qoj.ac/problem/9793/statement/zh_cn', 'qoj', '9793', ''],
      ['https://atcoder.jp/contests/abc123/tasks/abc123_a?lang=en', 'atcoder', 'abc123_a', 'AT_abc123_a'],
      ['https://acm.hdu.edu.cn/showproblem.php?pid=8265', 'other', '', ''],
    ]) {
      const f = await searchFixture({ remote: { [searchURLs.yuantiji]: { json: { results: [{ title: '候选', url, cos: 0.9 }] } } } }); await openSearch(f);
      await f.page.locator('[data-search-engine="cpret"]').uncheck(); await finishSearch(f); await f.page.locator('[data-search-id="yuantiji-0"]').click();
      assert.equal(await f.page.locator('#exhloj-origin-type').inputValue(), type); assert.equal(await f.page.locator('#exhloj-origin-target').inputValue(), target); assert.equal(await f.page.locator('#exhloj-origin-luoguId').inputValue(), lid);
      if (type === 'other') assert.match(await f.page.locator('#exhloj-origin-extra').inputValue(), /pid=8265/);
      assert.equal(await f.page.locator('#exhloj-origin-difficulty').inputValue(), ''); await f.done();
    }
  });
  await check('search: previews preserve disabled or manual origins and all unrelated data until explicit save', async () => {
    for (const prior of [{ type: 'none' }, { type: 'qoj', target: '18004' }]) {
      const storage = { ...noAuto, 'exhloj.coreui.cache.v1': JSON.stringify({ 'exhloj.remoteOrigins': { 'test/10': prior, 'test/11': { type: 'qoj', target: '18005' } }, 'exhloj.user': { keep: 'untouched' } }) };
      const f = await searchFixture({ storage }); await openSearch(f); await finishSearch(f); await f.page.locator('[data-search-id="cpret-2"]').click();
      assert.deepEqual(await f.page.evaluate(() => window.__store), storage);
      await f.page.locator('[data-exh-action="remote-save-origin"]').click();
      const cache = await f.page.evaluate(() => JSON.parse(window.__store['exhloj.coreui.cache.v1'])); assert.equal(cache['exhloj.remoteOrigins']['test/10'].target, 'P1001');
      assert.equal(cache['exhloj.remoteOrigins']['test/11'].target, '18005'); assert.deepEqual(cache['exhloj.user'], { keep: 'untouched' }); await f.done();
    }
  });
  await check('search: independent engine failures, inert HTML and explicit alternative source selection', async () => {
    const payload = { total: 2, html: '<img src="https://invalid.example/track" onerror="window.injected=1"><script>window.injected=1</script><ol class="result-list">'
      + '<li class="result-card"><a class="result-title" href="javascript:alert(1)">bad</a></li>'
      + '<li class="result-card"><a class="result-title" href="https://qoj.ac/problem/9793">&lt;img onerror=1&gt;</a><div class="result-meta"><span class="oj-tag">QOJ</span>'
      + '<details class="dups"><li><a class="t" href="https://www.luogu.com.cn/problem/P10873">另一个题源</a><span class="num">0.9</span></li></details></div><div class="score-col"><span class="score-num">0.91</span></div></li></ol>' };
    const f = await searchFixture({ remote: { [searchURLs.yuantiji]: { status: 429, json: {} }, [searchURLs.cpret]: { json: payload } } });
    await openSearch(f); await finishSearch(f); assert.match(await f.page.locator('[data-search-engine-results="yuantiji"]').textContent(), /稍后再试/);
    assert.equal(await f.page.locator('[data-search-candidate]').count(), 2); assert.equal(await f.page.evaluate(() => window.injected), undefined); assert.equal(await f.page.locator('#exhloj-search-results img, #exhloj-search-results script').count(), 0);
    assert.match(await f.page.locator('[data-search-candidate="cpret-0"] a').first().textContent(), /<img onerror=1>/);
    await f.page.locator('[data-search-candidate="cpret-0"] summary').click(); await f.page.locator('[data-search-id="cpret-0-0"]').click(); assert.equal(await f.page.locator('#exhloj-origin-target').inputValue(), 'P10873'); await f.done();
  });
  await check('search: cancel, retry and page-memory result reuse never persist unconfirmed candidates', async () => {
    const remote = Object.fromEntries(Object.entries(searchLive).map(([url, response]) => [url, { ...response, delay: 700 }]));
    const f = await searchFixture({ remote }); await openSearch(f); await f.page.locator('[data-exh-action="remote-search-run"]').click();
    await f.page.waitForFunction(() => window.__gm.length === 2); await f.page.locator('[data-exh-action="remote-search-cancel"]').click();
    await f.page.waitForFunction(() => document.querySelector('[data-exh-action="remote-search-cancel"]').disabled);
    assert.equal(await f.page.locator('[data-search-candidate]').count(), 0); assert.match(await f.page.locator('#exhloj-search-results').textContent(), /已停止搜索/);
    await f.page.evaluate(() => { for (const item of Object.values(window.__remote)) item.delay = 0; }); await finishSearch(f);
    assert.equal(await f.page.locator('[data-search-candidate]').count(), 6); assert.equal(await f.page.evaluate(() => window.__gm.length), 4);
    await finishSearch(f); assert.equal(await f.page.evaluate(() => window.__gm.length), 4); assert.match(await f.page.locator('#exhloj-search-results').textContent(), /复用/);
    assert.deepEqual(await f.page.evaluate(() => window.__store), noAuto); await f.done();
  });
  await check('search: navigation, account changes and replaced problem contexts reject stale selections and saves', async () => {
    for (const mode of ['route', 'account', 'problem', 'editor', 'modified-origin']) {
      const f = await searchFixture(); await openSearch(f); await finishSearch(f);
      if (mode === 'editor' || mode === 'modified-origin') await f.page.locator('[data-search-id="cpret-2"]').click();
      await f.page.evaluate(mode => {
        if (mode === 'account') window.UserContext._id = 99;
        else if (mode === 'problem') window.UiContext.pdoc.docId = 11;
        else if (mode === 'modified-origin') window.__store['exhloj.coreui.cache.v1'] = JSON.stringify({ 'exhloj.remoteOrigins': { 'test/10': { type: 'qoj', target: '100' } } });
        else { history.pushState({}, '', '/d/test/p/S11'); window.UiContext.pdoc = { docId: 11, pid: 'S11', title: '新题', content: '新题面', config: {} }; }
        document.querySelector(mode === 'editor' || mode === 'modified-origin' ? '[data-exh-action="remote-save-origin"]' : '[data-search-id="cpret-2"]').click();
      }, mode);
      await f.page.waitForFunction(() => document.querySelector('#exhloj-local-toast')?.dataset.error === 'true');
      const saved = await f.page.evaluate(() => JSON.parse(window.__store['exhloj.coreui.cache.v1'] || '{}')['exhloj.remoteOrigins'] || {});
      assert.equal(saved['test/11'], undefined); assert.equal(saved['test/10']?.target, mode === 'modified-origin' ? '100' : undefined); await f.done();
    }
  });
  await check('search: closing the panel or leaving the page cancels late results without affecting a new panel', async () => {
    for (const mode of ['close', 'tab', 'route']) {
      const f = await searchFixture({ remote: Object.fromEntries(Object.entries(searchLive).map(([url, value]) => [url, { ...value, delay: 500 }])) });
      await openSearch(f); await f.page.locator('[data-exh-action="remote-search-run"]').click(); await f.page.waitForFunction(() => window.__gm.length === 2);
      if (mode === 'close') await f.page.locator('[data-exh-action="close"]').click();
      else if (mode === 'tab') await panelTab(f.page, 'settings');
      else await f.page.evaluate(() => { history.pushState({}, '', '/d/test/p/S11'); window.UiContext.pdoc.docId = 11; document.body.append(document.createElement('p')); });
      await f.page.waitForTimeout(600); assert.equal(await f.page.locator('[data-search-candidate]').count(), 0); assert.deepEqual(await f.page.evaluate(() => window.__store), noAuto);
      if (mode === 'tab') assert.equal(await f.page.locator('#exhloj-local-settings').count(), 1); await f.done();
    }
  });
  await check('search: ordinary Hydro statements come from the rendered body even when UiContext has no content', async () => {
    const body = remoteBody + '<div class="problem-content"><div data-fragment-id="problem-description">' +
      '<div class="section__tab-container">语言切换</div><div class="section__body typo richmedia">' +
      '<blockquote class="warn"><p>无测试数据</p></blockquote><blockquote class="note">比赛已结束</blockquote>' +
      '<h2>题目描述</h2><p>给定整数 <span class="katex"><math><semantics><mi>x</mi><annotation encoding="application/x-tex">x</annotation></semantics></math><span aria-hidden="true">DUPLICATE</span></span>，求整除后的值。</p>' +
      '<p hidden>隐藏的其他版本</p><h2>输入格式</h2><pre>2\n5 7</pre><button>复制样例</button></div></div></div>';
    const f = await fixture('contest_detail_problem',body,{pdoc:{docId:10,pid:'S10',title:'整除与取整'}},{
      path:'/d/test/p/S10?tid=6af000000000000000000001',
      storage:{'exhloj.coreui.settings.v1':{remoteAuto:false,remoteContest:'show'}},remote:searchLive,
    });
    await openSearch(f);
    const input = f.page.locator('#exhloj-search-query'), query = await input.inputValue();
    assert.match(query,/题目描述\s+给定整数 \$x\$，求整除后的值。\s+输入格式\s+2\n5 7/);
    assert.doesNotMatch(query,/无测试数据|比赛已结束|复制样例|DUPLICATE|隐藏的其他版本|语言切换/);
    assert.equal(f.requests.length,1,'reading the visible statement should be offline');
    assert.deepEqual(await f.page.evaluate(()=>window.__gm),[]);
    assert.equal(await f.page.locator('#exhloj-search-pdf').isVisible(),false);
    await input.fill('临时摘要'); await f.page.locator('[data-exh-action="remote-search-fill"]').click();
    assert.equal(await input.inputValue(),query);
    await f.done();
  });
  await check('search: follows the selected language and file when Hydro returns separate statement entries', async () => {
    const url = '/d/test/p/S10?lang=en&file=alternate.md';
    const text = 'You have two integers. Output the larger of the two.';
    const f = await searchFixture({ path:url, pdoc:{content:''}, strictApi:true, api:{
      ['GET '+url]: {body:{pdoc:{docId:10,pid:'S10',title:'求和'},activeLang:'en',statements:[
        {lang:'zh',name:'alternate.md',content:'不应该读取的中文版本'},
        {lang:'en',name:'main.md',content:'Do not read the other file.'},
        {lang:'en',name:'alternate.md',content:text},
      ]}},
    }});
    await openSearch(f);
    await f.page.waitForFunction(text=>document.querySelector('#exhloj-search-query')?.value===text,text);
    assert.deepEqual(await f.page.evaluate(()=>window.__gm),[]);
    assert.equal(f.requests.length,2,'the absent body requests current OJ JSON once');
    await f.page.locator('[data-exh-action="close"]').click(); await openSearch(f);
    assert.equal(await f.page.locator('#exhloj-search-query').inputValue(),text);
    assert.equal(f.requests.length,2,'reopening should reuse the loaded page JSON');
    await f.done();
  });
  await check('search: input limits and selected engines do not silently truncate or send an empty query', async () => {
    const f = await searchFixture(); await openSearch(f); await f.page.locator('#exhloj-search-query').fill(''); await finishSearch(f);
    assert.equal(await f.page.evaluate(() => window.__gm.length), 0);
    await f.page.locator('#exhloj-search-query').fill('x'.repeat(16001)); await finishSearch(f); assert.equal(await f.page.evaluate(() => window.__gm.length), 0);
    await f.page.locator('#exhloj-search-query').fill('树'.repeat(1000)); await finishSearch(f);
    assert.equal(await f.page.evaluate(() => window.__gm.length), 1); assert.equal(await f.page.evaluate(() => window.__gm[0].payload.query.length), 1000);
    assert.match(await f.page.locator('[data-search-engine-results="cpret"]').textContent(), /没有向 CPRet 发送/);
    await f.page.locator('[data-search-engine="yuantiji"]').uncheck(); await f.page.locator('[data-search-engine="cpret"]').uncheck(); await f.page.locator('#exhloj-search-query').fill('short'); await finishSearch(f);
    assert.equal(await f.page.evaluate(() => window.__gm.length), 1); await f.done();
  });
  await check('search: malformed replies, invalid links, timeout and redirects remain retryable', async () => {
    for (const response of [{ json: {} }, { text: '<html>login</html>' }, { timeout: true }, { json: { results: [{ url: 'data:text/html,x' }] } }, { json: { results: [] }, finalUrl: 'https://elsewhere.example/' }]) {
      const f = await searchFixture({ remote: { [searchURLs.yuantiji]: response } }); await openSearch(f); await f.page.locator('[data-search-engine="cpret"]').uncheck(); await finishSearch(f);
      assert.equal(await f.page.locator('[data-search-candidate]').count(), 0); assert.equal(await f.page.locator('[data-exh-action="remote-search-run"]').isEnabled(), true);
      assert.deepEqual(await f.page.evaluate(() => window.__store), noAuto); await f.done();
    }
  });
  await check('search: edited queries disable old selections and late statement reload preserves new input', async () => {
    const f = await searchFixture(); await openSearch(f); await finishSearch(f);
    await f.page.locator('#exhloj-search-query').fill('new query'); assert.equal(await f.page.locator('[data-search-id="cpret-2"]').isDisabled(), true);
    assert.match(await f.page.locator('#exhloj-search-results').textContent(), /题意已修改/); await finishSearch(f); assert.equal(await f.page.locator('[data-search-id="cpret-2"]').isEnabled(), true); await f.done();
    const g = await searchFixture({ pdoc: { content: '' }, api: { 'GET /d/test/p/P1': { delay: 350, body: { pdoc: { docId: 10, pid: 'S10', title: '求和', content: 'server statement', config: {} } } } } });
    await openSearch(g); await g.page.locator('[data-exh-action="remote-search-fill"]').click(); await g.page.locator('#exhloj-search-query').fill('my new draft');
    await g.page.waitForFunction(() => document.querySelector('#exhloj-local-toast')?.textContent.includes('保留当前输入'));
    assert.equal(await g.page.locator('#exhloj-search-query').inputValue(), 'my new draft'); assert.equal(await g.page.evaluate(() => window.__gm.length), 0); await g.done();
  });
  await check('search: standalone search, explicit statement reload and contest visibility use the unified panel', async () => {
    const f = await fixture('homepage', '', {}, { remote: searchLive }); await openControlCenter(f.page); await panelTab(f.page, 'remote'); await f.page.locator('[data-exh-action="remote-search"]').click();
    await f.page.locator('#exhloj-search-query').fill('A+B'); await finishSearch(f); assert.equal(await f.page.locator('[data-search-candidate]').count(), 6); assert.equal(await f.page.locator('[data-exh-action="remote-search-select"]').count(), 0); await f.done();
    const g = await searchFixture(); await openSearch(g); await g.page.locator('#exhloj-search-query').fill('edited'); await g.page.locator('[data-exh-action="remote-search-fill"]').click();
    assert.equal(await g.page.locator('#exhloj-search-query').inputValue(), '给定两个整数 $a,b$，输出 $a+b$。'); await g.page.locator('[data-exh-action="remote-search-copy"]').click();
    assert.equal(await g.page.evaluate(() => window.__clipboard.at(-1)), '给定两个整数 $a,b$，输出 $a+b$。'); assert.equal(await g.page.evaluate(() => window.__gm.length), 0); await g.done();
    const h = await fixture('contest_detail_problem', remoteBody, { pdoc: { docId: 10, title: '题目', content: 'A+B', config: {} } }, { storage: { 'exhloj.coreui.settings.v1': JSON.stringify({ remoteContest: 'shortcut', remoteAuto: false }) } });
    assert.equal(await h.page.locator('#exhloj-local-remote [data-exh-action="remote-search"]').count(), 0); await h.page.keyboard.press('Control+q');
    await h.page.waitForSelector('#exhloj-local-remote [data-exh-action="remote-search"]'); assert.equal(await h.page.evaluate(() => window.__gm.length), 0); await h.done();
  });

  await check('remote: current live Luogu HTML schema, statement copy and persistent metadata cache', async () => {
    const f = await fixture('problem_detail', remoteBody, originContext('luogu', 'P1001'), { remote: { [metaURL]: { text: fs.readFileSync('tests/fixtures/luogu-problem.response', 'utf8') } } });
    await f.page.waitForSelector('[data-exh-difficulty="1"]');
    await titleAction(f.page, 'remote-statement');
    await f.page.waitForSelector('.exhloj-remote-article h1');
    assert.match(await f.page.locator('.exhloj-remote-article h1').innerText(), /P1001 A\+B/);
    await f.page.locator('[data-exh-action="remote-copy-statement"]').click();
    assert.match((await f.page.evaluate(() => window.__clipboard))[0], /^# P1001/);
    assert.equal((await f.page.evaluate(() => window.__gm)).length, 1);
    const storage = await f.page.evaluate(() => window.__store); await f.done();
    const g = await fixture('problem_detail', remoteBody, originContext('luogu', 'P1001'), { storage });
    await g.page.waitForSelector('[data-exh-difficulty="1"]');
    assert.equal((await g.page.evaluate(() => window.__gm)).length, 0); await g.done();
  });
  const luoguMeta = (pid, difficulty, name = pid) => ({ data: { problem: { pid, name, difficulty } } });
  const hatsURL = 'https://www.luogu.com.cn/problem/P10873', hatsMeta = luoguMeta('P10873', 7, '[COTS 2022] 帽子 Šeširi');
  await check('remote: current Luogu scale shows P10873 as purple and distinguishes the new cyan and black tiers', async () => {
    for (const [pid, id, label, color] of [['P1080', 5, '提高', 'rgb(20, 125, 133)'], ['P5664', 6, '提高+/省选−', 'rgb(35, 133, 200)'],
      ['P10873', 7, '省选/NOI−', 'rgb(157, 61, 207)'], ['P10789', 8, 'NOI/NOI+/CTS', 'rgb(14, 29, 105)']]) {
      const url = `https://www.luogu.com.cn/problem/${pid}`;
      const f = await fixture('problem_detail', remoteBody, originContext('luogu', pid), { storage: { 'exhloj.coreui.settings.v1': { remoteColor: 'background' } },
        remote: { [url]: { text: `<script id="lentille-context" type="application/json">${JSON.stringify(pid === 'P10873' ? hatsMeta : luoguMeta(pid, id))}</script>` } } });
      const badge = f.page.locator(`[data-exh-difficulty="${id}"]`); await badge.waitFor();
      assert.equal(await badge.textContent(), label); assert.equal(await badge.evaluate(node => node.style.backgroundColor), color);
      assert.equal(await f.page.locator(`#exhloj-local-remote a[href="${url}"]`).count(), 1); await f.done();
    }
    const f = await fixture('problem_detail', remoteBody, originContext('luogu', 'P10873'), { remote: { [hatsURL]: { json: luoguMeta('P10873', null) } } });
    await openTitleMenu(f.page); await f.page.waitForFunction(() => document.querySelector('.exhloj-remote-status')?.textContent.includes('已读取'));
    assert.equal(await f.page.locator('[data-exh-difficulty]').count(), 0); await f.done();
  });
  await check('remote: a previous-scale cache is replaced by live metadata without modifying local user data', async () => {
    const cacheKey = 'exhloj.local.remote.cache', localKey = 'exhloj.coreui.cache.v1', userData = JSON.stringify({ 'exhloj.user': { practice: { 7: 5 } } });
    const old = { P10873: { time: Date.now(), value: { id: 'P10873', title: 'Older metadata', difficulty: 6, statement: '# Older metadata' } } };
    const f = await fixture('problem_detail', remoteBody, originContext('luogu', 'P10873'), { storage: { [cacheKey]: old, [localKey]: userData }, remote: { [hatsURL]: { json: hatsMeta } } });
    await f.page.waitForSelector('[data-exh-difficulty="7"]'); assert.equal((await f.page.evaluate(() => window.__gm)).length, 1);
    const storage = await f.page.evaluate(() => window.__store); assert.equal(storage[localKey], userData); assert.equal(JSON.parse(storage[cacheKey]).P10873.value.difficulty, 7); await f.done();
    const g = await fixture('problem_detail', remoteBody, originContext('luogu', 'P10873'), { storage });
    await g.page.waitForSelector('[data-exh-difficulty="7"]'); assert.equal((await g.page.evaluate(() => window.__gm)).length, 0); await g.done();
  });
  await check('remote: legacy manual difficulty keeps its color and named overrides can be reset to the origin', async () => {
    const context = originContext('luogu', 'P10873'), cacheKey = 'exhloj.coreui.cache.v1';
    for (const [key, old, current] of [['exhloj.problemOriginCache', 5, 6], ['exhloj.remoteOrigins', 6, 7], ['exhloj.remoteOrigins', 7, 8]]) {
      const stored = JSON.stringify({ [key]: { 'test/10': { type: 'luogu', target: 'P10873', difficulty: old } } });
      const f = await fixture('problem_detail', remoteBody, context, { storage: { ...noAuto, [cacheKey]: stored } });
      await f.page.waitForSelector(`[data-exh-difficulty="${current}"]`); await titleAction(f.page, 'remote-config');
      const select = f.page.locator('#exhloj-origin-difficulty'); assert.equal(await select.inputValue(), String(current));
      assert.equal(await f.page.evaluate(key => window.__store[key], cacheKey), stored);
      if (old !== 6) { await f.done(); continue; }
      await select.selectOption({ label: '提高' }); await f.page.locator('[data-exh-action="remote-save-origin"]').click();
      await f.page.waitForSelector('[data-exh-difficulty="5"]');
      const storage = await f.page.evaluate(() => window.__store); await f.done();
      const g = await fixture('problem_detail', remoteBody, context, { storage, remote: { [hatsURL]: { json: hatsMeta } } });
      await g.page.waitForSelector('[data-exh-difficulty="5"]'); await titleAction(g.page, 'remote-config');
      await g.page.locator('#exhloj-origin-difficulty').selectOption({ label: '跟随原站' }); await g.page.locator('[data-exh-action="remote-save-origin"]').click();
      assert.equal(await g.page.locator('[data-exh-difficulty]').count(), 0);
      await titleAction(g.page, 'remote-meta'); await g.page.waitForSelector('[data-exh-difficulty="7"]'); await g.done();
    }
  });
  await check('remote: official CF API rating remains usable when Luogu returns 401', async () => {
    const api = JSON.parse(fs.readFileSync('tests/fixtures/cf-problems.response', 'utf8'));
    const expected = api.result.problems.find(p => p.contestId === 1 && p.index === 'A').rating;
    const f = await fixture('problem_detail', remoteBody, originContext('codeforces', 'P1A'), { remote: {
      'https://www.luogu.com.cn/problem/CF1A': { status: 401, text: 'Login required' },
      'https://codeforces.com/api/problemset.problems': { json: api },
    } });
    await f.page.waitForSelector('[data-exh-cf-rating]');
    assert.equal(await f.page.locator('[data-exh-cf-rating]').innerText(), `CF *${expected}`);
    await openTitleMenu(f.page); assert.match(await f.page.locator('.exhloj-remote-status').innerText(), /登录/);
    const requests = await f.page.evaluate(() => window.__gm);
    assert.equal(requests.length, 2);
    assert.ok(requests.every(r => !JSON.stringify(r).includes('__token') && !JSON.stringify(r).includes('__uid')));
    assert.equal(requests.find(r => r.url.includes('codeforces.com/api')).anonymous, true); await f.done();
  });
  await check('remote: solutions paginate, sanitize HTML, preserve exact Markdown and export valid UTF-8 ZIP', async () => {
    const raw = '## First\n\n<script>window.pwned=1</script><img src="data:image/png;base64,iVBORw0KGgo=" onerror="window.pwned=2"><iframe srcdoc="bad"></iframe><a href="javascript:alert(1)">bad</a>\n\n[relative](/problem/P2)\n\n```cpp\n#include <bits/stdc++.h>\n```';
    const f = await fixture('problem_detail', remoteBody, originContext('luogu', 'P1001'), { storage: noAuto, remote: {
      [metaURL]: { json: sampleMeta },
      [solutionsURL(1)]: { json: { data: { solutions: { result: [{ lid: 'abc', author: { name: '<img>' }, content: raw }], count: 2 } } } },
      [solutionsURL(2)]: { json: { data: { solutions: { result: [{ lid: 'def', author: { name: 'User2' }, content: '# 第二篇\n\n$x^2$' }], count: 2 } } } },
    } });
    await titleAction(f.page, 'remote-solutions');
    await f.page.waitForSelector('.exhloj-remote-solutions');
    assert.equal(await f.page.locator('.exhloj-remote-solutions script,.exhloj-remote-solutions iframe,.exhloj-remote-solutions [onerror]').count(), 0);
    assert.equal(await f.page.evaluate(() => window.pwned), undefined);
    assert.equal(await f.page.locator('.exhloj-remote-solutions a').filter({ hasText: 'relative' }).getAttribute('href'), 'https://www.luogu.com.cn/problem/P2');
    await f.page.locator('[data-exh-action="remote-copy-solution"]').click();
    assert.deepEqual(await f.page.evaluate(() => window.__clipboard), [raw]);
    await f.page.locator('[data-exh-action="remote-more"]').click();
    await f.page.waitForFunction(() => document.querySelectorAll('.exhloj-remote-solutions .exhloj-remote-article').length === 2);
    assert.equal(await f.page.locator('[data-exh-action="remote-more"]').count(), 0);
    const waiting = f.page.waitForEvent('download'); await titleAction(f.page, 'remote-export');
    const download = await waiting; fs.copyFileSync(await download.path(), 'tests/output/remote-export.zip');
    fs.writeFileSync('tests/output/remote-export-expected.txt', raw); await f.done();
  });
  await check('remote: login errors leave controls retryable and do not create background request loops', async () => {
    const f = await fixture('problem_detail', remoteBody, originContext('luogu', 'P1001'), { storage: noAuto, remote: { [solutionsURL(1)]: { status: 401, text: 'Login' } } });
    await titleAction(f.page, 'remote-solutions');
    await f.page.waitForFunction(() => document.querySelector('#exhloj-local-toast')?.textContent.includes('登录'));
    await f.page.waitForTimeout(1000); assert.equal((await f.page.evaluate(() => window.__gm)).length, 1);
    await f.page.evaluate(url => { window.__remote[url] = { json: { data: { solutions: { result: [], count: 0 } } } }; }, solutionsURL(1));
    await titleAction(f.page, 'remote-solutions');
    await f.page.waitForSelector('.exhloj-remote-solutions'); assert.match(await f.page.locator('.exhloj-remote-solutions').innerText(), /0 篇/); await f.done();
  });
  await check('remote: local origin editing persists, imports legacy maps and preserves unrelated cache', async () => {
    const context = { domain: { _id: 'test' }, pdoc: { docId: 123, pid: 'P123', content: 'Local', config: {} } };
    const f = await fixture('problem_detail', remoteBody, context, { storage: { ...noAuto, 'exhloj.coreui.cache.v1': JSON.stringify({ 'exhloj.user': { keep: 1 } }) } });
    await titleAction(f.page, 'remote-config');
    await f.page.locator('#exhloj-origin-type').selectOption('codeforces');
    await f.page.locator('#exhloj-origin-target').fill('CF1234A');
    await f.page.locator('#exhloj-origin-difficulty').selectOption('7');
    await f.page.locator('[data-exh-action="remote-save-origin"]').click();
    await f.page.waitForSelector('[data-exh-difficulty="7"]');
    const cache = await f.page.evaluate(() => JSON.parse(window.__store['exhloj.coreui.cache.v1']));
    assert.deepEqual(cache['exhloj.user'], { keep: 1 }); assert.equal(cache['exhloj.remoteOrigins']['test/123'].target, 'CF1234A');
    const storage = await f.page.evaluate(() => window.__store); await f.done();
    const g = await fixture('problem_detail', remoteBody, context, { storage });
    assert.equal(await g.page.locator('a[href="https://codeforces.com/contest/1234/problem/A"]').count(), 1); await g.done();
    const h = await fixture('problem_detail', remoteBody, context, { storage: { ...noAuto, 'exhloj.coreui.cache.v1': JSON.stringify({ 'exhloj.problemOriginCache': { 'test/123': 'P1001' } }) } });
    assert.equal(await h.page.locator(`a[href="${metaURL}"]`).count(), 1); await h.done();
  });
  await check('remote: contest pages hide origin without fetching; explicit shortcut reveals it', async () => {
    const context = originContext('luogu', 'P1001');
    const f = await fixture('contest_detail_problem', remoteBody, context);
    assert.equal(await f.page.locator('#exhloj-local-remote a').count(), 0);
    assert.deepEqual(await f.page.evaluate(() => window.__gm), []); await f.done();
    const g = await fixture('contest_detail_problem', remoteBody, context, { storage: { 'exhloj.coreui.settings.v1': JSON.stringify({ remoteContest: 'shortcut', remoteAuto: false }) } });
    await g.page.keyboard.press('Control+q'); await g.page.waitForSelector(`#exhloj-local-remote a[href="${metaURL}"]`);
    await g.page.keyboard.press('Control+q'); assert.equal(await g.page.locator('#exhloj-local-remote a').count(), 0);
    assert.deepEqual(await g.page.evaluate(() => window.__gm), []); await g.done();
  });
  await check('remote: public CF/QOJ code is fetched only on click and inserted as text', async () => {
    for (const platform of ['codeforces', 'qoj']) {
      const url = platform === 'qoj' ? 'https://qoj.ac/submission/555' : 'https://codeforces.com/contest/1/submission/555';
      const snippet = '#include <iostream>\n// <script>window.sourcePwn=1</script>\nint main() {}';
      const encoded = snippet.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
      const context = { ...originContext(platform, platform === 'qoj' ? 'P123' : 'P1A'), rdoc: { lang: platform + '.cpp', code: '', judgeTexts: ['ID = 555'] } };
      const f = await fixture('record_detail', remoteBody, context, { remote: { [url]: { text: platform === 'qoj' ? `<div class="card-body"><pre><code>${encoded}</code></pre></div>` : `<pre id="program-source">${encoded}</pre>` } } });
      assert.equal((await f.page.evaluate(() => window.__gm)).length, 0);
      await f.page.locator('[data-exh-action="remote-code"]').click(); await f.page.waitForSelector('#exhloj-local-origin-code pre');
      assert.equal(await f.page.locator('#exhloj-local-origin-code pre').innerText(), snippet);
      assert.equal(await f.page.evaluate(() => window.sourcePwn), undefined); await f.done();
    }
  });
  await check('remote: late responses from an old route cannot alter the new problem', async () => {
    const f = await fixture('problem_detail', remoteBody, originContext('luogu', 'P1001'), { remote: { [metaURL]: { delay: 500, json: sampleMeta } } });
    await f.page.evaluate(() => {
      history.pushState({}, '', '/d/test/p/local');
      window.UiContext.pdoc = { docId: 999, pid: 'P999', content: 'Local', config: {} };
      document.body.append(document.createElement('p'));
    });
    await f.page.waitForTimeout(800);
    assert.equal(await f.page.locator('#exhloj-local-remote a').count(), 0);
    assert.equal(await f.page.locator('[data-exh-difficulty]').count(), 0);
    assert.equal(await f.page.locator('#exhloj-local-remote button').innerText(), '查找原题'); await f.done();
  });

  await check('remote: local inline/display formulas render as MathML while code blocks remain literal', async () => {
    const formula = '行内 $\\frac{a+b}{2}$。\n\n$$\n\\sum_{i=1}^n i\n$$\n\n```cpp\nstring s="$x$";\n```';
    const f = await fixture('problem_detail', remoteBody, originContext('luogu', 'P1001'), { storage: noAuto,
      remote: { [solutionsURL(1)]: { json: { data: { solutions: { result: [{ lid: 'math', content: formula, author: { name: 'Math' } }], count: 1 } } } } } });
    await titleAction(f.page, 'remote-solutions');
    await f.page.waitForSelector('.exhloj-remote-solutions math');
    assert.equal(await f.page.locator('.exhloj-remote-solutions math').count(), 2);
    assert.equal(await f.page.locator('.exhloj-remote-solutions mfrac').count(), 1);
    assert.match(await f.page.locator('.exhloj-remote-solutions pre code').innerText(), /\$x\$/);
    const bounds = await f.page.locator('.exhloj-remote-solutions math').first().boundingBox();
    assert.ok(bounds.width > 10 && bounds.height > 10); await f.done();
  });
  await check('captcha collapse: Hydro textbox CSS, sibling SVG and full row fold/unfold', async () => {
    const sample = JSON.parse(fs.readFileSync('tests/fixtures/captcha-real.json', 'utf8'));
    const body = `<style>.textbox{display:block!important}.login-captcha-row{display:flex!important}.captcha svg{display:block!important}</style>
      <form><div class="row"><input class="textbox" name="uname"></div><div class="row"><input class="textbox" name="password" type="password"></div>
      <div class="row login-captcha-row" style="display:flex!important"><div class="columns"><label>验证码<div class="textbox-container"><input class="textbox" name="captcha"></div></label></div><div class="columns"><div class="captcha">${sample.data}</div></div></div>
      <div class="row"><input name="rememberme" type="checkbox"><button type="submit">Login</button></div></form>`;
    const f = await fixture('user_login', body, { captcha: sample.data });
    await f.page.waitForFunction(text => document.querySelector('[name=captcha]').value === text, sample.text);
    assert.equal(await f.page.locator('.login-captcha-row').isVisible(), false, 'Entire captcha row must collapse');
    assert.equal(await f.page.locator('.captcha svg').isVisible(), false, 'SVG must not be visible through CSS overrides');
    assert.equal(await f.page.locator('[name=uname]').isVisible(), true);
    assert.equal(await f.page.locator('[name=password]').isVisible(), true);
    assert.equal(await f.page.locator('button[type=submit]').isVisible(), true);
    const toggle = f.page.locator('[data-exh-action=captcha-toggle]');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    await toggle.click();
    assert.equal(await f.page.locator('.login-captcha-row').isVisible(), true);
    assert.equal(await f.page.locator('.captcha svg').isVisible(), true);
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(await f.page.locator('.login-captcha-row').evaluate(node => node.style.getPropertyPriority('display')), 'important');
    assert.equal(await f.page.locator('[name=captcha]').inputValue(), sample.text);
    await toggle.click(); assert.equal(await f.page.locator('.login-captcha-row').isVisible(), false);
    await f.done();
  });
  await check('captcha collapse: mixed parent row preserves other controls and folds separate image widget', async () => {
    const sample = JSON.parse(fs.readFileSync('tests/fixtures/captcha-real.json', 'utf8'));
    const body = `<style>.textbox{display:block!important}.captcha{display:flex!important}</style><form><div class="row all-fields">
      <label><input class="textbox" name="uname"></label><label><input class="textbox" name="password" type="password"></label>
      <label id="captcha-label">验证码<input class="textbox" name="captcha"></label><div class="captcha" id="separate-image">${sample.data}</div>
      <input name="rememberme" type="checkbox"><button type="submit">Login</button></div></form>`;
    const f = await fixture('user_login', body, { captcha: sample.data });
    await f.page.waitForFunction(text => document.querySelector('[name=captcha]').value === text, sample.text);
    assert.equal(await f.page.locator('.all-fields').isVisible(), true);
    assert.equal(await f.page.locator('#captcha-label').isVisible(), false);
    assert.equal(await f.page.locator('#separate-image').isVisible(), false);
    assert.equal(await f.page.locator('[name=password]').isVisible(), true);
    await f.page.locator('[data-exh-action=captcha-toggle]').click();
    assert.equal(await f.page.locator('#captcha-label').isVisible(), true);
    assert.equal(await f.page.locator('#separate-image').isVisible(), true);
    await f.done();
  });
  await check('captcha collapse: cloned captcha image keeps collapsed state and restores display on expansion', async () => {
    const sample = JSON.parse(fs.readFileSync('tests/fixtures/captcha-real.json', 'utf8'));
    const body = `<style>.captcha{display:flex!important}</style><form><div class="row"><input name="uname"><input name="password" type="password">
      <label>验证码<input name="captcha"></label><div class="captcha" id="replace-image" style="display:inline-flex!important">${sample.data}</div><button type="submit">Login</button></div></form>`;
    const f = await fixture('user_login', body, { captcha: sample.data });
    await f.page.waitForFunction(text => document.querySelector('[name=captcha]').value === text, sample.text);
    await f.page.locator('#replace-image').evaluate(node => node.replaceWith(node.cloneNode(true)));
    await f.page.waitForTimeout(350);
    assert.equal(await f.page.locator('#replace-image').isVisible(), false);
    await f.page.locator('[data-exh-action=captcha-toggle]').click();
    assert.equal(await f.page.locator('#replace-image').isVisible(), true);
    assert.equal(await f.page.locator('#replace-image').evaluate(node => node.style.getPropertyValue('display')), 'inline-flex');
    assert.equal(await f.page.locator('#replace-image').evaluate(node => node.style.getPropertyPriority('display')), 'important');
    assert.equal(await f.page.locator('[data-exh-action=captcha-toggle]').count(), 1); await f.done();
  });
  const tid = '67a000000000000000000001', tid2 = '67a000000000000000000002';
  const fast = extra => ({ 'exhloj.coreui.settings.v1': { helperDelay: 100, ...extra } });
  const oid = (days, suffix = 1) => Math.floor((Date.now() - days * 86400000) / 1000).toString(16).padStart(8, '0') + suffix.toString(16).padStart(16, '0');
  const tdoc = { docId: tid, title: 'Fixture "Contest"', pids: [1, 2], beginAt: new Date(Date.now() - 3600000).toISOString(), endAt: new Date(Date.now() + 3600000).toISOString(), rule: 'oi' };
  async function openWork(f, action) { await openControlCenter(f.page); await f.page.locator(`#exhloj-local-dialog [data-exh-action="${action}"]`).click(); }
  async function downloaded(f, action) { const pending = f.page.waitForEvent('download'); await f.page.locator(`[data-exh-action="${action}"]`).click(); return fs.readFileSync(await (await pending).path()); }
  async function finished(f, kind) { await f.page.waitForFunction(kind => /^(已完成|完成|未完成|已取消)/.test(document.querySelector(`[data-work-progress="${kind}"]`)?.textContent), kind); }
  async function juanJSON(f) { return JSON.parse((await downloaded(f, 'juan-json')).toString()); }

  await check('work: branding, module switches, menu deduplication and default no background requests', async () => {
    assert.match(script, /\/\/ @name\s+Extend HLOJ\n/); assert.equal(script.match(/^\/\/ @version\s+(\S+)/m)?.[1], require('../package.json').version);
    const f = await fixture('contest_detail', '<ol id="menu-nav-user"></ol>', { tdoc }, { path: `/d/test/contest/${tid}`, storage: fast() });
    await f.page.waitForTimeout(500);
    assert.equal(f.requests.length, 1); assert.equal(await f.page.locator('[data-exh-work-menu]').count(), 0);
    assert.equal(await f.page.locator('#exhloj-title-toggle').count(), 1);
    await f.page.addScriptTag({ content: script }); assert.equal(await f.page.locator('[data-exh-work-menu]').count(), 0);
    await f.done();
    const g = await fixture('contest_detail', '<ol id="menu-nav-user"></ol>', { tdoc }, { storage: fast({ contestHelper: false, juanMonitor: false, userModule: false }) });
    assert.equal(await g.page.locator('[data-exh-work-menu]').count(), 0); assert.equal(await g.page.locator('#exhloj-title-toggle').count(), 0); await g.done();
  });
  await check('work: statement ZIP, Unicode and binary attachments, multilingual content, public contest files', async () => {
    const external = 'https://attachments.example.test/signed?a=1';
    const api = req => {
      const u = new URL(req.url());
      if (u.pathname === '/d/test/p/1') return { body: { pdoc: { title: '中文 A', content: JSON.stringify({ zh: '![图](file://%E5%9B%BE.bin)\n[样例](file://sample.in)', en: 'English' }), config: { timeMax: 1000, memoryMax: 256 }, additional_file: [{ name: '图.bin' }, { name: 'sample.in' }] } } };
      if (u.pathname === '/d/test/p/2') return { body: { pdoc: { title: 'B', content: 'Second statement' } } };
      if (u.pathname === '/d/test/p/1/files') { assert.deepEqual(JSON.parse(req.postData()), { operation: 'get_links', type: 'additional_file', files: ['图.bin', 'sample.in'] }); return { body: { links: { '图.bin': external, 'sample.in': '/files/sample.in' } } }; }
      if (u.href === external) return { bytes: [0, 255, 128, 13, 10], headers: { 'Access-Control-Allow-Origin': '*' } };
      if (u.pathname === '/files/sample.in') return { text: '1 2\n', contentType: 'application/octet-stream' };
      if (u.pathname.endsWith('/file/public/global.txt')) return { text: 'global\n', contentType: 'application/octet-stream' };
    };
    const f = await fixture('contest_detail', '', { tdoc: { ...tdoc, files: [{ name: 'global.txt' }] } }, { path: `/d/test/contest/${tid}`, storage: fast(), api, strictApi: true, attachments: [external] });
    await openWork(f, 'contest-helper'); fs.writeFileSync('tests/output/contest-export.zip', await downloaded(f, 'contest-statements')); await finished(f, 'contest');
    assert.equal(await f.page.locator('[data-work-errors="contest"]').textContent(), '');
    assert.equal(f.requests.find(r => r.url === external).headers.cookie, undefined); await f.done();
  });
  await check('work: partial statement export records denied problems and failed attachments explicitly', async () => {
    const f = await fixture('contest_detail', '', { tdoc }, { path: `/d/test/contest/${tid}`, storage: fast(), strictApi: true, api: {
      'GET /d/test/p/1': { body: { pdoc: { title: 'A', content: '[missing](file://missing.in)' } } },
      'POST /d/test/p/1/files': { body: { links: {} } }, 'GET /d/test/p/2': { status: 403, body: { error: 'Forbidden' } }
    } });
    await openWork(f, 'contest-helper'); fs.writeFileSync('tests/output/contest-partial.zip', await downloaded(f, 'contest-statements')); await finished(f, 'contest');
    assert.match(await f.page.locator('[data-work-errors="contest"]').textContent(), /missing.in/); await f.done();
  });
  await check('work: paginated record JSON, CSV escaping, Ghost chronology and optional record details', async () => {
    const first = oid(0.03), second = oid(0.02), rdocs = [ { _id: second, uid: 2, pid: 2, score: 70, status: 2, code: 'secret source' }, { _id: first, uid: 1, pid: 1, score: 100, status: 1, code: 'secret' } ];
    const api = req => {
      const u = new URL(req.url());
      if (u.pathname === '/d/test/record') return { body: { rdocs: u.searchParams.get('page') === '1' ? rdocs : [rdocs[1]], pageCount: 2, udict: { 1: { uname: '=SUM(1,2)' }, 2: { uname: 'A,"B' } } } };
      if (u.pathname.startsWith('/d/test/record/')) return { body: { rdoc: { testCases: [{ status: 1, time: 50, memory: 1024 }, { status: 2, time: 80, memory: 2048 }, { status: 0, time: 0 }] } } };
    };
    const f = await fixture('contest_detail', '', { tdoc, pdict: { 1: { title: 'A' }, 2: { title: 'B' } } }, { path: `/d/test/contest/${tid}`, storage: fast(), api, strictApi: true });
    await openWork(f, 'contest-helper');
    const data = JSON.parse((await downloaded(f, 'contest-records-json')).toString()); await finished(f, 'contest');
    assert.equal(data.records.length, 2); assert.equal(data.records[0].rid, first); assert.equal(data.records[0].codeSize, 6); assert.ok(!JSON.stringify(data).includes('secret'));
    const csv = (await downloaded(f, 'contest-records-csv')).toString(); await finished(f, 'contest'); assert.ok(csv.includes('"\'=SUM(1,2)"')); assert.ok(csv.includes('"A,""B"'));
    const ghost = (await downloaded(f, 'contest-ghost')).toString(); await finished(f, 'contest'); assert.ok(ghost.includes('@contlen 120')); assert.ok(ghost.includes('@submissions 2')); assert.match(ghost, /@s 1,A,0,\d+,AC,100/); assert.match(ghost, /@s 2,B,0,\d+,RJ,70/);
    await f.page.locator('[name="details"]').check(); const detailed = JSON.parse((await downloaded(f, 'contest-records-json')).toString()); await finished(f, 'contest');
    assert.equal(detailed.records[0].maxTime, 80); assert.equal(detailed.records[0].maxMemory, 2048); assert.equal(detailed.records[0].judgedCases, 2); await f.done();
  });
  await check('work: monitor deduplicates sources, handles normalized weighted scores, recent times and snapshot increments', async () => {
    let added = false;
    const recent = oid(0.1), old = oid(30), later = oid(0.02), uname = '<img src=x onerror="window.injected=1">';
    const col = pid => ({ type: 'problem', raw: pid, value: String(pid) }), user = (id, name) => ({ type: 'user', raw: id, value: name }), score = (n, rid, value = n) => ({ type: 'record', score: n, raw: rid, value: String(value), style: 'background:green' });
    const api = req => {
      const u = new URL(req.url()), p = u.pathname;
      if (p === '/d/test/record') return { body: { rdocs: [{ _id: recent, uid: 1, pid: 1, status: 1 }, { _id: later, uid: 1, pid: 1, status: 1 }, { _id: old, uid: 2, pid: 3, status: 1 }, { _id: oid(0.1, 2), uid: 1, pid: 99, status: 2 }, ...(added ? [{ _id: later, uid: 1, pid: 6, status: 1 }] : [])], pageCount: 1, udict: { 1: { uname }, 2: { uname: 'Bob' } } } };
      if (p === '/d/test/contest' || p === '/d/test/homework') return { body: { tdocs: [{ docId: p.endsWith('contest') ? tid : tid2 }], pageCount: 1 } };
      if (p.includes('/contest/') && p.endsWith('/scoreboard')) return { body: { tdoc: { rule: 'oi', pids: [1, 2, 4], score: { 1: 50, 2: 100, 4: 60 } }, udict: { 1: { uname }, 2: { uname: 'Bob' } }, rows: [ [{ type: 'rank' }, user(0, 'User'), col(1), col(2), col(4)], [{}, user(1, 'A'), score(100, recent, 50), score(70, recent), score(100, recent, 60)], [{}, user(2, 'Bob'), {}, { type: 'records', raw: [score(30, old), score(100, recent)] }, {}] ] } };
      if (p.includes('/homework/') && p.endsWith('/scoreboard')) return { body: { tdoc: { rule: 'oi', pids: [3, 4, 5] }, udict: { 1: { uname }, 2: { uname: 'Bob' } }, rows: [ [user(0, 'User'), col(3), col(4), col(5)], [user(1, 'A'), {}, score(100, recent), score(100, '')], [user(2, 'Bob'), score(100, old), {}, {}] ] } };
    };
    const f = await fixture('homepage', '', {}, { storage: fast(), api, strictApi: true }); await openWork(f, 'juan-open');
    await f.page.locator('[data-exh-action="juan-start"]').click(); await finished(f, 'juan');
    let result = await juanJSON(f); assert.equal(result.complete, true); assert.equal(result.unknownTime, 1);
    assert.deepEqual(result.rows.map(r => [r.uid, r.total, r.recent, r.added]), [[1, 3, 2, null], [2, 2, 1, null]]); assert.equal(await f.page.evaluate(() => window.injected), undefined);
    added = true; await f.page.locator('[data-exh-action="juan-start"]').click(); await finished(f, 'juan'); result = await juanJSON(f);
    assert.deepEqual(result.rows.map(r => [r.uid, r.total, r.recent, r.added]), [[1, 4, 3, 1], [2, 2, 1, 0]]); assert.ok(result.baseline);
    const snapshots = await f.page.evaluate(() => JSON.parse(window.__store['exhloj.local.juan.snapshots.v1'])); assert.equal(Object.values(snapshots)[0].history.length, 2);
    await f.page.locator('[data-exh-action="juan-copy"]').click(); assert.match((await f.page.evaluate(() => window.__clipboard)).at(-1), /区间 3，累计 4，新增 1/); await f.done();
  });
  await check('work: page limits and denied scoreboards retain partial results without writing a snapshot', async () => {
    const f = await fixture('homepage', '', {}, { storage: fast({ helperPageLimit: 1 }), strictApi: true, api: {
      'GET /d/test/record': { body: { rdocs: [{ _id: oid(0.1), uid: 1, pid: 1, status: 1 }] } },
      'GET /d/test/contest': { body: { tdocs: [{ docId: tid }], pageCount: 1 } },
      [`GET /d/test/contest/${tid}/scoreboard`]: { status: 403 }, 'GET /d/test/homework': { body: { tdocs: [] } }
    } }); await openWork(f, 'juan-open'); await f.page.locator('[data-exh-action="juan-start"]').click(); await finished(f, 'juan');
    const result = await juanJSON(f); assert.equal(result.complete, false); assert.equal(result.rows[0].total, 1); assert.equal(result.errors.length, 2);
    assert.equal(await f.page.evaluate(() => window.__store['exhloj.local.juan.snapshots.v1']), undefined); await f.done();
  });
  await check('work: monitor cancellation aborts paging and does not save a complete snapshot', async () => {
    const f = await fixture('homepage', '', {}, { storage: fast(), strictApi: true, api: { 'GET /d/test/record': { delay: 2000, body: { rdocs: [{ _id: oid(0.1), uid: 1, pid: 1, status: 1 }] } } } });
    await openWork(f, 'juan-open'); await f.page.locator('[data-exh-action="juan-start"]').click(); await f.page.waitForFunction(() => document.querySelector('[data-work-progress="juan"]').textContent.includes('/record'));
    await f.page.locator('[data-exh-action="work-cancel"][data-kind="juan"]').click(); await finished(f, 'juan');
    assert.match(await f.page.locator('[data-work-progress="juan"]').textContent(), /^已取消/); assert.equal((await juanJSON(f)).complete, false);
    assert.equal(await f.page.evaluate(() => window.__store['exhloj.local.juan.snapshots.v1']), undefined); assert.equal(f.requests.filter(r => r.kind === 'fetch').length, 1); await f.done();
  });
  await check('work: registration preview filters targets, manual POST only on click, and attendance cache', async () => {
    const ended = '67a000000000000000000003', enrolled = '67a000000000000000000004', other = '67a000000000000000000005';
    const docs = [{ ...tdoc, title: 'Weekly Round' }, { ...tdoc, docId: tid2, title: 'Other Round' }, { ...tdoc, docId: ended, endAt: '2020-01-01', title: 'Weekly Old' }, { ...tdoc, docId: enrolled, title: 'Weekly Enrolled' }, { ...tdoc, docId: other, title: 'Weekly ACM', rule: 'acm' }];
    const f = await fixture('homepage', '', {}, { storage: fast({ autoAttendTargets: 'test/contest', autoAttendTitle: 'Weekly', autoAttendRules: 'oi' }), strictApi: true, api: req => {
      const u = new URL(req.url());
      if (u.pathname === '/d/test/contest') return { body: { tdocs: docs, pageCount: 1, tsdict: { [enrolled]: { attend: 1 } } } };
      if (u.pathname === `/d/test/contest/${tid}`) { if (req.method() === 'POST') { assert.equal(JSON.parse(req.postData()).operation, 'attend'); return { body: {} }; } return { body: { tdoc: { ...tdoc, owner: 99 }, tsdoc: {} } }; }
    } }); await openWork(f, 'contest-helper'); await f.page.locator('[data-exh-action="attend-preview"]').click(); await finished(f, 'auto');
    assert.equal(await f.page.locator('[data-exh-action="attend-one"]').count(), 1); assert.equal(f.requests.filter(r => r.method === 'POST').length, 0);
    await f.page.locator('[data-exh-action="attend-one"]').click(); await finished(f, 'auto'); assert.equal(f.requests.filter(r => r.method === 'POST').length, 1);
    await f.page.locator('[data-exh-action="attend-preview"]').click(); await finished(f, 'auto'); assert.equal(await f.page.locator('[data-exh-action="attend-one"]').count(), 0); await f.done();
  });
  await check('work: explicitly enabled automatic registration runs with configured target only', async () => {
    const f = await fixture('homepage', '', {}, { storage: fast({ autoAttend: true, autoAttendTargets: 'test/contest', autoAttendInterval: 10 }), strictApi: true, api: {
      'GET /d/test/contest': { body: { tdocs: [tdoc], pageCount: 1 } }, [`GET /d/test/contest/${tid}`]: { body: { tdoc: { ...tdoc, owner: 99 } } }, [`POST /d/test/contest/${tid}`]: { body: {} }
    } });
    await f.page.waitForFunction(() => !!window.__store['exhloj.local.attended.v1']); assert.equal(f.requests.filter(r => r.method === 'POST').length, 1);
    assert.ok(f.requests.every(r => new URL(r.url).pathname.startsWith('/d/test/'))); await f.done();
  });
  await check('work: accessible domains picker, monitor selections persist when saving main settings', async () => {
    const f = await fixture('homepage', '', {}, { storage: fast(), strictApi: true, api: { 'GET /home/domain': { body: { ddocs: [{ _id: 'test', name: 'Test' }, { _id: 'extra', name: 'Extra' }] } }, 'GET /d/extra/record': { body: { rdocs: [] } } } });
    await openWork(f, 'juan-open'); await f.page.locator('[data-exh-action="juan-domains"]').click(); await f.page.locator('[data-juan-domain="test"]').uncheck(); await f.page.locator('[data-juan-domain="extra"]').check();
    assert.equal(await f.page.locator('[name="domains"]').inputValue(), 'extra'); await f.page.locator('[name="contests"]').uncheck(); await f.page.locator('[name="homeworks"]').uncheck();
    await f.page.locator('[data-exh-action="juan-start"]').click(); await finished(f, 'juan'); await f.page.locator('[data-exh-action="close"]').click(); await openSettingsPage(f.page); await f.page.locator('[data-exh-action="save-settings"]').click();
    const settings = await f.page.evaluate(() => JSON.parse(window.__store['exhloj.coreui.settings.v1'])); assert.equal(settings.juanDomains, 'extra'); assert.equal(settings.juanContests, false); assert.equal(settings.juanHomeworks, false); await f.done();
  });
  await check('work: repeated pages and request budgets stop scanning, retaining partial evidence', async () => {
    for (const mode of ['repeat', 'budget']) {
      // A repeated page must keep the same record ID across second boundaries.
      const repeatedId = oid(0.1);
      const f = await fixture('homepage', '', {}, { storage: fast({ helperRequestLimit: 10, juanContests: false, juanHomeworks: false }), strictApi: true, api: req => {
        const u = new URL(req.url()), pageNo = Number(u.searchParams.get('page'));
        if (u.pathname === '/d/test/record') return { body: { rdocs: [{ _id: mode === 'repeat' ? repeatedId : oid(0.1, pageNo), uid: 1, pid: mode === 'repeat' ? 1 : pageNo, status: 1 }] } };
      } });
      await openWork(f, 'juan-open'); await f.page.locator('[data-exh-action="juan-start"]').click(); await finished(f, 'juan');
      const result = await juanJSON(f); assert.equal(result.complete, false); assert.equal(result.rows[0].total, mode === 'repeat' ? 1 : 10);
      assert.equal(f.requests.filter(r => r.kind === 'fetch').length, mode === 'repeat' ? 2 : 10);
      assert.equal(await f.page.evaluate(() => window.__store['exhloj.local.juan.snapshots.v1']), undefined); await f.done();
    }
  });
  const userSample = { oiers: { 7: { name: '七号', uname: 'seven', oierId: 1234, level: 6, grade: 2029, records: [{ contest: 'NOIP 2026', awards: '一等奖', score: 300 }] }, 8: { name: '八号', uname: 'eight', records: [] } }, teachers: [7], practice: { 7: 123 } };
  const ratingSample = { contests: [[`test/${tid}`, 'Round 1', 1], [`test/${tid2}`, 'Round 2', 1]], records: [[7, 0, 1, 1900, 2100], [8, 0, 2, 1700, 1600], [7, 1, 2, 1800, 1700], [8, 1, 1, 1800, 2000], [9, 1, 1, 1800, 2000]], commands: '# sample' };
  const userStorage = (options = {}, users = userSample, ratings = ratingSample) => ({ ...fast(options), 'exhloj.coreui.cache.v1': { 'exhloj.user': users, 'exhloj.ratedcontests': ratings, 'exhloj.problemOriginCache': { keep: true } } });
  async function userData(f) { return JSON.parse((await downloaded(f, 'user-export')).toString()); }
  async function openEditor(f, uid) { await openWork(f, 'user-open'); await f.page.locator('#exhloj-user-id').fill(String(uid)); await f.page.locator('#exhloj-local-dialog [data-exh-action="user-edit"]:not([data-uid])').click(); }

  await check('user audit: damaged user data cannot erase the intact section and requires explicit JSON repair', async () => {
    for (const damaged of ['users', 'ratings']) {
      const storage = structuredClone(userStorage()), raw = storage['exhloj.coreui.cache.v1'];
      if (damaged === 'users') raw['exhloj.user'].teachers = 'invalid';
      else raw['exhloj.ratedcontests'] = { ...ratingSample, records: [[7, 999, 1, 2000, 2200]] };
      const f = await fixture('homepage', '', {}, { storage });
      const data = await f.page.evaluate(() => window.UiContext.exhloj.user.getData());
      assert.deepEqual(data[damaged], raw[damaged === 'users' ? 'exhloj.user' : 'exhloj.ratedcontests'], 'Export retains the damaged original for repair');
      if (damaged === 'users') assert.deepEqual(data.ratings, ratingSample);
      else assert.equal(data.users.oiers[7].name, '七号');
      if (damaged === 'users') assert.equal(await f.page.evaluate(() => window.UiContext.exhloj.user.ranking('current').length), 3);
      const before = await f.page.evaluate(() => JSON.stringify(window.__store));
      await openEditor(f, 7); await f.page.locator('[name="name"]').fill('手动编辑'); await f.page.locator('[data-exh-action="user-save"]').click();
      assert.equal(await f.page.evaluate(() => JSON.stringify(window.__store)), before); assert.match(await f.page.locator('#exhloj-local-toast').textContent(), /格式异常/);
      await f.page.locator('[data-exh-action="close"]').click(); await openWork(f, 'user-open'); await f.page.locator('[data-exh-action="user-json"]').click();
      const goodUsers = { oiers: { 7: { name: '修复资料' } }, teachers: [], practice: {} }, goodRatings = { contests: [], records: [] };
      await f.page.locator('#exhloj-user-json').fill(JSON.stringify(damaged === 'users' ? goodRatings : goodUsers));
      await f.page.locator('[data-exh-action="user-json-save"]').click(); assert.equal(await f.page.evaluate(() => JSON.stringify(window.__store)), before);
      await f.page.locator('#exhloj-user-json').fill(JSON.stringify(damaged === 'users' ? goodUsers : goodRatings));
      await f.page.locator('[data-exh-action="user-json-save"]').click();
      const repaired = await f.page.evaluate(() => window.UiContext.exhloj.user.getData());
      if (damaged === 'users') { assert.equal(repaired.users.oiers[7].name, '修复资料'); assert.deepEqual(repaired.ratings, ratingSample); }
      else { assert.equal(repaired.users.oiers[7].name, '七号'); assert.deepEqual(repaired.ratings.records, []); }
      await f.done();
    }
  });
  await check('user audit: a delayed Rating calculation cannot overwrite newly saved Rating data', async () => {
    const board = { rows: [[{ type: 'rank', value: '1' }, { type: 'user', raw: 7 }, { type: 'record', score: 100, raw: oid(0.1) }]], tdoc: { rule: 'oi' } };
    const f = await fixture('homepage', '', {}, { storage: userStorage(), strictApi: true, api: { [`GET /d/test/contest/3/scoreboard`]: { delay: 600, body: board } } });
    await openWork(f, 'user-open'); await f.page.locator('[data-exh-action="user-rated"]').click();
    await f.page.locator('#exhloj-user-commands').fill(`version:2\ncontest:test/3,Round,1\nrating:test/3`);
    await f.page.locator('[data-exh-action="user-calculate"]').click(); await f.page.waitForFunction(() => document.querySelector('[data-work-progress="user"]').textContent.includes('/scoreboard'));
    const changed = await f.page.evaluate(() => {
      const raw = window.__store['exhloj.coreui.cache.v1'], cache = typeof raw === 'string' ? JSON.parse(raw) : raw;
      cache['exhloj.ratedcontests'].records[0][3] = 2300; cache['exhloj.ratedcontests'].commands = '# saved in another tab';
      window.__store['exhloj.coreui.cache.v1'] = JSON.stringify(cache); return window.__store['exhloj.coreui.cache.v1'];
    });
    await finished(f, 'user'); assert.equal(await f.page.evaluate(() => window.__store['exhloj.coreui.cache.v1']), changed);
    assert.match(await f.page.locator('[data-work-errors="user"]').textContent(), /Rating.*已变化/);
    await f.page.locator('[data-exh-action="user-calculate"]').click(); await f.page.waitForFunction(() => document.querySelector('[data-work-progress="user"]').textContent.includes('/scoreboard'));
    await f.page.evaluate(() => {
      const cache = JSON.parse(window.__store['exhloj.coreui.cache.v1']); cache['exhloj.user'].oiers[7].name = '结算期间编辑资料';
      window.__store['exhloj.coreui.cache.v1'] = JSON.stringify(cache);
    });
    await finished(f, 'user'); const retry = await f.page.evaluate(() => window.UiContext.exhloj.user.getData());
    assert.equal(retry.ratings.records.at(-1)[3], 1801); assert.equal(retry.users.oiers[7].name, '结算期间编辑资料'); await f.done();
  });

  await check('user: ordinary and signed-out users can edit any local UID with no OJ writes', async () => {
    for (const userId of [42, 0]) {
      const f = await fixture('homepage', '', {}, { userId, storage: userStorage() }); await openEditor(f, 876);
      await f.page.locator('[name="name"]').fill('<img src=x onerror="window.injected=1">'); await f.page.locator('[name="uname"]').fill('local-user'); await f.page.locator('[name="teacher"]').check(); await f.page.locator('[name="level"]').fill('8');
      await f.page.locator('[name="awards"]').fill(JSON.stringify([{ contest: '<script>evil()</script>', awards: '金牌', score: 100 }])); await f.page.locator('[data-exh-action="user-save"]').click();
      let cache = await f.page.evaluate(() => JSON.parse(window.__store['exhloj.coreui.cache.v1'])); assert.equal(cache['exhloj.user'].oiers[876].uname, 'local-user'); assert.ok(cache['exhloj.user'].teachers.includes(876)); assert.equal(cache['exhloj.problemOriginCache'].keep, true);
      assert.equal(f.requests.length, 1); assert.deepEqual(await f.page.evaluate(() => window.__gm), []); assert.equal(await f.page.evaluate(() => window.injected), undefined);
      await f.page.locator('[data-exh-action="user-clear"]').click(); cache = await f.page.evaluate(() => JSON.parse(window.__store['exhloj.coreui.cache.v1'])); assert.equal(cache['exhloj.user'].oiers[876], undefined); assert.ok(!cache['exhloj.user'].teachers.includes(876)); await f.done();
    }
    // Audit the authored authorization logic, excluding byte constants in bundled parsers.
    assert.doesNotMatch(fs.readFileSync('src/exhloj.template.js', 'utf8'), /isAdmin|===\s*(?:46|151)\b/);
  });
  await check('user: profile info, prizes, OIerDB, default rating and late profile context', async () => {
    const f = await fixture('user_detail', '<a class="user-profile-name" href="/user/7">七号 (seven)</a>', { udoc: { _id: 7, uname: 'seven' } }, { storage: userStorage(), path: '/user/7' });
    await openProfileInfo(f.page); const card = f.page.locator('#exhloj-local-user-card'); await card.locator('#exhloj-profile-awards summary').click(); assert.equal(await card.count(), 1); assert.match(await card.textContent(), /本地资料/); assert.match(await card.textContent(), /NOIP 2026/); assert.match(await card.textContent(), /🥇 一等奖（300 分）/);
    assert.equal(await card.locator('a[href="https://oier.baoshuo.dev/oier/1234"]').count(), 1); assert.equal(await card.locator('.exhloj-user-rating').textContent(), '1800');
    await card.locator('[data-exh-action="user-history"]').click(); assert.match(await f.page.locator('#exhloj-local-dialog').textContent(), /最高 1900/); assert.equal(await f.page.locator('#exhloj-local-dialog tr').count(), 3); assert.equal(f.requests.length, 1); await f.done();
    const g = await fixture('user_detail', '', {}, { path: '/user/99' }); assert.equal(await g.page.locator('#exhloj-local-user-card').count(), 0); await openProfileInfo(g.page); assert.equal(await g.page.locator('#exhloj-local-user-card .exhloj-user-rating').textContent(), '1800');
    await g.page.evaluate(() => { window.UiContext.udoc = { _id: 99, uname: 'new-user' }; document.body.append(document.createElement('div')); }); await g.page.getByText(/new-user · UID 99/).waitFor(); assert.equal(await g.page.locator('#exhloj-local-user-card').count(), 1); await g.done();
  });
  await check('user: seven display modes, independent CCF badges, dynamic names and exact disable restoration', async () => {
    const f = await fixture('homepage', '<a id="named" class="user-profile-name" href="/user/7"><em>旧姓名</em> (old)</a>', { udict: { 7: { uname: 'oj-seven' } } }, { storage: userStorage() }); await openWork(f, 'user-open');
    const modes = [['no-change', '旧姓名 (old)'], ['display-realname', '七号'], ['display-realname-color', '七号'], ['display-username', 'seven'], ['display-username-color', 'seven'], ['display-username-realname', '七号 (seven)'], ['display-username-realname-color', '七号 (seven)']];
    for (const [mode, expected] of modes) { await f.page.locator('[name="display"]').selectOption(mode); await f.page.locator('[data-exh-action="user-options-save"]').click(); assert.equal(await f.page.locator('#named').textContent(), expected); assert.equal(await f.page.locator('#named').evaluate(node => node.classList.contains('exhloj-user-level-teacher')), mode.endsWith('-color')); }
    await f.page.locator('[name="display"]').selectOption('no-change'); await f.page.locator('[name="ccf"]').check(); await f.page.locator('[data-exh-action="user-options-save"]').click(); assert.equal(await f.page.locator('#named .exhloj-user-ccf').count(), 1);
    await f.page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div class="col--submit-by"><a id="late-user" href="/user/7">seven</a></div>')); await f.page.waitForSelector('#late-user .exhloj-user-ccf');
    await f.page.evaluate(() => document.querySelector('#late-user').textContent = 'changed'); await f.page.waitForTimeout(300); assert.equal(await f.page.locator('#late-user .exhloj-user-ccf').count(), 1);
    await f.page.locator('[data-exh-action="close"]').click(); await openSettingsPage(f.page); await f.page.locator('[name="userModule"]').uncheck(); await f.page.locator('[data-exh-action="save-settings"]').click();
    assert.equal(await f.page.locator('#named').innerHTML(), '<em>旧姓名</em> (old)'); assert.equal(await f.page.locator('.exhloj-user-ccf').count(), 0); assert.equal(await f.page.locator('#named.exhloj-user-name').count(), 0); await f.done();
  });
  await check('user: Hydro level badges and avatar links never become a second username', async () => {
    const users = { oiers: { 7: { name: '陈思宁', uname: '陈思宁', level: 6 } }, teachers: [], practice: {} };
    const body = `<style>.user-profile-link{font:16px Arial}.user-profile-badge{background:#89b967;color:white;padding:2px 5px}.user-profile-avatar{background:#eee;border-radius:50%;vertical-align:middle}.fixture-user-row{padding:12px;width:max-content}</style>
      <table class="fixture-user-row"><tbody><tr><td style="padding-right:32px">21</td><td class="col--user"><span class="user-profile-link">
        <a id="avatar-only" href="/user/7"><img class="small user-profile-avatar v-center" width="20" height="20" alt=""></a>
        <a id="hydro-name" class="user-profile-name uname--lv6" href="/user/7">陈思宁</a>
        <a id="site-level" class="user-profile-badge v-center badge--lv6" href="/user/7" data-tooltip="LV 6: Top 5%">LV 6</a>
        <span id="site-role" class="user-profile-badge v-center badge--mod">MOD</span>
      </span></td></tr></tbody></table>`;
    const f = await fixture('contest_scoreboard', body, { udict: { 7: { uname: '陈思宁' } } }, { storage: userStorage({ userDisplay: 'display-username-realname-color', userCCF: true }, users, {}) });
    assert.equal(await f.page.locator('#site-level').textContent(), 'LV 6');
    assert.equal(await f.page.locator('#site-level').getAttribute('class'), 'user-profile-badge v-center badge--lv6');
    assert.equal(await f.page.locator('#site-level').getAttribute('data-tooltip'), 'LV 6: Top 5%');
    assert.equal(await f.page.locator('#site-role').textContent(), 'MOD');
    assert.equal(await f.page.locator('#avatar-only img').count(), 1);
    assert.equal(await f.page.locator('#avatar-only').textContent(), '');
    assert.equal(await f.page.locator('#hydro-name').textContent(), '陈思宁 (陈思宁)');
    assert.equal(await f.page.locator('.exhloj-user-ccf').count(), 1);
    await f.page.locator('.fixture-user-row').screenshot({ path: 'tests/output/user-badge-row.png' });
    await f.page.evaluate(() => { document.querySelector('#site-level').textContent = 'LV 7'; document.body.append(document.createElement('p')); });
    await f.page.waitForTimeout(300);
    assert.equal(await f.page.locator('#site-level').textContent(), 'LV 7');
    assert.equal(await f.page.locator('.exhloj-user-ccf').count(), 1);
    await openSettingsPage(f.page); await f.page.locator('[name="userModule"]').uncheck(); await f.page.locator('[data-exh-action="save-settings"]').click();
    assert.equal(await f.page.locator('#hydro-name').textContent(), '陈思宁');
    assert.equal(await f.page.locator('#site-level').textContent(), 'LV 7');
    assert.equal(await f.page.locator('.exhloj-user-ccf').count(), 0);
    assert.equal(f.requests.length, 1); await f.done();
  });
  await check('user: CCF rosette SVG uses the three level colors without adding text glyphs', async () => {
    const levels = [2, 3, 5, 6, 7, 8, 10];
    const users = { oiers: Object.fromEntries(levels.map(level => [100 + level, { name: `Level ${level}`, level }])), teachers: [], practice: {} };
    const body = '<div id="badge-tiers" style="font:16px Arial;width:max-content;padding:12px">' + levels.map(level => `<p><a class="user-profile-name" id="ccf-${level}" href="/user/${100 + level}">CCF ${level} 级</a></p>`).join('') + '</div>';
    const f = await fixture('homepage', body, {}, { storage: userStorage({ userCCF: true }, users, {}) });
    for (const level of levels) {
      const link = f.page.locator(`#ccf-${level}`), badge = link.locator('.exhloj-user-ccf');
      assert.equal(await link.textContent(), `CCF ${level} 级`);
      assert.equal(await badge.count(), level < 3 ? 0 : 1);
      if (level < 3) continue;
      const svg = badge.locator('svg'); assert.equal(await svg.count(), 1);
      assert.equal(await svg.getAttribute('viewBox'), '0 0 16 16');
      assert.equal(await svg.evaluate(node => node.namespaceURI), 'http://www.w3.org/2000/svg');
      assert.equal(await badge.getAttribute('aria-label'), `CCF ${level} 级`);
      assert.equal(await badge.evaluate(node => getComputedStyle(node).color), level <= 5 ? 'rgb(94, 185, 94)' : level <= 7 ? 'rgb(52, 152, 219)' : 'rgb(241, 196, 15)');
      const bounds = await svg.boundingBox(); assert.ok(bounds.width >= 14 && bounds.width <= 18 && Math.abs(bounds.width - bounds.height) < 1);
    }
    await f.page.locator('#badge-tiers').screenshot({ path: 'tests/output/user-badge-tiers.png' });
    assert.equal(f.requests.length, 1); await f.done();
  });
  await check('user: JSON import/export round trip, legacy arrays, unknown sensitive keys excluded and invalid import atomic', async () => {
    const f = await fixture('homepage', '', {}, { storage: userStorage() }); await openWork(f, 'user-open'); const exported = await userData(f); assert.equal(exported.format, 'exhloj-user'); assert.equal(exported.ratings.records.length, 5);
    await f.page.locator('[data-exh-action="user-json"]').click(); await f.page.locator('#exhloj-user-json').fill(JSON.stringify({ ...exported, users: { ...exported.users, token: 'do-not-copy' } })); await f.page.locator('[data-exh-action="user-json-save"]').click();
    const before = await f.page.evaluate(() => window.__store['exhloj.coreui.cache.v1']); assert.ok(!before.includes('do-not-copy'));
    await f.page.locator('#exhloj-user-json').fill(JSON.stringify({ ...exported, ratings: { contests: [], records: [[7, 99, 1, 2000, 2000]] } })); await f.page.locator('[data-exh-action="user-json-save"]').click(); assert.equal(await f.page.evaluate(() => window.__store['exhloj.coreui.cache.v1']), before);
    await f.page.locator('#exhloj-user-json').fill(JSON.stringify({ 'exhloj.user': { oiers: [null, { name: '一号', records: [] }], teachers: [1], practice: {} } })); await f.page.locator('[data-exh-action="user-json-save"]').click();
    const after = await userData(f); assert.equal(after.users.oiers[1].name, '一号'); assert.equal(after.ratings.records.length, 5); await f.done();
  });
  await check('user: ranking modes, rating ties, local scoreboard columns and dynamic row deduplication', async () => {
    const body = '<div class="section__table-container"><table class="data-table"><colgroup><col class="col--rank"><col class="col--user"><col class="col--total_score"></colgroup><thead><tr><th>#</th><th>User</th><th class="col--total_score">Score</th></tr></thead><tbody><tr><td>1</td><td class="col--user"><a href="/user/7">seven</a></td><td class="col--total_score">100</td></tr><tr><td>2</td><td class="col--user"><a href="/user/8">eight</a></td><td class="col--total_score">0</td></tr></tbody></table></div>';
    const f = await fixture('contest_scoreboard', body, {}, { storage: userStorage(), path: `/d/test/contest/${tid}` });
    assert.equal(await f.page.locator('thead [data-exh-user-column]').count(), 2); assert.equal(await f.page.locator('tbody [data-exh-user-column]').count(), 4); assert.match(await f.page.locator('tbody tr').first().textContent(), /\+100 = 1900/);
    await f.page.evaluate(() => { const row = document.querySelector('tbody tr').cloneNode(true); row.querySelector('.col--user a').href = '/user/8'; row.querySelector('.col--user a').textContent = 'eight'; document.querySelector('tbody').append(row); }); await f.page.waitForTimeout(250); assert.equal(await f.page.locator('thead [data-exh-user-column]').count(), 2); assert.match(await f.page.locator('tbody tr').last().textContent(), /−100 = 1700/);
    await openWork(f, 'user-open'); await f.page.locator('[data-exh-action="user-ranking"]').click(); assert.equal(await f.page.locator('#exhloj-local-dialog tr').count(), 4); assert.deepEqual(await f.page.locator('#exhloj-local-dialog tr td:first-child').allTextContents(), ['1', '1', '1']);
    await f.page.locator('[data-exh-action="user-ranking"][data-mode="max"]').click(); assert.deepEqual(await f.page.locator('#exhloj-local-dialog tr td:first-child').allTextContents(), ['1', '2', '2']);
    await f.page.locator('[data-exh-action="user-ranking"][data-mode="up"]').click(); assert.match(await f.page.locator('#exhloj-local-dialog').textContent(), /近 20 场/); assert.equal(f.requests.length, 1); await f.done();
  });
  await check('user: local Rating calculation matches a two-player reference and remains available when signed out', async () => {
    const f = await fixture('homepage', '', {}, { userId: 0, storage: userStorage({}, {}, {}) }); await openWork(f, 'user-open'); await f.page.locator('[data-exh-action="user-rated"]').click();
    const commands = `version:2\ncontest:test/${tid},Round,1,[[7,1],[8,2]]\nrating:test/${tid}`; await f.page.locator('#exhloj-user-commands').fill(commands); await f.page.locator('[data-exh-action="user-calculate"]').click(); await finished(f, 'user');
    const data = await userData(f); assert.deepEqual(data.ratings.records.map(row => [row[0], row[3]]), [[7, 1898], [8, 1704]]); assert.equal(data.ratings.commands, commands); assert.equal(f.requests.length, 1);
    const before = await f.page.evaluate(() => window.__store['exhloj.coreui.cache.v1']); await f.page.locator('#exhloj-user-commands').fill(commands + `\nrating:test/${tid}`); await f.page.locator('[data-exh-action="user-calculate"]').click(); assert.equal(await f.page.evaluate(() => window.__store['exhloj.coreui.cache.v1']), before); await f.done();
  });
  await check('user: explicit scoreboard reads, v1/v2 eligibility, zero weights and atomic denied-board failures', async () => {
    const header = [{ type: 'rank', value: '#' }, { type: 'user', value: 'User' }, { type: 'problem', raw: 1 }];
    const board = { rows: [header, [{ type: 'rank', value: '1' }, { type: 'user', raw: 7 }, { type: 'record', score: 100, raw: oid(0.1) }], [{ type: 'rank', value: '2' }, { type: 'user', raw: 8 }, { type: 'record', score: 0, raw: oid(0.1, 2) }]], tdoc: { rule: 'oi' } };
    const f = await fixture('homepage', '', {}, { storage: userStorage({}, {}, {}), strictApi: true, api: { 'GET /d/test/contest/1/scoreboard': { body: board }, 'GET /d/test/contest/2/scoreboard': { body: board }, [`GET /d/test/contest/${tid2}/scoreboard`]: { status: 403 } } });
    assert.equal(f.requests.length, 1); await openWork(f, 'user-open'); await f.page.locator('[data-exh-action="user-rated"]').click();
    for (const version of [1, 2]) { await f.page.locator('#exhloj-user-commands').fill(`version:${version}\ncontest:test/${version},Round,0\nrating:test/${version}`); await f.page.locator('[data-exh-action="user-calculate"]').click(); await finished(f, 'user'); const data = await userData(f); assert.equal(data.ratings.records.filter(row => row[1] === version - 1).length, version); assert.ok(data.ratings.records.every(row => row[3] === 1800)); }
    const before = await f.page.evaluate(() => window.__store['exhloj.coreui.cache.v1']); await f.page.locator('#exhloj-user-commands').fill(`contest:test/${tid2},Denied,1\nrating:test/${tid2}`); await f.page.locator('[data-exh-action="user-calculate"]').click(); await finished(f, 'user'); assert.match(await f.page.locator('[data-work-errors="user"]').textContent(), /403/); assert.equal(await f.page.evaluate(() => window.__store['exhloj.coreui.cache.v1']), before);
    assert.ok(f.requests.every(r => r.method === 'GET')); await f.done();
  });
  await check('user: parallel contests select each users best weighted result and preserve local profile edits', async () => {
    const f = await fixture('homepage', '', {}, { storage: userStorage({}, userSample, {}) }); await openWork(f, 'user-open'); await f.page.locator('[data-exh-action="user-rated"]').click();
    const commands = `contest:test/${tid},A,1,[[7-1]-[8-2]]\ncontest:test/${tid2},B,1,[[7,2],[8,1]]\nrating:test/${tid},test/${tid2}`;
    await f.page.locator('#exhloj-user-commands').fill(commands); await f.page.locator('[data-exh-action="user-calculate"]').click(); await finished(f, 'user'); const data = await userData(f);
    assert.deepEqual(data.ratings.records.map(row => [row[0], row[1], row[3]]), [[7, 0, 1801], [8, 1, 1801]]); assert.equal(data.users.oiers[7].name, '七号'); await f.done();
  });
  await check('user: canceling a delayed calculation preserves previous ratings and allows retry', async () => {
    const f = await fixture('homepage', '', {}, { storage: userStorage(), strictApi: true, api: { [`GET /d/test/contest/3/scoreboard`]: { delay: 2000, body: { rows: [] } } } }); await openWork(f, 'user-open'); await f.page.locator('[data-exh-action="user-rated"]').click(); const before = await userData(f);
    await f.page.locator('#exhloj-user-commands').fill(`contest:test/3,A,1\nrating:test/3`); await f.page.locator('[data-exh-action="user-calculate"]').click(); await f.page.waitForFunction(() => document.querySelector('[data-work-progress="user"]').textContent.includes('/scoreboard'));
    await f.page.locator('[data-exh-action="work-cancel"][data-kind="user"]').click(); await finished(f, 'user'); assert.match(await f.page.locator('[data-work-progress="user"]').textContent(), /^已取消/); assert.deepEqual(await userData(f), before);
    await f.page.locator('#exhloj-user-commands').fill(`contest:test/3,A,1,[[7,1]]\nrating:test/3`); await f.page.locator('[data-exh-action="user-calculate"]').click(); await finished(f, 'user'); assert.equal((await userData(f)).ratings.records.at(-1)[3], 1801); await f.done();
  });
  await check('user: explicit OJ name lookup is read-only and full backups retain user data and settings', async () => {
    const f = await fixture('homepage', '', {}, { storage: userStorage(), strictApi: true, api: { 'GET /user/7': { body: { udoc: { _id: 7, uname: 'server-name', displayName: 'server-display' } } } } }); await openEditor(f, 7);
    await f.page.locator('[data-exh-action="user-fetch-name"]').click(); await f.page.waitForFunction(() => document.querySelector('[name="uname"]').value === 'server-name');
    assert.equal(await f.page.evaluate(() => window.__store['exhloj.coreui.cache.v1']['exhloj.user'].oiers[7].uname), 'seven'); await f.page.locator('[data-exh-action="user-save"]').click();
    await f.page.locator('[data-exh-action="close"]').click(); await openDataPage(f.page); const backup = JSON.parse((await downloaded(f, 'export')).toString()); assert.equal(backup.cache['exhloj.user'].oiers[7].uname, 'server-name'); assert.equal(backup.cache['exhloj.ratedcontests'].records.length, 5); assert.equal(backup.settings.userModule, true); assert.ok(f.requests.every(r => r.method === 'GET')); await f.done();
  });
  await check('user: complete monitor results can explicitly update local practice points', async () => {
    const f = await fixture('homepage', '', {}, { storage: userStorage({ juanContests: false, juanHomeworks: false }), strictApi: true, api: { 'GET /d/test/record': { body: { rdocs: [{ _id: oid(0.1), uid: 7, pid: 1, status: 1 }, { _id: oid(0.1, 2), uid: 7, pid: 2, status: 1 }], pageCount: 1 } } } });
    await openWork(f, 'juan-open'); await f.page.locator('[data-exh-action="juan-start"]').click(); await finished(f, 'juan'); await f.page.locator('[data-exh-action="close"]').click(); await openWork(f, 'user-open');
    await f.page.locator('[data-exh-action="user-practice"]').click(); const data = await userData(f); assert.equal(data.users.practice[7], 2); assert.equal(data.users.oiers[7].name, '七号'); assert.equal(f.requests.filter(r => r.method !== 'GET').length, 0); await f.done();
  });
  await check('user: legacy display options, recent twenty-contest metrics, and escaped imported profile names', async () => {
    const contests = Array.from({ length: 22 }, (_, i) => [`local/${i + 1}`, `Round ${i + 1}`, 1]), records = [[7, 0, 1, 1900, 2000], [7, 1, 1, 1950, 2000], [7, 2, 1, 1920, 1800], [8, 0, 1, 2000, 2000]];
    const users = { oiers: { 7: { name: '<img src=x onerror="window.injected=1">', records: [{ contest: '<script>evil()</script>', awards: '金牌', score: 100 }] } }, teachers: [], practice: {} };
    const f = await fixture('user_detail', '<a id="escaped-user" class="user-profile-name" href="/user/7">seven</a>', { udoc: { _id: 7, uname: 'seven' } }, { storage: userStorage({}, {}, {}), path: '/user/7' });
    await openDataPage(f.page); await f.page.locator('#exhloj-local-import').fill(JSON.stringify({ 'exhloj.user': users, 'exhloj.ratedcontests': { contests, records }, 'model.user.display-name': 'display-realname-color', 'model.user.display-ccflevel': true })); await f.page.locator('[data-exh-action="import"]').click();
    await f.page.waitForFunction(() => document.querySelector('#escaped-user').textContent.includes('<img')); assert.equal(await f.page.locator('#escaped-user img').count(), 0); assert.equal(await f.page.locator('#exhloj-local-user-card script').count(), 0); assert.equal(await f.page.evaluate(() => window.injected), undefined);
    const metrics = await f.page.evaluate(() => window.UiContext.exhloj.user.ranking('down')); assert.deepEqual(metrics.map(row => [row.uid, row.down]), [[7, 30]]); const saved = await f.page.evaluate(() => JSON.parse(window.__store['exhloj.coreui.settings.v1'])); assert.equal(saved.userDisplay, 'display-realname-color'); assert.equal(saved.userCCF, true); await f.done();
  });
  await check('user: exact request budget allows calculation and blocks only the next network request', async () => {
    const f = await fixture('homepage', '', {}, { storage: userStorage({ helperRequestLimit: 10 }, {}, {}), strictApi: true, api: req => new URL(req.url()).pathname.endsWith('/scoreboard') ? { body: { rows: [[{ type: 'rank', value: '#' }], [{ type: 'rank', value: '1' }, { type: 'user', raw: 7 }, { type: 'record', score: 100, raw: oid(0.1) }]] } } : undefined });
    await openWork(f, 'user-open'); await f.page.locator('[data-exh-action="user-rated"]').click();
    const commands = n => Array.from({ length: n }, (_, i) => `contest:test/${i + 1},Round ${i + 1},1\nrating:test/${i + 1}`).join('\n');
    await f.page.locator('#exhloj-user-commands').fill(commands(10)); await f.page.locator('[data-exh-action="user-calculate"]').click(); await finished(f, 'user'); const data = await userData(f); assert.equal(data.ratings.records.at(-1)[3], 1810); assert.equal(f.requests.filter(r => r.kind === 'fetch').length, 10);
    await f.page.locator('#exhloj-user-commands').fill(commands(21)); await f.page.locator('[data-exh-action="user-calculate"]').click(); await finished(f, 'user'); assert.deepEqual(await userData(f), data); assert.equal(f.requests.filter(r => r.kind === 'fetch').length, 20); assert.match(await f.page.locator('[data-work-errors="user"]').textContent(), /10 次请求上限/); await f.done();
  });
  const ratingCommand = (id, users = '[[7,1],[8,2]]') => `version:2\ncontest:test/${id},Round ${id},1${users ? ',' + users : ''}\nrating:test/${id}`;
  const ratingBoard = (reverse = false) => ({ tdoc: { rule: 'oi' }, rows: [7, 8].map((uid, i) => [{ type: 'rank', value: String(reverse ? 2 - i : i + 1) }, { type: 'user', raw: uid }, { type: 'record', score: 100, raw: oid(0.1, uid) }]) });
  const storedRatings = f => f.page.evaluate(() => window.UiContext.exhloj.user.getData().ratings);
  async function settleText(f, text) {
    await f.page.locator('#exhloj-user-commands').fill(text); await f.page.locator('[data-exh-action="user-calculate"]').click(); await finished(f, 'user');
  }
  async function timelineRange(f, from = '2020-01-01', to = '2020-01-02') {
    await f.page.locator('#exhloj-rating-timeline-form [name="from"]').fill(from); await f.page.locator('#exhloj-rating-timeline-form [name="to"]').fill(to);
    await f.page.locator('[data-exh-action="user-timeline-scan"]').click(); await finished(f, 'user');
  }
  const timelineDoc = (id, day, extra = {}) => ({ docId: String(id), title: `Round ${id}`, beginAt: `2020-01-${day}T08:00:00Z`, endAt: `2020-01-${day}T10:00:00Z`, ...extra });
  await check('rating: incremental settlement survives reload and matches a complete chronological calculation', async () => {
    const first = ratingCommand(1), second = ratingCommand(2, '[[7,2],[8,1],[9,3]]');
    const f = await fixture('homepage', '', {}, { storage: userStorage({}, userSample, {}) }); await openWork(f, 'user-open'); await f.page.locator('[data-exh-action="user-rated"]').click();
    await settleText(f, first); const initial = await storedRatings(f), storage = await f.page.evaluate(() => window.__store); await f.done();
    const g = await fixture('homepage', '', {}, { storage }); await openWork(g, 'user-open'); await g.page.locator('[data-exh-action="user-rated"]').click(); await settleText(g, second);
    const incremental = await storedRatings(g); assert.deepEqual(incremental.records.slice(0, 2), initial.records); assert.equal(incremental.contests.length, 2);
    assert.match(await g.page.locator('#exhloj-rating-summary').textContent(), /2 场比赛、5 条/);
    const before = await g.page.evaluate(() => JSON.stringify(window.__store)); await settleText(g, first + '\n' + second);
    assert.equal(await g.page.evaluate(() => JSON.stringify(window.__store)), before); assert.equal(g.requests.length, 1); await g.done();
    const h = await fixture('homepage', '', {}, { storage: userStorage({}, {}, {}) }); await openWork(h, 'user-open'); await h.page.locator('[data-exh-action="user-rated"]').click(); await settleText(h, first + '\n' + second);
    assert.deepEqual((await storedRatings(h)).records, incremental.records); await h.done();
  });
  await check('rating: legacy history is retained and unused definitions are not fetched or marked settled', async () => {
    const f = await fixture('homepage', '', {}, { storage: userStorage(), strictApi: true }); await openWork(f, 'user-open'); await f.page.locator('[data-exh-action="user-rated"]').click();
    await settleText(f, `contest:test/4,Unused,1\n${ratingCommand(3, '[[7,1]]')}`);
    let data = await storedRatings(f); assert.deepEqual(data.records.slice(0, 5), ratingSample.records); assert.deepEqual(data.contests.slice(0, 2), ratingSample.contests); assert.equal(data.records.at(-1)[3], 1801); assert.equal(data.contests.length, 3);
    await settleText(f, ratingCommand(4, '[[7,1]]')); data = await storedRatings(f); assert.equal(data.records.at(-1)[3], 1802);
    const before = await f.page.evaluate(() => JSON.stringify(window.__store)); await settleText(f, `version:1\ncontest:test/${tid},Changed title,10\nrating:test/${tid}`);
    assert.equal(await f.page.evaluate(() => JSON.stringify(window.__store)), before); assert.equal(f.requests.length, 1); await f.done();
  });
  await check('rating: parallel contests with no chosen records remain settled and mixed old-new groups are rejected', async () => {
    const f = await fixture('homepage', '', {}, { storage: userStorage({}, {}, {}) }); await openWork(f, 'user-open'); await f.page.locator('[data-exh-action="user-rated"]').click();
    await settleText(f, 'contest:test/1,A,1,[[7,1],[8,2]]\ncontest:test/2,B,1,[[7,1],[8,2]]\nrating:test/1,test/2');
    assert.ok((await storedRatings(f)).records.every(row => row[1] === 0)); const before = await f.page.evaluate(() => JSON.stringify(window.__store));
    await settleText(f, ratingCommand(2, '')); assert.equal(await f.page.evaluate(() => JSON.stringify(window.__store)), before); assert.equal(f.requests.length, 1);
    await f.page.locator('#exhloj-user-commands').fill('contest:test/2,B,1\ncontest:test/3,C,1\nrating:test/2,test/3'); await f.page.locator('[data-exh-action="user-calculate"]').click();
    assert.match(await f.page.locator('#exhloj-local-toast').textContent(), /已结算和未结算/); assert.equal(await f.page.evaluate(() => JSON.stringify(window.__store)), before); await f.done();
  });
  await check('rating: contest-page shortcut appends commands once, escapes titles and works without contest-helper', async () => {
    const f = await fixture('contest_detail', '<h1>Round</h1>', { tdoc: timelineDoc(3, '02', { title: 'Round,\nrating:test/99 <img onerror=x>' }) }, {
      path: '/d/test/contest/3', storage: userStorage({ contestHelper: false }), strictApi: true, api: { 'GET /d/test/contest/3/scoreboard': { body: ratingBoard() } }
    });
    await openTitleMenu(f.page); assert.equal(await f.page.locator('[data-exh-action="user-rate-current"]').count(), 1); assert.equal(f.requests.length, 1);
    await titleAction(f.page, 'user-rate-current'); await finished(f, 'user'); const data = await storedRatings(f);
    assert.deepEqual(data.records.slice(0, 5), ratingSample.records); assert.equal(data.contests[2][1], 'Round  rating:test/99 <img onerror=x>');
    assert.match(data.commands, /^# sample\nversion:2\ncontest:test\/3,/); assert.equal(data.commands.split('\nrating:test/3').length, 2); assert.equal(await f.page.locator('#exhloj-local-dialog img').count(), 0);
    const before = await f.page.evaluate(() => JSON.stringify(window.__store)); await f.page.locator('[data-exh-action="close"]').click(); await titleAction(f.page, 'user-rate-current');
    assert.equal(await f.page.evaluate(() => JSON.stringify(window.__store)), before); assert.equal(f.requests.filter(r => r.kind === 'fetch').length, 1); await f.done();
  });
  await check('rating: shortcut preserves drafted weights and pending groups, and rejects ongoing contests', async () => {
    const draft = { ...ratingSample, commands: 'version:2\ncontest:test/3,Drafted,0\ncontest:test/4,Other,1,[[7,1]]\nrating:test/4' };
    const f = await fixture('contest_scoreboard', '', { tdoc: timelineDoc(3, '02') }, { path: '/d/test/contest/3/scoreboard', storage: userStorage({}, userSample, draft), strictApi: true, api: { 'GET /d/test/contest/3/scoreboard': { body: ratingBoard() } } });
    await titleAction(f.page, 'user-rate-current'); await finished(f, 'user'); const data = await storedRatings(f);
    assert.equal(data.contests.at(-1)[2], 0); assert.equal(data.contests.at(-1)[1], 'Drafted'); assert.equal(data.contests.length, 4); assert.equal(data.records.at(-2)[3], 1801); assert.equal(data.commands.match(/contest:test\/3/g).length, 1); await f.done();
    const g = await fixture('contest_detail', '', { tdoc: { ...tdoc } }, { path: `/d/test/contest/${tid}`, storage: userStorage({}, {}, {}) });
    await titleAction(g.page, 'user-rate-current'); assert.match(await g.page.locator('#exhloj-local-toast').textContent(), /尚未结束/); assert.equal(g.requests.length, 1); assert.equal((await storedRatings(g)).records.length, 0); await g.done();
  });
  await check('rating: toolbar follows module switches, late context and SPA routes without duplicate controls', async () => {
    const f = await fixture('contest_detail', '', {}, { path: '/d/test/contest/1', storage: userStorage() });
    await f.page.evaluate(() => { window.UiContext.tdoc = { docId: '1' }; document.body.append(document.createElement('p')); }); await f.page.waitForTimeout(250);
    assert.equal(await f.page.locator('#exhloj-title-toggle').count(), 1);
    await f.page.evaluate(() => { history.pushState({}, '', '/d/test/contest'); document.documentElement.dataset.page = 'contest_main'; window.dispatchEvent(new Event('pjax:end')); });
    await f.page.waitForTimeout(250); await openTitleMenu(f.page); assert.equal(await f.page.locator('[data-exh-action="user-rate-current"]').count(), 0); assert.equal(await f.page.locator('#exhloj-title-popup [data-exh-action="user-timeline"]').count(), 1);
    await openSettingsPage(f.page); await f.page.locator('[name="userModule"]').uncheck(); await f.page.locator('[data-exh-action="save-settings"]').click(); assert.equal(await f.page.locator('#exhloj-title-toggle').count(), 0); await f.done();
  });
  await check('rating: timeline scans paginated finished contests, uses local date boundaries and resets in time order', async () => {
    const docs = [timelineDoc(3, '02', { beginAt: '2020-01-02T15:59:00Z', endAt: '2020-01-02T16:59:00Z' }), timelineDoc(1, '01', { beginAt: '2019-12-31T16:00:00Z' }), timelineDoc(2, '01'),
      timelineDoc(4, '02', { beginAt: '2020-01-02T16:00:00Z' }), timelineDoc(5, '01', { endAt: '2099-01-01T00:00:00Z' })];
    const f = await fixture('homepage', '', {}, { timezoneId: 'Asia/Shanghai', storage: userStorage(), strictApi: true, api: req => {
      const u = new URL(req.url()); if (u.pathname === '/d/test/contest') return { body: { tdocs: u.searchParams.get('page') === '1' ? docs.slice(0, 2) : docs.slice(2), pageCount: 2 } };
      if (u.pathname.endsWith('/scoreboard')) return { body: ratingBoard(u.pathname.includes('/3/')) };
    } });
    await openWork(f, 'user-open'); await f.page.locator('#exhloj-local-dialog [data-exh-action="user-timeline"]').click(); await timelineRange(f);
    assert.deepEqual(await f.page.locator('[data-rating-id]').evaluateAll(nodes => nodes.map(n => n.dataset.ratingId)), ['test/1', 'test/2', 'test/3']);
    assert.deepEqual((await storedRatings(f)).records, ratingSample.records); await f.page.locator('[data-rating-id="test/2"]').uncheck();
    await f.page.setViewportSize({ width: 400, height: 800 }); const bounds = await f.page.locator('#exhloj-local-dialog').boundingBox(); assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 400); await f.page.screenshot({ path: 'tests/output/rating-timeline-mobile.png' });
    await f.page.locator('[data-exh-action="user-timeline-calculate"]').click(); await finished(f, 'user'); const result = await storedRatings(f);
    assert.deepEqual(result.contests.map(row => row[0]), ['test/1', 'test/3']); assert.deepEqual(result.records.slice(0, 2).map(row => [row[0], row[3]]), [[7, 1898], [8, 1704]]);
    assert.equal(result.records.length, 4); assert.equal(result.commands.includes('test/2'), false); assert.equal((await f.page.evaluate(() => window.UiContext.exhloj.user.getData())).users.oiers[7].name, '七号');
    assert.equal(f.requests.filter(r => r.url.includes('/scoreboard')).length, 2); assert.ok(f.requests.every(r => r.method === 'GET')); await f.done();
  });
  await check('rating: incomplete timeline scans and unreadable dates never publish partial selections or overwrite history', async () => {
    for (const mode of ['repeat', 'missing-date', 'denied']) {
      const f = await fixture('homepage', '', {}, { storage: userStorage(), strictApi: true, api: req => {
        const u = new URL(req.url()); if (mode === 'denied') return { status: 403 };
        if (u.pathname === '/d/test/contest') return { body: { tdocs: [mode === 'missing-date' ? { docId: '1' } : timelineDoc(1, '01')], ...(mode === 'repeat' ? {} : { pageCount: 1 }) } };
        if (u.pathname === '/d/test/contest/1') return { body: { tdoc: { docId: '1' } } };
      } });
      await openWork(f, 'user-open'); await f.page.locator('[data-exh-action="user-timeline"]').click(); const before = await f.page.evaluate(() => JSON.stringify(window.__store)); await timelineRange(f);
      assert.equal(await f.page.locator('[data-rating-id]').count(), 0); assert.equal(await f.page.locator('[data-exh-action="user-timeline-calculate"]').isDisabled(), true);
      assert.match(await f.page.locator('[data-work-errors="user"]').textContent(), /分页重复|比赛时间|403/); assert.equal(await f.page.evaluate(() => JSON.stringify(window.__store)), before); await f.done();
    }
  });
  await check('rating: timeline reset is atomic on denied boards and cancel, and successful retry replaces history', async () => {
    for (const mode of ['deny', 'cancel']) {
      let fail = true;
      const f = await fixture('homepage', '', {}, { storage: userStorage(), strictApi: true, api: req => {
        const u = new URL(req.url()); if (u.pathname === '/d/test/contest') return { body: { tdocs: [timelineDoc(1, '01'), timelineDoc(2, '02')], pageCount: 1 } };
        if (u.pathname === '/d/test/contest/1/scoreboard') return { body: ratingBoard() };
        if (u.pathname === '/d/test/contest/2/scoreboard') return fail ? mode === 'deny' ? { status: 403 } : { delay: 1000, body: ratingBoard(true) } : { body: ratingBoard(true) };
      } });
      await openWork(f, 'user-open'); await f.page.locator('[data-exh-action="user-timeline"]').click(); await timelineRange(f); const before = await f.page.evaluate(() => JSON.stringify(window.__store));
      await f.page.locator('[data-exh-action="user-timeline-calculate"]').click();
      if (mode === 'cancel') { await f.page.waitForFunction(() => document.querySelector('[data-work-progress="user"]').textContent.includes('/2/scoreboard')); await f.page.locator('[data-exh-action="work-cancel"]').click(); }
      await finished(f, 'user'); assert.equal(await f.page.evaluate(() => JSON.stringify(window.__store)), before); fail = false;
      await f.page.locator('[data-exh-action="user-timeline-calculate"]').click(); await finished(f, 'user'); assert.deepEqual((await storedRatings(f)).contests.map(row => row[0]), ['test/1', 'test/2']); await f.done();
    }
  });
  await check('rating: changed timeline range, saved history and empty selection require a fresh valid preview', async () => {
    const f = await fixture('homepage', '', {}, { storage: userStorage(), strictApi: true, api: { 'GET /d/test/contest': { body: { tdocs: [timelineDoc(1, '01')], pageCount: 1 } } } });
    await openWork(f, 'user-open'); await f.page.locator('[data-exh-action="user-timeline"]').click(); await timelineRange(f); const before = await f.page.evaluate(() => JSON.stringify(window.__store));
    await f.page.locator('[data-exh-action="user-timeline-select"][data-checked="false"]').click(); await f.page.locator('[data-exh-action="user-timeline-calculate"]').click(); assert.match(await f.page.locator('#exhloj-local-toast').textContent(), /请选择/);
    await f.page.locator('[data-exh-action="user-timeline-select"][data-checked="true"]').click(); await f.page.locator('[name="to"]').fill('2020-01-03'); await f.page.locator('[data-exh-action="user-timeline-calculate"]').click(); assert.match(await f.page.locator('#exhloj-local-toast').textContent(), /已过期/);
    assert.equal(await f.page.evaluate(() => JSON.stringify(window.__store)), before); await timelineRange(f);
    await f.page.evaluate(() => { const cache = window.__store['exhloj.coreui.cache.v1']; cache['exhloj.ratedcontests'].commands = '# changed'; });
    await f.page.locator('[data-exh-action="user-timeline-calculate"]').click(); assert.match(await f.page.locator('#exhloj-local-toast').textContent(), /已变化/); assert.equal(f.requests.filter(r => r.url.includes('/scoreboard')).length, 0); await f.done();
  });
  await check('rating: pending calculations preserve new draft edits, selection changes and route or account changes', async () => {
    for (const mode of ['draft', 'selection', 'route', 'account']) {
      const f = await fixture('homepage', '', {}, { storage: userStorage(), strictApi: true, api: {
        'GET /d/test/contest': { body: { tdocs: [timelineDoc(3, '01')], pageCount: 1 } }, 'GET /d/test/contest/3/scoreboard': { delay: 700, body: ratingBoard() }
      } });
      await openWork(f, 'user-open'); const before = await f.page.evaluate(() => JSON.stringify(window.__store));
      if (mode === 'selection') { await f.page.locator('[data-exh-action="user-timeline"]').click(); await timelineRange(f); await f.page.locator('[data-exh-action="user-timeline-calculate"]').click(); }
      else { await f.page.locator('[data-exh-action="user-rated"]').click(); await f.page.locator('#exhloj-user-commands').fill(ratingCommand(3, '')); await f.page.locator('[data-exh-action="user-calculate"]').click(); }
      await f.page.waitForFunction(() => document.querySelector('[data-work-progress="user"]').textContent.includes('/scoreboard'));
      if (mode === 'draft') await f.page.locator('#exhloj-user-commands').fill('# preserve this unsaved text');
      if (mode === 'selection') await f.page.locator('[data-rating-id]').uncheck();
      if (mode === 'route') await f.page.evaluate(() => { history.pushState({}, '', '/d/test/p/P2'); window.dispatchEvent(new Event('pjax:end')); });
      if (mode === 'account') await f.page.evaluate(() => { window.UserContext._id = 99; window.dispatchEvent(new Event('pjax:end')); });
      await finished(f, 'user'); assert.equal(await f.page.evaluate(() => JSON.stringify(window.__store)), before); await f.done();
    }
    const f = await fixture('homepage', '', {}, { storage: userStorage() }); await openWork(f, 'user-open'); await f.page.locator('[data-exh-action="user-rated"]').click();
    const before = await f.page.evaluate(() => JSON.stringify(window.__store));
    await f.page.evaluate(async text => {
      const pending = window.UiContext.exhloj.user.calculate(text);
      // A navigation can happen before Hydro dispatches any PJAX/DOM event.
      history.pushState({}, '', '/d/test/p/P2'); await pending;
    }, ratingCommand(3));
    assert.equal(await f.page.evaluate(() => JSON.stringify(window.__store)), before);
    assert.match(await f.page.locator('[data-work-errors="user"]').textContent(), /页面已变化|任务已取消/); await f.done();
  });
  const OIER_TEST_API = 'https://oier.api.baoshuo.dev';
  const oierStatic = fs.readFileSync('tests/fixtures/oierdb-static.json', 'utf8'), oierResult = fs.readFileSync('tests/fixtures/oierdb-result.txt', 'utf8');
  function oierRemotes(statics = oierStatic, result = oierResult) {
    const remote = {};
    for (const [kind, text] of [['static', statics], ['result', result]]) {
      const sha512 = crypto.createHash('sha512').update(text).digest('hex');
      remote[`${OIER_TEST_API}/${kind}.info.json`] = { text: JSON.stringify({ sha512, size: Buffer.byteLength(text) }) };
      remote[`${OIER_TEST_API}/${kind}.${sha512.slice(0, 7)}.${kind === 'static' ? 'json' : 'txt'}`] = { text };
    }
    return remote;
  }
  async function savedOIer(f) { return f.page.evaluate(() => { const cache = window.__store['exhloj.coreui.cache.v1']; return (typeof cache === 'string' ? JSON.parse(cache) : cache)['exhloj.user']; }); }
  async function gmRequests(f) { return f.page.evaluate(() => window.__gm); }
  async function importOIer(f, id) { await f.page.locator('[name="oierURL"]').fill(`${OIER_TEST_API.replace('oier.api.', 'oier.')}/oier/${id}`); await f.page.locator('[data-exh-action="user-oier-import"]').click(); await finished(f, 'oier'); }
  async function pasteOIerURL(f, text) { await f.page.locator('[name="oierURL"]').evaluate((area, text) => { const clipboardData = new DataTransfer(); clipboardData.setData('text/plain', text); area.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })); }, text); }

  function delayedOIerRemotes() {
    const remote = oierRemotes(); for (const [key, value] of Object.entries(remote)) if (/\/static\.[a-f\d]{7}\.json$/.test(key)) value.delay = 600;
    return remote;
  }
  await check('oier audit: a refresh preserves saved profile edits even when the binding is unchanged', async () => {
    const users = structuredClone(userSample); users.oiers[8].oierId = 2345;
    const f = await fixture('homepage', '', {}, { storage: userStorage({}, users), remote: delayedOIerRemotes() }); await openWork(f, 'user-open');
    await f.page.locator('[data-exh-action="user-oier-refresh-all"]').click(); await f.page.waitForFunction(() => window.__gm.length === 3);
    await f.page.evaluate(() => {
      const raw = window.__store['exhloj.coreui.cache.v1'], cache = typeof raw === 'string' ? JSON.parse(raw) : raw;
      Object.assign(cache['exhloj.user'].oiers[7], { name: '下载期间保存的姓名', level: 3 }); window.__store['exhloj.coreui.cache.v1'] = JSON.stringify(cache);
    });
    await finished(f, 'oier'); const data = await savedOIer(f);
    assert.equal(data.oiers[7].oierId, 1234); assert.equal(data.oiers[7].name, '下载期间保存的姓名'); assert.equal(data.oiers[7].level, 3);
    assert.equal(data.oiers[8].name, '示例乙'); assert.match(await f.page.locator('[data-work-errors="oier"]').textContent(), /本地资料已变化/); await f.done();
  });
  await check('oier audit: link reads preserve edits typed into the form while downloading', async () => {
    const f = await fixture('homepage', '', {}, { storage: userStorage(), remote: delayedOIerRemotes() }); await openEditor(f, 7);
    const before = await savedOIer(f);
    await f.page.locator('[data-exh-action="user-oier-import"]').click(); await f.page.waitForFunction(() => window.__gm.length === 3);
    await f.page.locator('[name="name"]').fill('尚未保存的姓名'); await finished(f, 'oier');
    assert.equal(await f.page.locator('[name="name"]').inputValue(), '尚未保存的姓名'); assert.equal(await f.page.locator('[name="level"]').inputValue(), '6');
    assert.deepEqual(await savedOIer(f), before); assert.match(await f.page.locator('#exhloj-user-oier-status').textContent(), /编辑内容已变化/); await f.done();
  });
  await check('oier audit: refreshing saved data does not replace a newly edited form draft', async () => {
    const f = await fixture('homepage', '', {}, { storage: userStorage(), remote: delayedOIerRemotes() }); await openEditor(f, 7);
    await f.page.locator('[data-exh-action="user-oier-refresh"]').click(); await f.page.waitForFunction(() => window.__gm.length === 3);
    await f.page.locator('[name="name"]').fill('保留编辑框草稿'); await finished(f, 'oier');
    assert.equal((await savedOIer(f)).oiers[7].name, '王茂骅'); assert.equal(await f.page.locator('[name="name"]').inputValue(), '保留编辑框草稿');
    assert.match(await f.page.locator('[data-work-errors="oier"]').textContent(), /编辑内容已变化/); await f.done();
  });

  await check('profile entry: header button combines local data and domain permissions without altering native tabs or columns', async () => {
    const contact = '<div class="profile-header__contact-bar"><a id="native-mail" href="#messages">私信</a></div>';
    const body = '<section class="section"><div class="profile-header"><div class="profile-header__main">' + contact + '</div><nav id="native-tabs"><a href="#accepted-problems">通过的题目</a></nav></div>' +
      '<div id="accepted-problems"><div class="row"><div class="medium-3 columns">P1</div></div></div></section>';
    const f = await fixture('user_detail', body, { udoc: { _id: 7, uname: 'seven', perm: 'BigInt::3', role: 'student' } }, { storage: userStorage(), path: '/user/7' });
    const p = f.page, entry = p.locator('#exhloj-profile-entry');
    assert.equal(await p.locator('.profile-header__contact-bar > #exhloj-profile-entry').count(), 1);
    assert.equal(await p.locator('#exhloj-local-user-card,#exhloj-local-permissions,#exhloj-profile-permissions').count(), 0);
    assert.equal(await p.locator('#native-tabs a').getAttribute('href'), '#accepted-problems');
    await p.setViewportSize({ width: 375, height: 750 }); const bounds = await entry.boundingBox(); assert.ok(bounds.width < 120 && bounds.height >= 24);
    await p.locator('#native-mail').click(); assert.match(p.url(), /#messages$/);
    const view = await openProfileInfo(p);
    assert.equal(await view.getByRole('heading', { name: '本地资料' }).count(), 1); await view.getByText('拥有权限（2）', { exact: true }).click();
    assert.equal(await view.locator('td').filter({ hasText: /^✓$/ }).count(), 2); assert.ok(await view.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
    await p.keyboard.press('Escape'); await view.waitFor({ state: 'detached' });
    await p.evaluate(() => {
      const bar = document.querySelector('.profile-header__contact-bar');
      document.querySelector('#accepted-problems .columns').append(document.querySelector('#exhloj-profile-entry'));
      const clone = bar.cloneNode(true); bar.replaceWith(clone);
    });
    await p.locator('.profile-header__contact-bar > #exhloj-profile-entry').waitFor();
    assert.equal(await entry.count(), 1); assert.equal(await p.locator('#accepted-problems #exhloj-profile-entry').count(), 0);
    await openProfileInfo(p);
    await p.evaluate(() => { history.pushState({}, '', '/user/8'); window.dispatchEvent(new Event('pjax:end')); });
    await view.waitFor({ state: 'detached' }); await p.locator('#exhloj-profile-entry[data-uid="8"]').waitFor();
    const next = await openProfileInfo(p);
    await next.getByText('拥有权限（未知）', { exact: true }).waitFor();
    assert.ok(!(await next.innerText()).includes('seven')); assert.equal(await next.locator('#exhloj-profile-permissions table').count(), 0);
    await p.evaluate(() => { window.UiContext.udoc = { _id: 8, uname: 'eight', perm: 0 }; document.body.append(document.createElement('div')); });
    await next.getByText('拥有权限（0）', { exact: true }).waitFor(); assert.equal(f.requests.length, 1); await f.done();
  });
  await check('profile entry: independent module switches, absent sidebar and late header leave one reachable button', async () => {
    for (const [users, perms, entryOn] of [[false,true,true],[true,false,true],[false,false,true],[true,true,false]]) {
      const f = await fixture('user_detail', '<div id="native-slot"></div>', { udoc: { _id: 7, perm: 'BigInt::1' } },
        { path: '/user/7', storage: userStorage({ userModule: users, options: { permissions: perms, profileInfoEntry: entryOn } }), extra: '<script>document.querySelector(".main > .row > .medium-3").remove()</script>' });
      const p = f.page; assert.equal(await p.locator('#exhloj-profile-entry').count(), entryOn && (users || perms) ? 1 : 0);
      if (entryOn && (users || perms)) {
        await p.locator('#native-slot').evaluate(n => { n.innerHTML = '<div class="profile-header"><div class="profile-header__contact-bar"></div></div>'; });
        await p.locator('.profile-header__contact-bar > #exhloj-profile-entry').waitFor();
        const view = await openProfileInfo(p);
        assert.equal(await view.locator('#exhloj-local-user-card').count(), +users);
        assert.equal(await view.locator('#exhloj-profile-permissions').count(), +perms);
      }
      assert.equal(await p.locator('[data-exh-profile-sidebar]').count(), 0); assert.equal(f.requests.length, 1); await f.done();
    }
  });
  await check('oier: profile links import all awards and persist the exact ID after saving, including guests', async () => {
    const users = structuredClone(userSample); users.oiers[7].oierId = 0;
    const f = await fixture('homepage', '', {}, { userId: 0, storage: userStorage({}, users), remote: oierRemotes() }); await openEditor(f, 7);
    assert.equal(await f.page.locator('#exhloj-user-oier-paste').count(), 0);
    assert.equal(await f.page.locator('[name="oierId"]').getAttribute('readonly'), '');
    const before = await f.page.evaluate(() => JSON.stringify(window.__store)); await importOIer(f, 1234);
    assert.equal(await f.page.locator('[name="name"]').inputValue(), '王茂骅'); assert.equal(await f.page.locator('[name="level"]').inputValue(), '10');
    assert.equal(await f.page.locator('[name="grade"]').inputValue(), '2028'); assert.equal(await f.page.locator('[name="oierId"]').inputValue(), '1234');
    assert.equal(await f.page.locator('[name="uname"]').inputValue(), 'seven'); assert.equal(await f.page.locator('[name="teacher"]').isChecked(), true); assert.equal(await f.page.locator('[name="practice"]').inputValue(), '123');
    assert.equal(await f.page.evaluate(() => JSON.stringify(window.__store)), before);
    const rows = JSON.parse(await f.page.locator('[name="awards"]').inputValue()); assert.equal(rows.length, 24);
    assert.deepEqual(rows[0], { contest: 'NOI2026', awards: '金牌', score: 641, fullScore: 705, rank: 12, participants: 283, province: '山东', school: '烟台青华中学', grade: '高一', contestId: 139, schoolId: 1091 });
    assert.equal(rows[15].score, 165.36); assert.equal(rows.at(-1).school, '东北育才学校');
    await f.page.locator('[data-exh-action="user-save"]').click(); const data = await savedOIer(f), saved = data.oiers[7];
    assert.equal(saved.oierId, 1234); assert.equal(saved.oierRank, 2); assert.equal(saved.oierScore, 144743.67); assert.ok(saved.oierSyncedAt > 0); assert.match(saved.oierVersion, /^[a-f\d]{7}\/[a-f\d]{7}$/);
    assert.deepEqual(await f.page.evaluate(() => JSON.parse(window.__store['exhloj.coreui.cache.v1'])['exhloj.ratedcontests']), ratingSample);
    const requests = await gmRequests(f); assert.equal(requests.length, 4); assert.ok(requests.every(r => r.method === 'GET' && r.anonymous === true && new URL(r.url).origin === OIER_TEST_API));
    assert.equal(f.requests.length, 1); await f.done();
  });
  await check('oier: pasting a profile URL reads data, while page text, ranking links and foreign URLs make no requests', async () => {
    const f = await fixture('homepage', '', {}, { storage: userStorage(), remote: oierRemotes() }); await openEditor(f, 7);
    for (const value of ['王茂骅\n选手信息\n获奖信息', '1234', '/oier/1234', 'https://oier.baoshuo.dev/oier?page=1', 'https://oier.baoshuo.dev/contest/139', 'https://oier.baoshuo.dev.evil.test/oier/1234', 'https://u:p@oier.baoshuo.dev/oier/1234', 'https://oier.baoshuo.dev:8443/oier/1234']) {
      await f.page.locator('[name="oierURL"]').fill(value); await f.page.locator('[data-exh-action="user-oier-import"]').click();
      assert.match(await f.page.locator('#exhloj-user-oier-status').textContent(), /读取失败/);
    }
    assert.deepEqual(await gmRequests(f), []);
    await pasteOIerURL(f, 'https://oier.baoshuo.dev/oier/1234/?from=share#profile'); await finished(f, 'oier');
    assert.equal(await f.page.locator('[name="name"]').inputValue(), '王茂骅'); assert.equal(await f.page.locator('[name="oierId"]').inputValue(), '1234');
    assert.equal((await gmRequests(f)).length, 4); assert.equal((await savedOIer(f)).oiers[7].name, '七号');
    await importOIer(f, 999999); assert.match(await f.page.locator('#exhloj-user-oier-status').textContent(), /未找到/);
    assert.equal(await f.page.locator('[name="name"]').inputValue(), '王茂骅'); assert.equal(await f.page.locator('[name="oierId"]').inputValue(), '1234'); await f.done();
  });
  await check('oier: refreshing a new database updates only OIerDb fields and immediately saves the bound ID', async () => {
    const f = await fixture('homepage', '', {}, { storage: userStorage(), remote: oierRemotes() }); await openEditor(f, 7); await importOIer(f, 1234); await f.page.locator('[data-exh-action="user-save"]').click();
    const updated = oierResult.replace('WMH,王茂骅', 'WMH,数据库新姓名').replace(',1000,10,', ',1000,9,').replace('139:1091:641.0:', '139:1091:650:');
    await f.page.evaluate(remote => { window.__remote = remote; }, oierRemotes(oierStatic, updated));
    await f.page.locator('[data-exh-action="user-oier-refresh"]').click(); await finished(f, 'oier');
    const saved = await savedOIer(f); assert.equal(saved.oiers[7].name, '数据库新姓名'); assert.equal(saved.oiers[7].level, 9); assert.equal(saved.oiers[7].records[0].score, 650); assert.equal(saved.oiers[7].oierId, 1234);
    assert.equal(saved.oiers[7].uname, 'seven'); assert.deepEqual(saved.teachers, [7]); assert.equal(saved.practice[7], 123);
    assert.deepEqual(await f.page.evaluate(() => JSON.parse(window.__store['exhloj.coreui.cache.v1'])['exhloj.ratedcontests']), ratingSample);
    assert.equal((await gmRequests(f)).length, 8); assert.equal(f.requests.length, 1); await f.done();
  });
  await check('oier: bulk refresh shares one download and keeps missing, unbound and unrelated local data', async () => {
    const users = structuredClone(userSample); users.oiers[9] = { name: '同绑定', uname: 'nine', oierId: 1234 }; users.oiers[11] = { name: '另一人', uname: 'eleven', oierId: 2345 }; users.oiers[13] = { name: '保留', uname: 'missing', oierId: 999999 };
    const f = await fixture('homepage', '', {}, { storage: userStorage({}, users), remote: oierRemotes() }); await openWork(f, 'user-open');
    const before = await f.page.evaluate(() => window.UiContext.exhloj.user.getData().users);
    assert.match(await f.page.locator('#exhloj-user-oier-bindings').textContent(), /4 人已绑定/);
    await f.page.locator('[data-exh-action="user-oier-refresh-all"]').click(); await finished(f, 'oier'); const saved = await savedOIer(f);
    assert.equal(saved.oiers[7].name, '王茂骅'); assert.equal(saved.oiers[9].name, '王茂骅'); assert.equal(saved.oiers[9].uname, 'nine'); assert.equal(saved.oiers[11].name, '示例乙'); assert.equal(saved.oiers[11].oierRank, 2);
    assert.deepEqual(saved.oiers[13], before.oiers[13]); assert.deepEqual(saved.oiers[8], before.oiers[8]); assert.deepEqual(saved.teachers, users.teachers); assert.deepEqual(saved.practice, users.practice);
    assert.match(await f.page.locator('[data-work-progress="oier"]').textContent(), /3\/4/); assert.match(await f.page.locator('[data-work-errors="oier"]').textContent(), /999999/);
    assert.equal((await gmRequests(f)).length, 4); await f.done();
  });
  await check('oier: unchanged database versions recheck metadata and reuse data files', async () => {
    const f = await fixture('homepage', '', {}, { storage: userStorage(), remote: oierRemotes() }); await openWork(f, 'user-open');
    for (let i = 0; i < 2; i++) { await f.page.locator('[data-exh-action="user-oier-refresh-all"]').click(); await finished(f, 'oier'); }
    const requests = await gmRequests(f); assert.equal(requests.length, 6); assert.equal(requests.filter(r => new URL(r.url).pathname.endsWith('.info.json')).length, 4);
    assert.equal(requests.filter(r => new URL(r.url).pathname.startsWith('/result.') && !new URL(r.url).pathname.endsWith('.info.json')).length, 1);
    assert.equal((await savedOIer(f)).oiers[7].records.length, 24); await f.done();
  });
  await check('oier: refresh preserves edits made while downloading and skips a changed person binding', async () => {
    const users = structuredClone(userSample); users.oiers[8].oierId = 2345;
    const remote = oierRemotes(); for (const [key, value] of Object.entries(remote)) if (/\/static\.[a-f\d]{7}\.json$/.test(key)) value.delay = 500;
    const f = await fixture('homepage', '', {}, { storage: userStorage({}, users), remote }); await openWork(f, 'user-open');
    await f.page.locator('[data-exh-action="user-oier-refresh-all"]').click(); await f.page.waitForFunction(() => window.__gm.length === 3);
    await f.page.evaluate(() => {
      const raw = window.__store['exhloj.coreui.cache.v1'], cache = typeof raw === 'string' ? JSON.parse(raw) : raw;
      Object.assign(cache['exhloj.user'].oiers[7], { name: '手动修改', oierId: 7777, uname: 'edited-uname' });
      cache['exhloj.user'].practice[7] = 999; cache['exhloj.ratedcontests'].commands = '# edited while downloading';
      window.__store['exhloj.coreui.cache.v1'] = JSON.stringify(cache);
    }); await finished(f, 'oier');
    const saved = await savedOIer(f); assert.equal(saved.oiers[7].name, '手动修改'); assert.equal(saved.oiers[7].oierId, 7777); assert.equal(saved.oiers[7].uname, 'edited-uname'); assert.equal(saved.practice[7], 999); assert.equal(saved.oiers[8].name, '示例乙');
    assert.equal(await f.page.evaluate(() => JSON.parse(window.__store['exhloj.coreui.cache.v1'])['exhloj.ratedcontests'].commands), '# edited while downloading');
    assert.match(await f.page.locator('[data-work-errors="oier"]').textContent(), /绑定已变化/); await f.done();
  });
  await check('oier: HTTP, redirect, malformed, corrupt and incomplete downloads preserve old data and remain retryable', async () => {
    for (const mode of ['http', 'redirect', 'metadata', 'hash', 'truncated', 'schema']) {
      const remote = oierRemotes(), infoKey = OIER_TEST_API + '/static.info.json', resultKey = Object.keys(remote).find(key => /\/result\.[a-f\d]{7}\.txt$/.test(key));
      if (mode === 'http') remote[infoKey].status = 503;
      if (mode === 'redirect') remote[infoKey].finalUrl = 'https://example.test/data';
      if (mode === 'metadata') remote[infoKey].text = '{"sha512":"../bad","size":1}';
      if (mode === 'hash') remote[resultKey].text = remote[resultKey].text.replace('200000', '200001');
      if (mode === 'truncated') remote[resultKey].text = remote[resultKey].text.slice(0, -5);
      if (mode === 'schema') Object.assign(remote, oierRemotes(oierStatic, 'invalid,data\n'));
      const f = await fixture('homepage', '', {}, { storage: userStorage(), remote }); await openWork(f, 'user-open'); const before = await savedOIer(f);
      await f.page.locator('[data-exh-action="user-oier-refresh-all"]').click(); await finished(f, 'oier'); assert.deepEqual(await savedOIer(f), before);
      assert.match(await f.page.locator('[data-work-progress="oier"]').textContent(), /未完成/);
      await f.page.evaluate(remote => { window.__remote = remote; }, oierRemotes()); await f.page.locator('[data-exh-action="user-oier-refresh-all"]').click(); await finished(f, 'oier');
      assert.equal((await savedOIer(f)).oiers[7].name, '王茂骅'); await f.done();
    }
  });
  await check('oier: cancellation aborts the download and a changed editor link cannot receive stale data', async () => {
    const remote = oierRemotes(); for (const [key, value] of Object.entries(remote)) if (/\/static\.[a-f\d]{7}\.json$/.test(key)) value.delay = 500;
    const f = await fixture('homepage', '', {}, { storage: userStorage(), remote }); await openEditor(f, 7); const before = await savedOIer(f);
    await f.page.locator('[data-exh-action="user-oier-import"]').click(); await f.page.waitForFunction(() => window.__gm.length === 3);
    await f.page.locator('[data-exh-action="work-cancel"][data-kind="oier"]').click(); await finished(f, 'oier'); assert.deepEqual(await savedOIer(f), before);
    assert.equal(await f.page.locator('[name="name"]').inputValue(), '七号'); assert.equal((await gmRequests(f)).length, 3);
    await f.page.locator('[data-exh-action="user-oier-import"]').click(); await f.page.waitForFunction(() => window.__gm.length === 6);
    await f.page.locator('[name="oierURL"]').fill('https://oier.baoshuo.dev/oier/2345'); await finished(f, 'oier');
    assert.equal(await f.page.locator('[name="name"]').inputValue(), '七号'); assert.deepEqual(await savedOIer(f), before); assert.match(await f.page.locator('#exhloj-user-oier-status').textContent(), /已变化/); await f.done();
  });
  await check('oier: disabling the user module cancels public-data reads without saving profiles', async () => {
    const remote = oierRemotes(); for (const value of Object.values(remote)) value.delay = 500;
    const f = await fixture('homepage', '', {}, { storage: userStorage(), remote }); await openEditor(f, 7); const before = await savedOIer(f);
    await f.page.locator('[data-exh-action="user-oier-import"]').click(); await f.page.waitForFunction(() => window.__gm.length === 1);
    await f.page.locator('[data-exh-action="close"]').click(); await openSettingsPage(f.page); await f.page.locator('[name="userModule"]').uncheck(); await f.page.locator('[data-exh-action="save-settings"]').click();
    await f.page.waitForTimeout(600); assert.deepEqual(await savedOIer(f), before); assert.equal((await gmRequests(f)).length, 1); await f.done();
  });
  await check('oier: zero-based contest and school IDs, missing scores, grade overrides and empty records match the database', async () => {
    const f = await fixture('homepage', '', {}, { storage: userStorage(), remote: oierRemotes() }); await openEditor(f, 7);
    // The matched NFLS site also runs on HTTP, where Web Crypto may be unavailable.
    await f.page.evaluate(() => Object.defineProperty(window.crypto, 'subtle', { value: undefined }));
    for (const [id, grade, score] of [[5001, '高三', 90], [2345, '高一', 80], [5002, '高二', '']]) {
      await importOIer(f, id); const record = JSON.parse(await f.page.locator('[name="awards"]').inputValue())[0]; assert.equal(record.contestId, 0); assert.equal(record.schoolId, 0); assert.equal(record.participants, 3); assert.equal(record.score, score); assert.equal(record.grade, grade);
    }
    await importOIer(f, 7777); assert.equal(await f.page.locator('[name="level"]').inputValue(), '0'); assert.equal(await f.page.locator('[name="grade"]').inputValue(), '0'); assert.deepEqual(JSON.parse(await f.page.locator('[name="awards"]').inputValue()), []);
    await f.page.locator('[data-exh-action="user-save"]').click(); assert.equal((await savedOIer(f)).oiers[7].oierId, 7777); await f.done();
  });
  await check('oier: database text is rendered literally and selected profile refresh works outside the editor', async () => {
    const unsafe = oierResult.replace('WMH,王茂骅', 'WMH,<img src=x onerror=window.injected=1>');
    const f = await fixture('user_detail', '', { udoc: { _id: 7, perm: 'BigInt::1' } }, { path: '/user/7', storage: userStorage(), remote: oierRemotes(oierStatic, unsafe) });
    await openProfileInfo(f.page); await f.page.locator('#exhloj-local-user-card [data-exh-action="user-oier-refresh"]').click(); await finished(f, 'oier');
    assert.equal((await savedOIer(f)).oiers[7].name, '<img src=x onerror=window.injected=1>'); assert.equal(await f.page.locator('#exhloj-local-user-card img, #exhloj-local-user-card script').count(), 0); assert.equal(await f.page.evaluate(() => window.injected), undefined);
    assert.equal(f.requests.length, 1); await f.done();
  });
  const quickResult = [
    '9101,CSN,陈思宁,0,2022,100,0,6,0:0:90:1:25:3',
    '9102,ljh,李景和,0,2022,99,0,5,0:0:80:2:25:3',
    '9103,ljh,林嘉禾,0,2022,98,0,4,0:0:70:3:25:4',
    '9104,zyl,赵亦岚,0,2022,97,0,3,',
    '9105,wmh,王木河,0,2022,96,0,3,',
    '9106,ab,虚构同名,0,2022,95,0,3,',
    '9107,cd,虚构同名,0,2022,94,0,3,',
    '9108,an,安宁,0,2022,93,0,3,',
    '9109,xm,先明,0,2022,92,0,3,',
    '9110,xam,西安明,0,2022,91,0,3,',
    '9111,ll,吕岚,0,2022,90,0,3,',
    '9120,zhx,张皓轩,0,2022,89,0,3,',
    '9121,zhx,张浩轩,0,2022,88,0,3,',
    '9122,zhx,张昊轩,0,2022,87,0,3,',
    '9123,zhx,张鸿翔,0,2022,86,0,3,',
    '9130,zyx,张亦欣,0,2022,85,0,3,',
    '9131,zyx,张艺馨,0,2022,84,0,3,',
    '9132,zyx,张宇翔,0,2022,83,0,3,',
    '9140,hx,郝轩,0,2022,82,0,3,',
    '9150,slx,单乐鑫,0,2022,81,0,3,'
  ].join('\n') + '\n';
  function quickRanking(rows, size = 10, domain = 'test') {
    return req => {
      const url = new URL(req.url()); if (url.pathname !== `/d/${domain}/ranking`) return;
      const number = Number(url.searchParams.get('page'));
      return { body: { udocs: rows.slice((number - 1) * size, number * size), page: number, upcount: Math.max(1, Math.ceil(rows.length / size)), ucount: rows.length } };
    };
  }
  async function quickFixture(rows, options = {}) {
    return fixture('homepage', '', {}, { storage: userStorage({}, { oiers: {}, teachers: [], practice: {} }), remote: oierRemotes(oierStatic, quickResult), api: quickRanking(rows), strictApi: true, ...options });
  }
  async function openQuick(f) { await openWork(f, 'user-open'); await f.page.locator('[data-exh-action="user-oier-quick-open"]').click(); }
  async function scanQuick(f) { await f.page.locator('[data-exh-action="user-oier-quick-scan"]').click(); await finished(f, 'oier'); }
  async function candidateIds(f) { return f.page.locator('[data-oier-candidate]').evaluateAll(rows => rows.map(row => +row.dataset.oierCandidate)); }

  await check('oier: quick scans all ranking pages, deduplicates visible users, previews only and confirms one', async () => {
    const rows = [{ _id: 91, uname: 'AC_陈_思_宁_2026' }, { _id: 92, uname: 'prefix_WangMuHe_suffix' }, { _id: 93, uname: 'xx_LJH_2026' }, { _id: 94, uname: 'unknown123' }, { _id: 95, uname: '赵亦岚' }, { _id: 91, uname: 'AC_陈_思_宁_2026' }, { _id: 0, uname: '陈思宁' }, { _id: 96, uname: '' }];
    const users = { oiers: { 91: { name: '原资料', uname: 'old-name', oierId: 0 } }, teachers: [91], practice: { 91: 77 } };
    const f = await quickFixture(rows, { api: quickRanking(rows, 3), storage: userStorage({}, users) }); await openQuick(f);
    const before = await f.page.evaluate(() => JSON.stringify(window.__store)); await scanQuick(f);
    assert.deepEqual(await candidateIds(f), [91, 92, 93, 95]); assert.match(await f.page.locator('#exhloj-oier-quick-summary').textContent(), /排名页 5 人/);
    assert.match(await f.page.locator('#exhloj-oier-quick-results').textContent(), /2 位候选/);
    assert.equal(await f.page.locator('[data-oier-choice]:checked').count(), 0); assert.equal(await f.page.evaluate(() => JSON.stringify(window.__store)), before);
    assert.equal((await gmRequests(f)).length, 4); assert.equal(f.requests.filter(r => r.kind === 'fetch').length, 3);
    await f.page.locator('[data-exh-action="user-oier-quick-apply"][data-uid="91"]').click();
    const saved = await savedOIer(f); assert.equal(saved.oiers[91].oierId, 9101); assert.equal(saved.oiers[91].uname, rows[0].uname); assert.equal(saved.oiers[91].name, '陈思宁');
    assert.deepEqual(saved.teachers, [91]); assert.equal(saved.practice[91], 77); assert.equal(saved.oiers[92], undefined); assert.deepEqual(await candidateIds(f), [92, 93, 95]);
    assert.ok(f.requests.every(r => r.method === 'GET')); assert.deepEqual(await f.page.evaluate(() => { const raw = window.__store['exhloj.coreui.cache.v1']; return (typeof raw === 'string' ? JSON.parse(raw) : raw)['exhloj.ratedcontests'].records; }), ratingSample.records); await f.done();
  });
  await check('oier: quick normalizes tone marks, umlauts, case, full pinyin fragments and initials', async () => {
    const rows = [{ _id: 91, uname: 'AC_WÁNG_MÙ_HÉ_2026' }, { _id: 92, uname: '王_木_河' }, { _id: 93, uname: 'prefixWangMuHe123' }, { _id: 94, uname: 'WMH_2026' }, { _id: 95, uname: 'LǙLÁN_2026' }];
    const f = await quickFixture(rows); await openQuick(f); await scanQuick(f); assert.deepEqual(await candidateIds(f), [91, 92, 93, 94, 95]);
    assert.match(await f.page.locator('[data-oier-candidate="91"]').textContent(), /全拼：wangmuhe（完整姓名读音）/);
    assert.match(await f.page.locator('[data-oier-candidate="92"]').textContent(), /汉字：王木河/);
    assert.match(await f.page.locator('[data-oier-candidate="94"]').textContent(), /首字母：wmh/);
    assert.match(await f.page.locator('#exhloj-oier-quick-results').textContent(), /同一 OIerDb ID/); await f.done();
  });
  await check('oier: quick queues duplicate names and conflicting fragments with at most three candidates for review', async () => {
    const rows = [{ _id: 91, uname: '虚构同名' }, { _id: 92, uname: 'ljh' }, { _id: 93, uname: 'csn_wmh' }, { _id: 94, uname: 'xianming' }, { _id: 95, uname: '完全没有匹配的名字' }];
    const f = await quickFixture(rows); await openQuick(f); await scanQuick(f); assert.deepEqual(await candidateIds(f), [91, 92, 93, 94]);
    assert.match(await f.page.locator('#exhloj-oier-quick-summary').textContent(), /未入队 1 人/); assert.deepEqual((await savedOIer(f)).oiers, {}); await f.done();
  });
  await check('oier: quick skips existing bindings without downloading a database and excludes unrelated context users', async () => {
    const users = { oiers: { 91: { name: '保留', oierId: 999999, records: [] } }, teachers: [], practice: {} };
    const f = await quickFixture([{ _id: 91, uname: '陈思宁' }], { storage: userStorage({}, users), json: { udict: { 999: { _id: 999, uname: '王木河' } } } });
    await openQuick(f); await scanQuick(f); assert.deepEqual(await candidateIds(f), []); assert.equal((await gmRequests(f)).length, 0);
    assert.match(await f.page.locator('#exhloj-oier-quick-summary').textContent(), /已绑定跳过 1 人/); assert.equal((await savedOIer(f)).oiers[91].oierId, 999999); await f.done();
  });
  await check('oier: quick rescans reuse versioned files, and removing candidates never saves profiles', async () => {
    const f = await quickFixture([{ _id: 91, uname: 'CSN' }]); await openQuick(f); await scanQuick(f);
    await f.page.locator('[data-exh-action="user-oier-quick-remove"][data-uid="91"]').click(); assert.deepEqual(await candidateIds(f), []); assert.deepEqual((await savedOIer(f)).oiers, {});
    await scanQuick(f); assert.deepEqual(await candidateIds(f), [91]); const requests = await gmRequests(f); assert.equal(requests.length, 6);
    assert.equal(requests.filter(r => /\/result\.[a-f\d]{7}\.txt/.test(r.url)).length, 1); assert.equal(requests.filter(r => /\/static\.[a-f\d]{7}\.json/.test(r.url)).length, 1); await f.done();
  });
  await check('oier: quick incomplete ranking scans publish no candidates and do not download data', async () => {
    for (const mode of ['repeat', 'limit', 'forbidden', 'schema']) {
      const f = await quickFixture([], { storage: userStorage(mode === 'limit' ? { helperPageLimit: 1 } : {}, { oiers: {}, teachers: [], practice: {} }), api: req => {
        if (!new URL(req.url()).pathname.endsWith('/ranking')) return;
        if (mode === 'forbidden') return { status: 403, body: {} };
        if (mode === 'schema') return { body: { udict: { 91: { uname: '陈思宁' } } } };
        return { body: { udocs: [{ _id: 91, uname: '陈思宁' }], ...(mode === 'limit' ? { upcount: 2 } : {}) } };
      } });
      await openQuick(f); await scanQuick(f); assert.deepEqual(await candidateIds(f), []); assert.equal((await gmRequests(f)).length, 0);
      assert.match(await f.page.locator('[data-work-progress="oier"]').textContent(), /未完成/); assert.deepEqual((await savedOIer(f)).oiers, {}); await f.done();
    }
  });
  await check('oier: quick cancellation during download leaves storage and queue untouched', async () => {
    const remote = oierRemotes(oierStatic, quickResult); for (const [key, value] of Object.entries(remote)) if (/\/static\.[a-f\d]{7}\.json$/.test(key)) value.delay = 1000;
    const f = await quickFixture([{ _id: 91, uname: '陈思宁' }], { remote }); await openQuick(f);
    await f.page.locator('[data-exh-action="user-oier-quick-scan"]').click(); await f.page.waitForFunction(() => window.__gm.length === 3);
    await f.page.locator('[data-exh-action="work-cancel"]').click(); await finished(f, 'oier'); await f.page.waitForTimeout(50);
    assert.deepEqual(await candidateIds(f), []); assert.deepEqual((await savedOIer(f)).oiers, {}); assert.match(await f.page.locator('[data-work-progress="oier"]').textContent(), /已取消/); await f.done();
  });
  await check('oier: quick preserves changed local profiles and unrelated data when confirming a batch', async () => {
    const f = await quickFixture([{ _id: 91, uname: '陈思宁' }, { _id: 92, uname: 'WMH' }]); await openQuick(f); await scanQuick(f);
    await f.page.evaluate(() => { const raw = window.__store['exhloj.coreui.cache.v1'], cache = typeof raw === 'string' ? JSON.parse(raw) : raw; cache['exhloj.user'].oiers[91] = { name: '后来手动编辑', oierId: 7777, records: [] }; cache['exhloj.user'].practice[92] = 123; cache['exhloj.user'].teachers.push(92); window.__store['exhloj.coreui.cache.v1'] = JSON.stringify(cache); });
    await f.page.locator('[data-exh-action="user-oier-quick-select"][data-selected="yes"]').click(); await f.page.locator('[data-exh-action="user-oier-quick-apply"]:not([data-uid])').click();
    const saved = await savedOIer(f); assert.equal(saved.oiers[91].name, '后来手动编辑'); assert.equal(saved.oiers[91].oierId, 7777); assert.equal(saved.oiers[92].oierId, 9105); assert.equal(saved.practice[92], 123); assert.deepEqual(saved.teachers, [92]);
    assert.match(await f.page.locator('#exhloj-oier-quick-results').textContent(), /本地资料已变化/); await f.done();
  });
  await check('oier: quick rejects confirmations after account or route changes', async () => {
    for (const mode of ['account', 'route']) {
      const f = await quickFixture([{ _id: 91, uname: '陈思宁' }]); await openQuick(f); await scanQuick(f);
      await f.page.evaluate(mode => { if (mode === 'account') window.UserContext._id = 100; else { history.pushState({}, '', '/d/other/ranking'); document.body.append(document.createElement('span')); } }, mode);
      if (mode === 'route') await f.page.waitForTimeout(500);
      await f.page.locator('[data-exh-action="user-oier-quick-apply"][data-uid="91"]').click(); assert.deepEqual((await savedOIer(f)).oiers, {}); await f.done();
    }
  });
  await check('oier: quick paginates candidates and preserves selections across pages without auto-saving', async () => {
    const rows = Array.from({ length: 61 }, (_, i) => ({ _id: 100 + i, uname: `王木河_${i}` }));
    const f = await quickFixture(rows, { api: quickRanking(rows, 40) }); await openQuick(f); await scanQuick(f); assert.equal((await candidateIds(f)).length, 30);
    await f.page.locator('[data-exh-action="user-oier-quick-select"][data-selected="yes"]').click();
    await f.page.locator('[data-exh-action="user-oier-quick-page"][data-step="1"]').click(); assert.equal(await f.page.locator('[data-oier-choice]:checked').count(), 0);
    await f.page.locator('[data-exh-action="user-oier-quick-select"][data-selected="yes"]').click();
    assert.deepEqual((await savedOIer(f)).oiers, {}); await f.page.locator('[data-exh-action="user-oier-quick-apply"]:not([data-uid])').click();
    assert.equal(Object.keys((await savedOIer(f)).oiers).length, 60); assert.deepEqual(await candidateIds(f), [160]);
    await f.page.locator('[data-exh-action="user-oier-quick-remove"][data-uid="160"]').click(); assert.equal((await savedOIer(f)).oiers[160], undefined); await f.done();
  });
  await check('oier: quick renders usernames literally and supports a chosen domain with no background scans', async () => {
    const rows = [{ _id: 91, uname: '<img src=x onerror=window.injected=1>陈思宁' }];
    const f = await quickFixture(rows, { api: quickRanking(rows, 10, 'my-team') }); await openQuick(f); assert.equal(f.requests.length, 1); assert.equal((await gmRequests(f)).length, 0);
    await f.page.locator('#exhloj-oier-quick-form [name="domain"]').fill('my-team'); await scanQuick(f);
    assert.deepEqual(await candidateIds(f), [91]); assert.equal(await f.page.locator('#exhloj-oier-quick-results img, #exhloj-oier-quick-results script').count(), 0);
    assert.equal(await f.page.evaluate(() => window.injected), undefined); assert.equal(await f.page.locator('[data-oier-candidate="91"] a').first().getAttribute('href'), '/d/my-team/user/91'); await f.done();
  });
  await check('oier: quick small candidate groups recognize numeric full-pinyin examples and preserve all matches', async () => {
    const rows = [{ _id: 201, uname: 'zhanghaoxuan2024' }, { _id: 202, uname: 'DL24zhangyixin' }, { _id: 203, uname: 'studentzhanghaoxuan2024' }, { _id: 204, uname: 'zhx' }, { _id: 205, uname: 'zhanghaoxuan_zhangyixin' }, { _id: 206, uname: 'haoxuan2024' }];
    const f = await quickFixture(rows); await openQuick(f); await scanQuick(f);
    assert.deepEqual(await candidateIds(f), [201, 202, 203, 206]);
    for (const [uid, count] of [[201, 3], [202, 2], [203, 3], [206, 1]]) {
      const group = f.page.locator(`[data-oier-options="${uid}"]`); assert.equal(await group.evaluate(node => node.open), false);
      assert.equal(await group.locator('[data-oier-profile]').count(), count); assert.match(await group.locator('summary').textContent(), new RegExp(`${count} 位候选`));
    }
    assert.match(await f.page.locator('[data-oier-candidate="201"]').textContent(), /全拼：zhanghaoxuan/);
    assert.match(await f.page.locator('[data-oier-candidate="202"]').textContent(), /全拼：zhangyixin/);
    assert.deepEqual(await f.page.locator('[data-oier-options="201"] [data-oier-profile]').evaluateAll(nodes => nodes.map(node => +node.dataset.oierProfile)), [9120, 9121, 9122]);
    assert.deepEqual(await f.page.locator('[data-oier-options="202"] [data-oier-profile]').evaluateAll(nodes => nodes.map(node => +node.dataset.oierProfile)), [9130, 9131]);
    assert.match(await f.page.locator('#exhloj-oier-quick-results').textContent(), /搜索命中 4 人，超过 3 人/);
    assert.match(await f.page.locator('#exhloj-oier-quick-results').textContent(), /搜索命中 5 人，超过 3 人/);
    assert.match(await f.page.locator('#exhloj-oier-quick-results details').last().textContent(), /全拼：zhanghaoxuan/);
    assert.deepEqual((await savedOIer(f)).oiers, {}); assert.equal((await gmRequests(f)).length, 4); await f.done();
  });
  await check('oier: quick small candidate groups require choosing one profile and save exactly that choice', async () => {
    const f = await quickFixture([{ _id: 201, uname: 'zhanghaoxuan2024' }, { _id: 202, uname: 'DL24zhangyixin' }]); await openQuick(f); await scanQuick(f);
    const group = f.page.locator('[data-oier-options="201"]'), confirm = f.page.locator('[data-exh-action="user-oier-quick-apply"][data-uid="201"]');
    assert.equal(await group.locator('input[type="radio"]:checked').count(), 0); assert.equal(await confirm.isDisabled(), true);
    await group.locator('summary').click(); assert.equal(await group.locator('[data-oier-profile="9121"]').isVisible(), true);
    await group.locator('input[value="9121"]').check(); await group.locator('input[value="9122"]').check();
    assert.equal(await group.locator('input[type="radio"]:checked').count(), 1); assert.match(await group.locator('summary').textContent(), /张昊轩 #9122/);
    assert.equal(await f.page.locator('[data-oier-choice="201"]').isChecked(), true); assert.deepEqual((await savedOIer(f)).oiers, {});
    await group.locator('summary').click(); assert.equal(await group.locator('[data-oier-profile="9121"]').isVisible(), false);
    await confirm.click(); const saved = await savedOIer(f); assert.equal(saved.oiers[201].oierId, 9122); assert.equal(saved.oiers[201].name, '张昊轩'); assert.equal(saved.oiers[201].uname, 'zhanghaoxuan2024'); assert.equal(saved.oiers[202], undefined);
    assert.equal((await gmRequests(f)).length, 4); await f.done();
  });
  await check('oier: quick small candidate groups cannot be guessed by bulk confirmation', async () => {
    const f = await quickFixture([{ _id: 201, uname: 'zhanghaoxuan2024' }, { _id: 202, uname: 'DL24zhangyixin' }, { _id: 206, uname: 'haoxuan2024' }]); await openQuick(f); await scanQuick(f);
    await f.page.locator('[data-exh-action="user-oier-quick-select"][data-selected="yes"]').click(); await f.page.locator('[data-exh-action="user-oier-quick-apply"]:not([data-uid])').click();
    let saved = await savedOIer(f); assert.equal(saved.oiers[206].oierId, 9140); assert.equal(saved.oiers[201], undefined); assert.equal(saved.oiers[202], undefined);
    assert.match(await f.page.locator('#exhloj-oier-quick-results').textContent(), /有多个候选，请先展开并选择一人/);
    for (const [uid, id] of [[201, 9121], [202, 9131]]) { const group = f.page.locator(`[data-oier-options="${uid}"]`); await group.locator('summary').click(); await group.locator(`input[value="${id}"]`).check(); }
    await f.page.locator('[data-exh-action="user-oier-quick-apply"]:not([data-uid])').click(); saved = await savedOIer(f); assert.equal(saved.oiers[201].oierId, 9121); assert.equal(saved.oiers[202].oierId, 9131); assert.equal(saved.oiers[206].oierId, 9140); await f.done();
  });
  await check('oier: quick full pinyin verifies whole name readings instead of unrelated shared initials', async () => {
    const f = await quickFixture([{ _id: 201, uname: 'wangmaohua2024' }, { _id: 202, uname: 'WMH2024' }, { _id: 203, uname: 'zhangyuxiang2024' }]); await openQuick(f); await scanQuick(f);
    assert.deepEqual(await candidateIds(f), [202, 203]);
    assert.equal(await f.page.locator('[data-oier-options="203"] [data-oier-profile]').count(), 1); assert.equal(await f.page.locator('[data-oier-options="203"] [data-oier-profile="9132"]').count(), 1);
    assert.deepEqual((await savedOIer(f)).oiers, {}); await f.done();
  });
  await check('oier: quick full pinyin supports polyphonic characters without relying on one initials spelling', async () => {
    const f = await quickFixture([{ _id: 201, uname: 'shanlexin2024' }, { _id: 202, uname: 'DL24danyuexin' }]); await openQuick(f); await scanQuick(f);
    assert.deepEqual(await candidateIds(f), [201, 202]); for (const uid of [201, 202]) assert.equal(await f.page.locator(`[data-oier-options="${uid}"] [data-oier-profile="9150"]`).count(), 1); await f.done();
  });
  await check('oier: quick small candidate choice and expansion survive pagination and fit the dialog', async () => {
    const rows = [...Array.from({ length: 30 }, (_, i) => ({ _id: 500 + i, uname: `王木河_${i}` })), { _id: 600, uname: 'zhanghaoxuan2024' }];
    const f = await quickFixture(rows, { api: quickRanking(rows, 40) }); await openQuick(f); await scanQuick(f);
    await f.page.locator('[data-exh-action="user-oier-quick-page"][data-step="1"]').click(); const group = f.page.locator('[data-oier-options="600"]'); await group.locator('summary').click(); await group.locator('input[value="9122"]').check();
    await f.page.locator('[data-exh-action="user-oier-quick-page"][data-step="-1"]').click(); await f.page.locator('[data-exh-action="user-oier-quick-page"][data-step="1"]').click();
    assert.equal(await group.evaluate(node => node.open), true); assert.equal(await group.locator('input[value="9122"]').isChecked(), true); assert.equal(await f.page.locator('[data-oier-choice="600"]').isChecked(), true);
    await f.page.setViewportSize({ width: 1280, height: 900 }); await f.page.screenshot({ path: 'tests/output/oier-quick-desktop.png' });
    await f.page.setViewportSize({ width: 400, height: 800 }); const bounds = await f.page.locator('#exhloj-local-dialog').boundingBox(); assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 400);
    await f.page.screenshot({ path: 'tests/output/oier-quick-mobile.png' }); assert.deepEqual((await savedOIer(f)).oiers, {}); await f.done();
  });
  console.log(`All ${checks.length} browser scenarios passed.`);
})().catch(error => { failure = { check: activeCheck, message: error.message }; console.error(error); process.exitCode = 1; }).finally(async () => {
  fs.writeFileSync('tests/output/browser-results.json', JSON.stringify({ version: require('../package.json').version,
    scriptSha256: crypto.createHash('sha256').update(script).digest('hex'), browser: browser?.version(), passed: checks.length, checks, failure }, null, 2));
  if (browser) await browser.close();
});
