// ==UserScript==
// @name         Extend HLOJ
// @namespace    exhloj-local
// @version      3.2.1
// @description  HLOJ 训练助手：题源与难度、比赛、练习统计、用户资料和 Rating。
// @homepageURL  https://github.com/sxmqwq/new-exhloj
// @supportURL   https://github.com/sxmqwq/new-exhloj/issues
// @updateURL    https://raw.githubusercontent.com/sxmqwq/new-exhloj/main/dist/exhloj.user.js
// @downloadURL  https://raw.githubusercontent.com/sxmqwq/new-exhloj/main/dist/exhloj.user.js
// @author       Extend HLOJ Dev Team (original); Local restoration
// @match        *://oj.hailiangedu.com/*
// @match        *://www.nfls.com.cn/*
// @match        *://oifha.com/*
// @match        *://*.oifha.com/*
// @run-at       document-end
// @noframes
// @grant        unsafeWindow
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @connect      localhost
// @connect      127.0.0.1
// @connect      www.luogu.com.cn
// @connect      codeforces.com
// @connect      qoj.ac
// @connect      yuantiji.ac
// @connect      cpret.online
// @connect      oier.api.baoshuo.dev
// ==/UserScript==

/*
 * 安装：先停用旧 Extend HLOJ，再将本文件安装到 Tampermonkey，刷新 OJ。
 * 入口：右上角菜单的「Extend HLOJ」；油猴菜单亦可打开设置。
 * 范围：core 的设置、缓存导入导出、事件系统；ui 的圆角、作业、榜单、
 *       Markdown 复制、头像链接、权限查看、CPH / CP Editor；
 *       captcha 本地 SVG 识别；remote-problem 题源/难度/翻译/题解/导出；
 *       contest-helper 比赛导出与可选报名；juan-monitor 练习统计与本地快照；user 本地资料和 Rating。
 * 请求：当前 OJ 的页面 JSON（GET）；导出附件时 POST 获取下载链接，报名时 POST attend；
 *       自动报名默认关闭。保存头像及发送 CPH / CP Editor 时才执行对应 POST。
 *       题意搜索只在点击后向所选的原题机 / CPRet 发送输入框内容，候选经确认后才保存为本地题源；
 *       验证码识别不联网、不自动提交登录；不访问原插件后端。
 *       user 按需 GET 榜单、用户名或 OIerDb 官方公开数据；资料编辑与 Rating 结算只保存到本地，无指定 UID 的管理员限制。
 * 缓存使用明文 JSON。旧版 AES 密文不在本版导入范围内；不读取旧 token/密码。
 * 此文件按原 1.16.1 的功能重制，内嵌 marked / DOMPurify / KaTeX / marked-katex-extension 和离线拼音字典 pinyin-pro、PDF.js 文字提取（第三方许可证随 ZIP 提供）；
 * 无远程代码依赖，使用本仓库的固定更新地址。更新现有脚本会保留存储。
 * 若作为新脚本安装，请停用旧版，并按需导入之前的 JSON 备份。
 */

(() => {
  'use strict';
  const page = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  if (window.top !== window.self) return;
  if (!(location.hostname === 'oj.hailiangedu.com' ||
      location.host === 'www.nfls.com.cn:10611' || /(^|\.)oifha\.com$/.test(location.hostname))) return;
  if (document.documentElement.dataset.exhlojCoreUi) return;
  document.documentElement.dataset.exhlojCoreUi = '3.2.1';

  const VERSION = '3.2.1';
  const SETTINGS_KEY = 'exhloj.coreui.settings.v1';
  const CACHE_KEY = 'exhloj.coreui.cache.v1';
  const CAPTCHA_KEY = 'exhloj.local.captcha.history';
  const LIMIT = 2 * 1024 * 1024;
  const LEGACY_KEYS = ['exhloj.problemOriginCache', 'exhloj.juan', 'exhloj.enabledPlugins',
    'exhloj.weeklyRoundsData', 'exhloj.user', 'exhloj.userStoreVersion', 'exhloj.nfls', 'exhloj.remoteOrigins',
    'exhloj.ratedcontests', 'exhloj.ratedcontests.version', 'model.user.display-name', 'model.user.display-ccflevel'];
  const MENU_OPTIONS = {
    hideEmptyDiscussion: ['隐藏零讨论', true], hideEmptySolution: ['隐藏零题解', true],
    showUnknownSimilarity: ['权限未知时显示比赛查重', false],
    showUnknownHomeworkSimilarity: ['权限未知时显示作业查重', false],
    hideNavProblems: ['隐藏题库', true], hideNavTraining: ['隐藏训练', true],
    hideNavDiscussion: ['隐藏讨论', true], hideNavRecords: ['隐藏评测记录', true],
    profileInfoEntry: ['显示「用户信息」入口', true],
  };
  const RANKING_OPTIONS = {
    rankingAlignLeft: ['右侧统计信息靠左排列', false],
    rankingHideBio: ['隐藏个人简介', false],
  };
  const OPTIONS = {
    rounded: ['卡片圆角与布局', true], homework: ['作业标题与附件', true],
    scoreboard: ['榜单奖牌、标题链接与最早提交标记', true],
    markdown: ['复制题面 / 题解 Markdown', true], cph: ['发送到 CPH', true], editor: ['发送到 CP Editor', true],
    avatar: ['头像链接设置入口', true], permissions: ['查看用户权限', true],
    cleanMenu: ['隐藏失效菜单链接', true],
    ...MENU_OPTIONS, ...RANKING_OPTIONS,
  };
  const DEFAULTS = { ui: true, captcha: true, remote: true, contestHelper: true, homeworkPlanner: true, juanMonitor: true,
    userModule: true, userDisplay: 'no-change', userCCF: false,
    helperDelay: 250, helperPageLimit: 100, helperRequestLimit: 2000, contestFiles: true, contestDetails: false,
    autoAttend: false, autoAttendInterval: 60, autoAttendTargets: '', autoAttendTitle: '', autoAttendRules: '',
    juanDomains: '', juanRecords: true, juanContests: true, juanHomeworks: true, juanPeriod: 7,
    captchaHide: true, captchaRemember: false,
    remoteAuto: true, remoteContest: 'hide', remoteColor: 'text', options: Object.fromEntries(
    Object.entries(OPTIONS).map(([key, value]) => [key, value[1]])), cphPort: 27121, editorPort: 10045 };
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const clone = value => JSON.parse(JSON.stringify(value));
  function stored(key, fallback) {
    try {
      const value = GM_getValue(key, null);
      if (value === null || value === undefined) return clone(fallback);
      return typeof value === 'string' ? JSON.parse(value) : value;
    } catch { return clone(fallback); }
  }
  function save(key, value) { GM_setValue(key, JSON.stringify(value)); }
  function normalizeSettings(value) {
    if (!isObject(value)) throw new Error('设置必须是 JSON 对象');
    const result = clone(DEFAULTS);
    for (const key of ['ui', 'captcha', 'remote', 'captchaHide', 'captchaRemember', 'remoteAuto', 'contestHelper', 'homeworkPlanner', 'juanMonitor',
      'contestFiles', 'contestDetails', 'autoAttend', 'juanRecords', 'juanContests', 'juanHomeworks', 'userModule', 'userCCF']) {
      if (typeof value[key] === 'boolean') result[key] = value[key];
    }
    if (['hide', 'shortcut', 'show'].includes(value.remoteContest)) result.remoteContest = value.remoteContest;
    if (['text', 'background', 'none'].includes(value.remoteColor)) result.remoteColor = value.remoteColor;
    if (['no-change', 'display-realname', 'display-realname-color', 'display-username', 'display-username-color', 'display-username-realname', 'display-username-realname-color'].includes(value.userDisplay)) result.userDisplay = value.userDisplay;
    for (const [key, min, max] of [['helperDelay', 100, 5000], ['helperPageLimit', 1, 1000], ['helperRequestLimit', 10, 10000], ['autoAttendInterval', 10, 86400]]) {
      if (value[key] === undefined) continue;
      if (!Number.isInteger(value[key]) || value[key] < min || value[key] > max) throw new Error(`${key} 必须是 ${min}–${max} 的整数`);
      result[key] = value[key];
    }
    for (const key of ['autoAttendTargets', 'autoAttendTitle', 'autoAttendRules', 'juanDomains']) {
      if (typeof value[key] === 'string') result[key] = value[key].trim().slice(0, 4000);
    }
    if (result.autoAttend) {
      if (!result.autoAttendTargets) throw new Error('启用自动报名时必须填写目标');
      for (const line of result.autoAttendTargets.split(/[\s,]+/).filter(Boolean)) {
        const [domain, kind, extra] = line.split('/'); domainList(domain);
        if (extra || !['contest', 'homework'].includes(kind)) throw new Error('报名目标格式应为 域ID/contest 或 域ID/homework');
      }
    }
    if ([0.25, 1, 3, 7, 30, 90, 365].includes(+value.juanPeriod)) result.juanPeriod = +value.juanPeriod;
    for (const key of Object.keys(OPTIONS)) {
      if (typeof value.options?.[key] === 'boolean') result.options[key] = value.options[key];
    }
    // 旧版本只有一个开关；升级和导入旧备份时保留两个入口原有的状态。
    if (typeof value.options?.cph === 'boolean' && value.options.editor === undefined) result.options.editor = value.options.cph;
    for (const key of ['cphPort', 'editorPort']) {
      if (value[key] === undefined) continue;
      if (!Number.isInteger(value[key]) || value[key] < 1 || value[key] > 65535) {
        throw new Error('端口必须是 1–65535 的整数');
      }
      result[key] = value[key];
    }
    return result;
  }
  let settings;
  try { settings = normalizeSettings(stored(SETTINGS_KEY, DEFAULTS)); }
  catch { settings = clone(DEFAULTS); }
  function enabled(key) { return settings.ui && settings.options[key]; }
  function ui() { return page.UiContext || {}; }
  function user() { return page.UserContext || {}; }
  function pageName() { return document.documentElement.dataset.page || ''; }
  function domainId() { return ui().domain?._id || location.pathname.match(/^\/d\/([^/]+)/)?.[1] || 'system'; }
  function translate(text) {
    try { return page.Hydro?.utils?.i18n?.(text) || text; } catch { return text; }
  }
  function el(tag, attrs = {}, text) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
    if (text !== undefined) node.textContent = String(text);
    return node;
  }
  function button(text, action, attrs = {}) {
    return el('button', { type: 'button', class: 'button exhloj-local-button', 'data-exh-action': action, ...attrs }, text);
  }
  function notify(message, error = false) {
    console[error ? 'warn' : 'info']('[Extend HLOJ]', message);
    let box = $('#exhloj-local-toast');
    if (!box) { box = el('div', { id: 'exhloj-local-toast', role: 'status', 'aria-live': 'polite' }); document.body.append(box); }
    box.textContent = message;
    box.dataset.error = String(error);
    box.hidden = false;
    clearTimeout(notify.timer);
    notify.timer = setTimeout(() => { box.hidden = true; }, 4500);
  }
  async function task(work) {
    try { return await work(); } catch (error) { notify(error.message || String(error), true); }
  }

  // 每个事件的最近一次广播可被后注册的模块接收；无监听器时也可安全广播。
  const listeners = new Map(), lastEvents = new Map(), models = new Map();
  function broadcast(name, value) {
    lastEvents.set(name, value);
    for (const fn of listeners.get(name) || []) Promise.resolve().then(() => fn(value)).catch(console.error);
  }
  function on(name, fn) {
    if (!listeners.has(name)) listeners.set(name, new Set());
    listeners.get(name).add(fn);
    if (lastEvents.has(name)) Promise.resolve().then(() => fn(lastEvents.get(name))).catch(console.error);
    return () => listeners.get(name)?.delete(fn);
  }
  const core = Object.freeze({ version: VERSION, getDomainId: domainId, pageName,
    getUserId: () => user()._id || 0, broadcast, on,
    inject(name, value) { if (!models.has(name)) models.set(name, []); models.get(name).push(value); },
    getModel: name => [...(models.get(name) || [])],
    getTimeByObjectId: id => /^[\da-f]{24}$/i.test(String(id)) ? new Date(parseInt(id.slice(0, 8), 16) * 1000) : null,
  });

  const baseStyle = el('style', { id: 'exhloj-local-style' });
  // Hydro moves the sticky heading and its cloned colgroup into a second table.
  const rankingTable = ':is([data-fragment-id="ranking"] table.data-table,.main table.data-table:has(>colgroup>col.col--rp)):not(.col--bio *)';
  const rankingCells = `:is(${rankingTable}>colgroup,${rankingTable}>:is(thead,tbody)>tr)>`;
  baseStyle.textContent = `
    #exhloj-local-toast{position:fixed;bottom:25px;left:50%;transform:translateX(-50%);z-index:2147483647;
      background:#234537;color:white;padding:12px 20px;border-radius:8px;max-width:90vw;box-shadow:0 4px 20px #0003}
    #exhloj-local-toast[data-error="true"]{background:#842d2d}
    #exhloj-local-dialog{color:#263445;background:#fff;border:1px solid #c7d0d9;border-radius:12px;
      width:min(840px,92vw);max-height:85vh;padding:0;box-shadow:0 10px 50px #0004;box-sizing:border-box;
      font:14px/1.6 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei","Noto Sans CJK SC",sans-serif}
    #exhloj-local-dialog[open]{display:flex;flex-direction:column}
    #exhloj-local-dialog::backdrop{background:#0006}
    #exhloj-local-dialog header{display:flex;align-items:center;justify-content:space-between;padding:16px 22px;flex-shrink:0;gap:12px}
    #exhloj-local-dialog h2{margin:0;font-size:21px}#exhloj-local-dialog h3{margin:20px 0 10px}
    #exhloj-local-dialog .exhloj-dialog-body{padding:12px 22px 22px;overflow:auto;min-height:0;font-size:14px;line-height:1.7}
    .exhloj-panel-brand{font-size:12px;color:#66788a;margin-bottom:3px}
    .exhloj-panel-nav{display:flex;flex-wrap:wrap;gap:4px;padding:0 18px 12px;border-bottom:1px solid #e3e9ef;flex-shrink:0}
    #exhloj-local-dialog .exhloj-panel-tab{border:0;border-radius:7px;padding:7px 12px;background:transparent;color:#52667a;cursor:pointer;font:inherit}
    #exhloj-local-dialog .exhloj-panel-tab[aria-current=page]{background:#eaf2fb;color:#185b94;font-weight:700}
    #exhloj-local-dialog .exhloj-panel-tab:hover{background:#f0f5fa}
    .exhloj-panel-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:16px 0}
    #exhloj-local-dialog .exhloj-panel-card{border:1px solid #dce5ee;border-radius:10px;padding:18px;background:#fff;color:#263445;text-align:left;font:inherit;cursor:pointer;min-width:0}
    #exhloj-local-dialog .exhloj-panel-card:hover{border-color:#6c9ec9;background:#f6faff}
    #exhloj-local-dialog .exhloj-panel-card strong{display:block;font-size:16px;margin-bottom:5px}
    #exhloj-local-dialog .exhloj-panel-card span{display:block;color:#66788a;font-size:13px;line-height:1.7}
    #exhloj-local-dialog .exhloj-panel-card:disabled{opacity:.55;cursor:default}
    .exhloj-panel-summary{padding:12px 15px;background:#f4f7fa;border-radius:8px;color:#52667a}
    .exhloj-panel-footer{font-size:12px;color:#66788a;display:flex;gap:16px;flex-wrap:wrap;margin-top:20px}
    @media(max-width:520px){#exhloj-local-dialog header{padding:14px 16px}#exhloj-local-dialog .exhloj-dialog-body{padding:10px 16px 18px}.exhloj-panel-grid{grid-template-columns:1fr;gap:9px}.exhloj-panel-nav{padding:0 12px 9px}#exhloj-local-dialog .exhloj-panel-tab{padding:6px 10px}}
    #exhloj-local-dialog label{display:block;margin:9px 0}#exhloj-local-dialog input[type=checkbox]{margin-right:9px}
    [data-exh-menu-hidden]{display:none!important}
    html.exhloj-ranking-left ${rankingCells}.col--user{width:clamp(7rem,17vw,11rem)!important}
    html.exhloj-ranking-left ${rankingCells}:is(.col--rp,.col--detail,.col--ac,.col--bio){text-align:left!important}
    html.exhloj-ranking-no-bio ${rankingCells}.col--bio{display:none!important}
    html.exhloj-ranking-left.exhloj-ranking-no-bio ${rankingCells}.col--ac{width:auto!important}
    @media(max-width:600px){html.exhloj-ranking-left ${rankingCells}.col--ac{width:auto!important}}
    #exhloj-profile-entry{display:inline-flex;align-items:center;vertical-align:middle;box-sizing:border-box;width:auto;min-height:28px;margin:2px 4px;padding:2px 10px;border:1px solid #cbd8e2;border-radius:5px;background:#eff5f8;color:#284e69;font:inherit;font-size:13px;line-height:1.4;white-space:nowrap;cursor:pointer}
    .profile-header #exhloj-profile-entry{background:#263a5266;color:white;border-color:#ffffff9c}
    #exhloj-profile-entry:focus-visible{outline:2px solid currentColor;outline-offset:2px}
    #exhloj-profile-view details{margin:10px 0}#exhloj-profile-view summary{font-weight:600}
    #exhloj-menu-options{margin:12px 0;padding:8px 12px 12px;border:1px solid #ccd7df;border-radius:6px;min-width:0}
    #exhloj-menu-options .exhloj-menu-options-row{display:flex;flex-wrap:wrap;gap:0 16px}
    #exhloj-menu-options label{margin:3px 0}
    #exhloj-menu-options p{margin:2px 0 8px;font-size:13px}
    #exhloj-local-dialog textarea{box-sizing:border-box;width:100%;height:150px;font:12px/1.6 monospace;color:#263445;background:#f7f9fb}
    #exhloj-local-dialog input[type=number]{width:90px;color:#263445;background:white;border:1px solid #aaa;padding:3px}
    #exhloj-local-dialog summary{cursor:pointer}#exhloj-local-dialog pre{white-space:pre-wrap;overflow-wrap:anywhere}
    #exhloj-local-dialog table{border-collapse:collapse;width:100%}#exhloj-local-dialog td,#exhloj-local-dialog th{padding:6px;text-align:left;border-bottom:1px solid #ddd}
    .exhloj-local-button{cursor:pointer;margin:4px 8px 4px 0;padding:6px 12px}
    #exhloj-local-dialog .exhloj-local-button{border:1px solid #cbd6e1;border-radius:6px;background:#f5f8fb;color:#263445;font:inherit}
    #exhloj-local-dialog .exhloj-local-button:hover{border-color:#6c9ec9;background:#edf4fb}
    #exhloj-local-dialog .exhloj-local-button:disabled{opacity:.5;cursor:default}
    .exhloj-title-host{display:flex;align-items:center;gap:.45rem;flex-wrap:wrap}
    .exhloj-title-host>.section__title,.exhloj-title-host>h1,.exhloj-title-host>h2{flex:1 1 8rem;min-width:0;overflow-wrap:anywhere}
    .exhloj-title-host>.section__tools{position:static;inset:auto;transform:none;margin:0;max-width:100%;min-width:0}
    @media(max-width:640px){.exhloj-title-host>:is(.section__title,h1,h2){flex-basis:0}.exhloj-title-host>.section__tools{order:1;flex:1 1 100%}}
    #exhloj-title-toggle{flex:none;align-self:center;margin-inline-start:auto;padding:3px 9px;min-height:28px;white-space:nowrap;font:inherit;font-size:13px;line-height:1.4;color:#245b82;background:#eef4f8;border:1px solid #d8e2e8;border-radius:4px;cursor:pointer}
    #exhloj-title-toggle:after{content:'▾';margin-inline-start:5px}
    #exhloj-title-toggle[aria-expanded=true]:after{content:'▴'}
    #exhloj-title-toggle.exhloj-title-fallback{float:right;margin:0 0 0 6px}
    #exhloj-title-popup{position:fixed;z-index:99999;box-sizing:border-box;width:max-content;min-width:min(170px,calc(100vw - 16px));max-width:min(285px,calc(100vw - 16px));overflow:auto;overscroll-behavior:contain;margin:0;padding:4px;background:#fff;color:#263445;border:1px solid #d8e2e8;border-radius:6px;box-shadow:0 5px 16px #162a4129;font-size:14px;line-height:1.5}
    #exhloj-title-popup button{display:block;box-sizing:border-box;width:100%;margin:0;padding:6px 10px;text-align:start;background:transparent;color:inherit;line-height:inherit;font:inherit;border:0;border-radius:3px;cursor:pointer}
    #exhloj-title-popup button:is(:hover,:focus-visible){background:#edf4f9;color:#185b94}
    #exhloj-title-popup [role=separator]{margin:4px 5px;border-top:1px solid #dce4ea}
    #exhloj-title-popup .exhloj-remote-status{padding:4px 10px}
    /* Hydro's .problem__tags has font-size:0; restore the native tag size for the entire source group. */
    #exhloj-local-remote{display:inline-flex;align-self:flex-start;gap:4px;align-items:center;flex-wrap:wrap;vertical-align:middle;max-width:100%;list-style:none;font-size:14px;line-height:1.4}
    .problem__tags>#exhloj-local-remote{margin-inline-start:3px}
    #exhloj-local-remote:empty{display:none}
    #exhloj-local-remote :is(a,button,.exhloj-remote-chip){display:inline-flex;align-items:center;box-sizing:border-box;min-height:30px;max-width:100%;margin:0;padding:0 10px;border:0;border-radius:4px;background:#eff4f8;color:#245173;font:inherit;overflow-wrap:anywhere;text-decoration:none}
    #exhloj-local-remote :is(a,button):hover{text-decoration:underline;cursor:pointer}
    #exhloj-local-settings [hidden]{display:none!important}
    @media(pointer:coarse){#exhloj-title-toggle,#exhloj-title-popup button{min-height:40px}}
    @media(prefers-color-scheme:dark){#exhloj-title-popup{background:#252e37;color:#e3ebf1;border-color:#4a5866}#exhloj-title-popup button:is(:hover,:focus-visible){background:#354454;color:#e3ebf1}}
    .exhloj-local-medal{font-size:1.25em;vertical-align:middle}
    .exhloj-local-earliest{background-color:rgb(217,240,199)!important}
    [data-exh-files-in-helper]{display:none!important}
    #exhloj-contest-files{margin:10px 0 14px}
    #exhloj-contest-files h3{margin:0 0 4px}
    #exhloj-contest-files ul{list-style:none;margin:0;padding:0;max-height:15rem;overflow:auto}
    #exhloj-contest-files li{display:flex;align-items:baseline;gap:12px;max-width:100%;padding:4px 0;border-bottom:1px solid #dce5ee}
    #exhloj-contest-files a{min-width:0;overflow-wrap:anywhere}
    #exhloj-contest-files small{margin-inline-start:auto;white-space:nowrap;font-variant-numeric:tabular-nums}
    html.exhloj-local-rounded .section{border-radius:8px!important}
    html.exhloj-local-rounded .section__table-header{border-radius:8px 8px 0 0}
    html.exhloj-local-rounded .contest-sidebar__bg,html.exhloj-local-rounded .profile-header.user-profile-bg{border-radius:8px}
    html.exhloj-local-rounded :is(.search>button,.search>input,.widget--category-filter__tag,button.button,input.textbox,ol.menu.dropdown-target,select.select){border-radius:5px}
    html.exhloj-local-rounded div.dialog__content{border-radius:10px}
    html.exhloj-local-ui :is(.page--contest_scoreboard,.page--homework_scoreboard) .col--user{min-width:15rem}
    html.exhloj-local-ui .contest-type--codeforces .contest-type-tag{background:#ffa646}
    .exhloj-captcha-tools{font-size:13px;line-height:1.7;margin:6px 0}
    [data-exhloj-captcha-folded]{display:none!important}
    .exhloj-remote-tools{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:10px 0}
    .exhloj-remote-tools a,.exhloj-remote-chip{display:inline-block;padding:4px 9px;border-radius:5px;background:#f0f4f8;color:#245173}
    .exhloj-remote-status{font-size:12px;opacity:.8;flex-basis:100%;overflow-wrap:anywhere}
    #exhloj-search-pdf{margin:6px 0 12px;padding:7px 10px;border:1px solid #dbe4ed;border-radius:6px;overflow-wrap:anywhere}
    #exhloj-search-pdf [hidden],#exhloj-search-pdf[hidden]{display:none!important}
    #exhloj-search-pdf p{margin:4px 0}
    #exhloj-search-pdf details{margin-top:6px}
    #exhloj-search-pdf select,#exhloj-search-pdf input[type=file]{max-width:100%;min-width:0;color:inherit}
    .exhloj-search-pdf-controls{display:flex;align-items:center;flex-wrap:wrap;gap:4px 12px}
    #exhloj-search-pdf-preview{height:115px}
    .exhloj-search-options{display:flex;flex-wrap:wrap;gap:0 20px}
    .exhloj-search-note{color:#66788a;font-size:13px;overflow-wrap:anywhere}
    .exhloj-search-candidate{border:1px solid #dce5ee;border-radius:8px;padding:12px 14px;margin:10px 0;overflow-wrap:anywhere}
    .exhloj-search-candidate p{margin:4px 0}.exhloj-search-candidate a{color:#185b94}
    .exhloj-search-candidate details{margin-top:8px}.exhloj-search-candidate pre{max-height:180px;overflow:auto;font:inherit}
    .exhloj-search-status{white-space:pre-wrap;overflow-wrap:anywhere}
    #exhloj-local-dialog #exhloj-search-query{height:140px;font:inherit;padding:10px;border:1px solid #b5bfca;border-radius:7px}
    .exhloj-remote-article{margin:12px 0;padding:16px;border:1px solid #d8e0e8;border-radius:8px;overflow-wrap:anywhere}
    .exhloj-remote-article pre{overflow:auto;white-space:pre}.exhloj-remote-article img{max-width:100%}
    .exhloj-work-progress{padding:8px 12px;background:#eef5fb;border-radius:6px;white-space:pre-wrap;overflow-wrap:anywhere}
    .exhloj-work-results{overflow:auto;max-height:45vh}.exhloj-work-results table{min-width:500px}
    #exhloj-homework-plan-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,11rem),1fr));gap:8px 12px;align-items:end;margin:12px 0}
    #exhloj-local-dialog #exhloj-homework-plan-form label{margin:0}
    #exhloj-homework-plan-form input{display:block;width:100%;min-width:0;box-sizing:border-box;padding:5px 8px;font:inherit;color:inherit;background:white;border:1px solid #b5bfca;border-radius:5px}
    #exhloj-homework-plan-scan{grid-column:1}
    #exhloj-homework-plan-results th,#exhloj-homework-plan-results td{text-align:left;vertical-align:top;padding:5px 8px}
    #exhloj-homework-plan-results td:nth-child(2){font-variant-numeric:tabular-nums}
    .exhloj-oier-option{padding:8px 0;border-bottom:1px solid #ddd}.exhloj-oier-option p{margin:3px 0}
    .exhloj-work-errors{color:#9a3939;white-space:pre-wrap;max-height:150px;overflow:auto}
    #exhloj-local-dialog .exhloj-remote-article textarea{height:180px}
    #exhloj-local-dialog input[type=text],#exhloj-local-dialog select{box-sizing:border-box;max-width:100%;padding:5px 8px;border:1px solid #b5bfca;background:#fff;color:#263445}
    #exhloj-local-dialog .exhloj-source-input{width:100%}
    .exhloj-user-name,.exhloj-user-rating{font-weight:700}
    .exhloj-user-level-1{color:grey!important}.exhloj-user-level-2{color:green!important}.exhloj-user-level-3{color:#03a89e!important}
    .exhloj-user-level-4{color:#00f!important}.exhloj-user-level-5{color:#a0a!important}.exhloj-user-level-6{color:#ff8c00!important}
    :is(.exhloj-user-level-7,.exhloj-user-level-8,.exhloj-user-level-9,.exhloj-user-level-10){color:red!important}.exhloj-user-level-teacher{color:#000!important}
    .exhloj-user-ccf{display:inline-flex;width:1em;height:1em;margin-inline-start:.25em;vertical-align:-.125em;line-height:1;white-space:nowrap}
    .exhloj-user-ccf>svg{display:block;width:100%;height:100%;fill:currentColor}
    .exhloj-user-ccf-green{color:#5eb95e}.exhloj-user-ccf-blue{color:#3498db}.exhloj-user-ccf-gold{color:#f1c40f}
    .exhloj-user-gain{color:green}.exhloj-user-loss{color:#c33}.exhloj-user-data{display:grid;grid-template-columns:auto 1fr;gap:4px 12px}
    .exhloj-user-data dt,.exhloj-user-data dd{margin:0;overflow-wrap:anywhere}
    [data-exh-user-column]{text-align:center;white-space:nowrap}#exhloj-user-commands,#exhloj-user-json{height:230px!important}
  `;
  document.head.append(baseStyle);

  const PANEL_SECTIONS = [['home', '首页'], ['contest', '比赛'], ['juan', '卷王'], ['user', '用户'], ['ranking', '排名页'], ['remote', '题源'], ['settings', '设置'], ['data', '数据']];
  let panelSection = 'home';
  function modal(title, section = panelSection) {
    $('#exhloj-local-dialog')?.close();
    $('#exhloj-local-dialog')?.remove();
    panelSection = section;
    const dialog = el('dialog', { id: 'exhloj-local-dialog', 'aria-label': `Extend HLOJ · ${title}`, 'data-panel-section': section });
    const header = el('header');
    const close = button('关闭', 'close');
    const heading = el('div'); heading.append(el('div', { class: 'exhloj-panel-brand' }, `Extend HLOJ ${VERSION}`), el('h2', {}, title)); header.append(heading, close);
    const nav = el('nav', { class: 'exhloj-panel-nav', 'aria-label': '功能导航' });
    for (const [id, label] of PANEL_SECTIONS) nav.append(el('button', { type: 'button', class: 'exhloj-panel-tab', 'data-exh-action': 'panel-tab', 'data-panel-tab': id, ...(id === section ? { 'aria-current': 'page' } : {}) }, label));
    const body = el('div', { class: 'exhloj-dialog-body' });
    dialog.append(header, nav, body); document.body.append(dialog);
    dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
    dialog.showModal();
    return body;
  }
  function openPanelSection(section) {
    if (!PANEL_SECTIONS.some(row => row[0] === section)) return;
    const module = { contest: 'contestHelper', juan: 'juanMonitor', user: 'userModule', ranking: 'ui', remote: 'remote' }[section];
    if (module && !settings[module]) {
      const body = modal(PANEL_SECTIONS.find(row => row[0] === section)[1], section);
      body.append(el('p', {}, '此功能已关闭，可在设置中开启。'), button('打开设置', 'panel-settings')); return;
    }
    const open = { home: openHome, contest: openContestHelper, juan: openJuanMonitor, user: openUserTools, ranking: openRankingOptions, remote: openRemoteTools, settings: openSettings, data: openDataTools }[section];
    if (open) open();
  }
  function syncRankingLayout() {
    const here = /^(?:\/d\/[^/]+)?\/ranking\/?$/.test(location.pathname) && (!pageName() || pageName() === 'ranking');
    const classes = document.documentElement.classList;
    classes.toggle('exhloj-ranking-left', here && enabled('rankingAlignLeft'));
    classes.toggle('exhloj-ranking-no-bio', here && enabled('rankingHideBio'));
  }
  function openRankingOptions() {
    const body = modal('排名页', 'ranking'), group = el('fieldset', { id: 'exhloj-ranking-options' });
    group.append(el('legend', {}, '域排名表'));
    for (const [key, [title]] of Object.entries(RANKING_OPTIONS)) {
      const label = el('label'), input = el('input', { type: 'checkbox', name: key });
      input.checked = settings.options[key]; label.append(input, title); group.append(label);
      input.addEventListener('change', () => task(() => {
        const next = { ...settings, options: { ...settings.options, [key]: input.checked } };
        try { save(SETTINGS_KEY, next); } catch (error) { input.checked = settings.options[key]; throw error; }
        settings = next; syncRankingLayout();
      }));
    }
    body.append(group, el('p', {}, '左对齐会把 RP、题目、比赛和通过数排在用户名旁边。修改立即生效。'));
  }
  function openHome() {
    const body = modal('控制面板', 'home'), store = userStore();
    body.append(el('p', { class: 'exhloj-panel-summary' }, `当前域：${domainId()} · ${+user()._id > 0 ? '已登录' : '游客'}　　${Object.keys(store.users.oiers).length} 份本地资料 · ${store.ratings.contests.length} 场 Rated 比赛`));
    const cards = el('div', { class: 'exhloj-panel-grid' });
    for (const [title, description, action, module] of [
      [pageName().startsWith('homework') ? '作业助手' : '比赛助手', '查看附件、导出题面与提交记录，管理报名。', 'contest-helper', 'contestHelper'],
      ['卷王监视器', '汇总练习成绩，查看近期进度。', 'juan-open', 'juanMonitor'],
      ['用户与 Rating', '管理个人资料、OIerDb 绑定和比赛 Rating。', 'user-open', 'userModule'],
      ['题源与难度', '查看原题、洛谷难度、翻译和题解。', 'panel-remote', 'remote'],
      ['设置', '调整界面、验证码和自动报名。', 'panel-settings', ''],
      ['数据与备份', '导出备份，恢复设置和本地资料。', 'panel-data', ''],
    ]) {
      const disabled = module && !settings[module], card = el('button', { type: 'button', class: 'exhloj-panel-card', 'data-exh-action': action, ...(disabled ? { disabled: '' } : {}) });
      card.append(el('strong', {}, title), el('span', {}, disabled ? '已关闭，可在设置中开启。' : description)); cards.append(card);
    }
    body.append(cards);
    if (userLoadError) body.append(el('p', { class: 'exhloj-work-errors' }, `本地用户数据需要检查：${userLoadError}`));
    const footer = el('div', { class: 'exhloj-panel-footer' });
    for (const [label, url] of [['使用说明', 'https://github.com/sxmqwq/new-exhloj#readme'], ['更新记录', 'https://github.com/sxmqwq/new-exhloj/releases/latest']]) footer.append(el('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, label));
    body.append(footer);
  }
  function openRemoteTools() {
    const body = modal('题源与难度', 'remote');
    body.append(button('按题意搜索原题', 'remote-search'), el('p', { class: 'exhloj-search-note' }, '输入题面或简述，在原题机和 CPRet 中查找候选，核对后再关联。'));
    const label = el('label', {}, '洛谷题号或链接'); label.append(el('input', { id: 'exhloj-luogu-id', class: 'exhloj-source-input', type: 'text', placeholder: '例如 P10873', 'aria-label': '洛谷题号' }));
    body.append(label, button('打开洛谷工具', 'luogu-tool'));
    if (current('pdoc')) body.append(el('h3', {}, '当前题目'), button('配置当前题源', 'remote-config'));
    body.append(el('p', {}, '在题目页也可直接读取难度、查看原题和题解。'));
  }
  function download(name, content, type = 'application/json') {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const link = el('a', { href: url, download: name });
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function validateCache(value) {
    if (!isObject(value)) throw new Error('缓存必须是 JSON 对象');
    const safe = {};
    for (const key of LEGACY_KEYS) if (Object.hasOwn(value, key)) safe[key] = value[key];
    return safe;
  }
  function exportData() {
    return { format: 'exhloj', schemaVersion: 1, version: VERSION,
      exportedAt: new Date().toISOString(), settings, cache: validateCache(stored(CACHE_KEY, {})) };
  }
  function importData(text) {
    if (new Blob([text]).size > LIMIT) throw new Error('导入文件超过 2 MiB');
    const data = JSON.parse(text);
    if (!isObject(data)) throw new Error('无效的 JSON 对象');
    let nextSettings = settings, cache;
    if (['exhloj', 'exhloj-core-ui'].includes(data.format)) {
      if (data.schemaVersion !== 1) throw new Error('不支持的备份版本');
      nextSettings = normalizeSettings(data.settings);
      cache = validateCache(data.cache);
    } else {
      cache = validateCache(data);
      if (Object.keys(cache).length === 0) throw new Error('没有找到可导入的旧版缓存字段');
    }
    if (data.settings?.userDisplay === undefined && typeof cache['model.user.display-name'] === 'string') nextSettings = normalizeSettings({ ...nextSettings, userDisplay: cache['model.user.display-name'] });
    if (data.settings?.userCCF === undefined && typeof cache['model.user.display-ccflevel'] === 'boolean') nextSettings = normalizeSettings({ ...nextSettings, userCCF: cache['model.user.display-ccflevel'] });
    // 先完整校验，再写入；模块仅使用已恢复的本地字段。
    const merged = { ...validateCache(stored(CACHE_KEY, {})), ...cache };
    const oldSettings = settings, oldCache = stored(CACHE_KEY, {});
    try { save(CACHE_KEY, merged); save(SETTINGS_KEY, nextSettings); }
    catch (error) { try { save(CACHE_KEY, oldCache); save(SETTINGS_KEY, oldSettings); } catch {} throw error; }
    settings = nextSettings;
    refresh();
  }
  function openSettings(focus = '') {
    const body = modal('设置', 'settings');
    body.append(el('h3', {}, '界面与功能'));
    const form = el('form', { id: 'exhloj-local-settings' });
    const moduleLabel = el('label');
    const moduleInput = el('input', { type: 'checkbox', name: 'ui' }); moduleInput.checked = settings.ui;
    moduleLabel.append(moduleInput, '界面增强'); form.append(moduleLabel);
    for (const [key, [text]] of Object.entries(OPTIONS)) {
      if (key === 'cph' || key === 'editor' || Object.hasOwn(MENU_OPTIONS, key) || Object.hasOwn(RANKING_OPTIONS, key)) continue;
      const label = el('label'), input = el('input', { type: 'checkbox', name: key });
      input.checked = settings.options[key]; label.append(input, text); form.append(label);
    }
    const menus = el('fieldset', { id: 'exhloj-menu-options' }); menus.append(el('legend', {}, '菜单精简'));
    for (const [name, keys] of [['题目侧栏', ['hideEmptyDiscussion', 'hideEmptySolution']], ['作业与比赛侧栏', ['showUnknownHomeworkSimilarity', 'showUnknownSimilarity']],
      ['顶部导航', ['hideNavProblems', 'hideNavTraining', 'hideNavDiscussion', 'hideNavRecords']], ['用户主页', ['profileInfoEntry']]]) {
      const row = el('div', { class: 'exhloj-menu-options-row' });
      for (const key of keys) {
        const label = el('label'), input = el('input', { type: 'checkbox', name: key });
        input.checked = settings.options[key]; label.append(input, MENU_OPTIONS[key][0]); row.append(label);
      }
      menus.append(el('strong', {}, name), row);
      if (name === '作业与比赛侧栏') menus.append(el('p', {}, '明确有权限时显示，明确无权限时隐藏。两个开关只影响权限未知的入口。'));
    }
    form.append(menus);
    const editors = el('fieldset', { id: 'exhloj-editor-options' }); editors.append(el('legend', {}, '发送到编辑器'));
    for (const key of ['cph', 'editor']) {
      const portKey = key + 'Port', toggle = el('input', { type: 'checkbox', name: key }), label = el('label');
      const port = el('input', { type: 'number', min: 1, max: 65535, name: portKey, value: settings[portKey], required: true });
      const portLabel = el('label', {}, (key === 'cph' ? 'CPH' : 'CP Editor') + ' 端口 '); portLabel.append(port);
      toggle.checked = settings.options[key]; label.append(toggle, OPTIONS[key][0]); editors.append(label, portLabel);
      const reveal = () => { portLabel.hidden = port.disabled = !toggle.checked; }; reveal(); toggle.addEventListener('change', reveal);
    }
    form.append(editors);
    for (const [key, text] of [['captcha', '验证码识别'], ['captchaHide', '识别成功后折叠验证码'],
      ['captchaRemember', '识别成功后勾选“记住我”'], ['remote', '题源与题解'],
      ['remoteAuto', '自动读取已识别题目的难度（缓存 24 小时）'],
      ['contestHelper', '比赛助手'], ['homeworkPlanner', '作业补题计划'], ['juanMonitor', '卷王监视器'], ['userModule', '用户资料与 Rating']]) {
      const label = el('label'), input = el('input', { type: 'checkbox', name: key });
      input.checked = settings[key]; label.append(input, text); form.append(label);
    }
    for (const [key, text, choices] of [
      ['remoteContest', '比赛页面题源', [['hide', '隐藏'], ['shortcut', '按 Ctrl+Q 显示'], ['show', '显示']]],
      ['remoteColor', '难度颜色', [['text', '文字颜色'], ['background', '背景颜色'], ['none', '不着色']]]]) {
      const label = el('label', {}, text + ' '), select = el('select', { name: key });
      for (const [value, title] of choices) select.append(el('option', { value }, title));
      select.value = settings[key]; label.append(select); form.append(label);
    }
    const advanced = el('details', { id: 'exhloj-attend-options' }); advanced.open = focus === 'attendance';
    advanced.append(el('summary', {}, '自动报名与请求参数'));
    for (const [key, title, min, max] of [['helperDelay', '请求间隔（毫秒）', 100, 5000], ['helperPageLimit', '每类列表最多页数', 1, 1000], ['helperRequestLimit', '单次任务最多请求数', 10, 10000], ['autoAttendInterval', '自动报名检查间隔（秒）', 10, 86400]]) {
      const label = el('label', {}, title + ' '); label.append(el('input', { type: 'number', name: key, value: settings[key], min, max, required: true })); advanced.append(label);
    }
    for (const [key, title] of [['autoAttend', '启用自动报名（只处理下方明确配置的目标）']]) {
      const label = el('label'), input = el('input', { type: 'checkbox', name: key }); input.checked = settings[key]; label.append(input, title); advanced.append(label);
    }
    for (const [key, title, placeholder] of [['autoAttendTargets', '报名目标，每行 域ID/contest 或 域ID/homework', 'system/contest'], ['autoAttendTitle', '标题必须包含（留空不限）', ''], ['autoAttendRules', '允许的赛制，逗号分隔（留空不限）', 'oi,acm']]) {
      const label = el('label', {}, title); const input = el('input', { type: 'text', class: 'exhloj-source-input', name: key, value: settings[key], placeholder });
      if (key === 'autoAttendTargets') { const field = el('textarea', { name: key, placeholder }); field.value = settings[key]; label.append(field); } else label.append(input);
      advanced.append(label);
    }
    advanced.append(el('p', {}, '保存后保持 OJ 登录，并开着一个 OJ 页面，自动报名才会运行。'));
    form.append(advanced, button('保存设置', 'save-settings'), button('刷新页面', 'reload'));
    body.append(form, button('验证码识别记录', 'captcha-history'));
    if (focus === 'attendance') advanced.scrollIntoView({ block: 'start' });
    if (focus === 'editors') form.elements.cph.focus();
  }
  function openDataTools() {
    const body = modal('数据与备份', 'data');
    body.append(el('h3', {}, '备份'), el('p', {}, '备份包括设置、题源配置、用户资料和 Rating。数据保存在当前浏览器中。'), button('导出完整备份', 'export'));
    if (settings.userModule) body.append(button('仅导出用户与 Rating', 'user-export'));
    body.append(el('h3', {}, '恢复'), el('p', {}, '选择备份文件或粘贴 JSON 后导入。支持本版及兼容的旧版 JSON 备份。'));
    body.append(el('input', { type: 'file', accept: '.json,application/json', id: 'exhloj-local-import-file', 'aria-label': '选择 JSON 备份' }));
    body.append(el('textarea', { id: 'exhloj-local-import', placeholder: '在此粘贴 JSON 备份', 'aria-label': '导入 JSON' }));
    body.append(button('导入备份', 'import'), button('查看备份内容', 'view-cache'));
    const details = el('details'); details.append(el('summary', {}, '兼容与故障信息'), button('读取同一脚本的旧缓存', 'legacy'));
    details.append(el('pre', {}, JSON.stringify({ version: VERSION, page: pageName(), domain: domainId(),
      hasUiContext: !!page.UiContext, hasHydro: !!page.Hydro, lastPageError }, null, 2)));
    body.append(details);
  }

  async function copyText(text) {
    if (typeof text !== 'string' || !text.length) throw new Error('未找到可复制的原始 Markdown');
    try { await navigator.clipboard.writeText(text); }
    catch {
      const area = el('textarea', { readonly: '', style: 'position:fixed;left:-10000px;top:0' }); area.value = text;
      document.body.append(area); area.select();
      const ok = document.execCommand('copy'); area.remove();
      if (!ok) {
        const body = modal('复制 Markdown');
        const field = el('textarea', { 'aria-label': 'Markdown 原文' }); field.value = text; body.append(field);
        field.focus(); field.select();
        notify('浏览器拒绝自动复制，请按 Ctrl+C'); return;
      }
    }
    notify('已复制 Markdown');
  }
  function markdownContent(content) {
    if (typeof content !== 'string') {
      if (isObject(content)) return content.zh || content['zh-CN'] || Object.values(content).find(v => typeof v === 'string') || '';
      return '';
    }
    try { const parsed = JSON.parse(content); if (isObject(parsed)) return markdownContent(parsed); } catch {}
    return content;
  }

  let route = location.href, routeOwner = String(user()._id || 0), routeName = pageName(), routeDomain = domainId();
  let routeEpoch = 0, contextBody = {}, pageRequest, lastPageError = '';
  function current(name) { syncPageContext(); return contextBody[name] ?? ui()[name]; }
  async function requestJSON(path = location.href, options = {}) {
    const url = new URL(path, location.href);
    if (url.origin !== location.origin) throw new Error('只允许请求当前 OJ');
    const abort = new AbortController(), timer = setTimeout(() => abort.abort(), 12000);
    const cancel = () => abort.abort();
    if (options.signal?.aborted) cancel();
    options.signal?.addEventListener('abort', cancel, { once: true });
    try {
      const response = await fetch(url.href, { ...options, credentials: 'same-origin', redirect: 'error', cache: 'no-store',
        signal: abort.signal, headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', ...options.headers } });
      if (response.status === 401) throw new Error('OJ 接口返回 HTTP 401；请在原站确认登录状态后重试');
      if (response.status === 403) throw new Error('OJ 接口返回 HTTP 403；请确认当前账号的页面访问权限');
      if (!response.ok) throw new Error(`OJ 接口返回 HTTP ${response.status}`);
      const body = await response.json();
      if (!isObject(body) || body.error) throw new Error(body.error?.message || 'OJ 返回了无效页面数据');
      return body;
    } catch (error) {
      if (error.name === 'AbortError') throw new Error(options.signal?.aborted ? '任务已取消' : 'OJ 接口请求超时');
      if (error instanceof SyntaxError) throw new Error('OJ 没有返回 JSON；请检查登录状态或站点版本');
      throw error;
    } finally { clearTimeout(timer); options.signal?.removeEventListener('abort', cancel); }
  }
  async function loadPage() {
    // 点击可能早于 120 ms 的 DOM 刷新；先同步上下文，避免复用上一页面或账号的请求。
    syncPageContext();
    if (!pageRequest) {
      const epoch = routeEpoch, address = route, owner = routeOwner, name = routeName;
      const stillCurrent = () => epoch === routeEpoch && address === location.href &&
        owner === String(user()._id || 0) && name === pageName();
      const request = requestJSON(address).then(body => {
        if (!stillCurrent()) throw new Error('页面或账号已切换，请在新页面重试');
        contextBody = body; lastPageError = ''; return body;
      }).catch(error => {
        if (stillCurrent()) lastPageError = error.message;
        // 只释放自己的失败请求；用户可再次点击，不增加后台重试或清理站点会话。
        if (pageRequest === request) pageRequest = undefined;
        throw error;
      });
      pageRequest = request;
    }
    return pageRequest;
  }

  function installMenu() {
    const menu = $('#menu-nav-user');
    if (menu && !$('.exhloj-local-menu', menu)) {
      const li = el('li', { class: 'menu__item exhloj-local-menu' });
      const link = el('a', { class: 'menu__link', href: '#exhloj-settings', 'data-exh-action': 'settings' }, '⚙ Extend HLOJ');
      li.append(link);
      const anchor = $$('li', menu).find(item => $('a', item)?.getAttribute('href')?.replace(/\/$/, '').endsWith('/file'));
      if (anchor) anchor.after(li); else menu.append(li);
      broadcast('menu.open');
    }
    if (enabled('cleanMenu') && menu) {
      for (const link of $$('a[href]', menu)) {
        if ((link.getAttribute('href') || '').includes('Error: No route found for name:')) link.closest('li')?.remove();
      }
    }
    // 清除旧版分散插入的工具项，用户菜单只保留一个插件入口。
    for (const item of $$('[data-exh-work-menu]', menu || document)) item.remove();
  }
  const mainNav = 'nav.nav .nav__list--main, #menu .nav__list--main';
  const sideMenus = '.section--problem-sidebar, .section--contest-sidebar, .section--homework-sidebar, .medium-3.columns, .section.side';
  const navSections = [
    ['hideNavProblems', /^\/(?:p|problem|problems)$/, /^(?:题库|題庫|problems?|problem set)$/i],
    ['hideNavTraining', /^\/(?:training|trainings)$/, /^(?:训练|訓練|training|trainings)$/i],
    ['hideNavDiscussion', /^\/(?:discuss|discussion|discussions)$/, /^(?:讨论|討論|discussions?)$/i],
    ['hideNavRecords', /^\/(?:record|records|submissions)$/, /^(?:评测记录|评测纪录|評測記錄|評測紀錄|records?|submissions?|judge records?)$/i],
  ];
  const menuText = node => (node?.textContent || '').normalize('NFKC').replace(/\s+/g, ' ').trim();
  function menuPath(link) {
    const href = link.getAttribute('href'); if (!href || href.startsWith('#')) return null;
    try {
      const url = new URL(href, location.href);
      return url.origin === location.origin ? url.pathname.replace(/^\/d\/[^/]+(?=\/|$)/, '').replace(/\/+$/, '') : null;
    } catch { return null; }
  }
  function zeroMenuKey(link, row) {
    const match = /^(讨论|討論|discussions?|题解|題解|solutions?)(?:\s*\(\s*(\d+)\s*\)|\s*(\d+))?$/i.exec(menuText(link));
    if (!match || !/^0+$/.test(match[2] ?? match[3] ?? link.dataset.count ?? row.dataset.count ?? '')) return '';
    return /^(讨论|討論|discussions?)$/i.test(match[1]) ? 'hideEmptyDiscussion' : 'hideEmptySolution';
  }
  function currentSimilarityActivity() {
    const name = pageName(), path = location.pathname.replace(/^\/d\/[^/]+(?=\/|$)/, '');
    const route = path.match(/^\/(?:discuss\/)?(homework|contest)\/([^/]+)/);
    if (route) return { kind: route[1], id: route[2] };
    if (/^\/(?:homework|contest)\/?$/.test(path) || /^(?:homework|contest)_main$/.test(name)) return null;
    const pageKind = name.match(/^(homework|contest)_/)?.[1];
    const doc = ui().tdoc, docId = String(doc?.docId || doc?._id || '');
    const tid = new URLSearchParams(location.search).get('tid'), id = tid || docId;
    if (!pageKind && !(isProblemPage(name) && tid && tid === docId && doc?.rule === 'homework')) return null;
    const kind = docId === id && doc?.rule === 'homework' ? 'homework' : pageKind;
    return id ? { kind, id } : null;
  }
  function isSimilarityEntry(link, activity) {
    if (/^(?:(?:代码|代碼|程式碼)\s*(?:相似度|查重)(?:查询|查詢|检查|檢查|检测|檢測)?|(?:code\s+)?(?:similarity|plagiarism)(?:\s+(?:query|check(?:er)?|report))?)(?:$|\s*[(（])/i.test(menuText(link))) return true;
    const path = menuPath(link) || '', route = path.match(/^\/(homework|contest)\/([^/]+)\/(?:hydroac-sim|sim|moss|plagiarism|(?:code[-_])?similarity)$/i);
    // Homework can use the shared contest similarity route on Hydro.
    return !!route && route[2] === activity.id && (route[1] === activity.kind || activity.kind === 'homework' && route[1] === 'contest');
  }
  function similarityAccess(link, row, activity) {
    let granted = false;
    for (const node of new Set([link, row])) {
      if (node.matches(':disabled,.disabled,[aria-disabled="true"]') ||
          /无权限|没有权限|没有查看权限|权限不足|無權限|權限不足|permission denied|access denied|no permission/i.test([node.title, node.getAttribute('aria-label'), menuText(link)].join(' '))) return false;
      for (const value of [node.dataset.canViewSimilarity, node.dataset.canAccess, node.dataset.permissionStatus]) {
        if (value === 'false' || value === 'denied') return false;
        if (value === 'true' || value === 'allowed') granted = true;
      }
    }
    // Only use explicit permissions for the viewer and the current activity; an active link alone does not grant access.
    const context = ui(), doc = context.tdoc, viewer = context.viewerId ?? context.tsdoc?.uid;
    if (viewer != null && String(viewer) === String(user()._id) && String(doc?.docId || doc?._id || '') === activity.id &&
        (!doc?.domainId || doc.domainId === domainId()) && (!doc?.rule || (doc.rule === 'homework') === (activity.kind === 'homework'))) {
      for (const value of [context.canViewSimilarity, context.canViewCodeSimilarity, context.permissions?.canViewSimilarity]) {
        if (value === false) return false;
        if (value === true) granted = true;
      }
    }
    return granted ? true : null;
  }
  function syncMenuVisibility() {
    const hidden = new Set(), touchedMenus = new Set(), marker = 'data-exh-menu-hidden';
    if (settings.ui) {
      for (const nav of $$(mainNav)) for (const link of $$(':scope > li > a, :scope > a.nav__item', nav)) {
        const path = menuPath(link); if (path == null) continue;
        const label = menuText(link);
        const match = navSections.find(([, , names]) => names.test(label)) ||
          (!link.search && !link.hash && navSections.find(([, route]) => route.test(path)));
        if (match && enabled(match[0])) hidden.add(link.parentElement === nav ? link : link.parentElement);
      }
      const activity = currentSimilarityActivity(), problem = isProblemPage() || /^problem_(?:submit|solution|statistics|files)$/.test(pageName());
      for (const link of $$(':is(' + sideMenus + ') :is(a.menu__link,button.menu__link,.menu__item > a,.menu__item > button)')) {
        if (link.closest('.typo,.markdown-body,#exhloj-local-dialog')) continue;
        const row = link.parentElement.matches('li,.menu__item') ? link.parentElement : link;
        let hide = false;
        if ((problem || link.closest('.section--problem-sidebar')) && !/^\/discuss\/(?:contest|homework)\//.test(menuPath(link) || '')) {
          const key = zeroMenuKey(link, row); hide = !!key && enabled(key);
        }
        if (activity && isSimilarityEntry(link, activity)) {
          const access = similarityAccess(link, row, activity);
          hide = access === false || (access === null && !enabled(activity.kind === 'homework' ? 'showUnknownHomeworkSimilarity' : 'showUnknownSimilarity'));
        }
        if (hide) {
          const target = row !== link && $$('a,button', row).length !== 1 ? link : row;
          hidden.add(target);
          if (target.parentElement.matches('ol.menu,ul.menu')) touchedMenus.add(target.parentElement);
        }
      }
      for (const menu of touchedMenus) {
        let hasItem = false, pending = null;
        for (const item of menu.children) {
          if (item.matches('.menu__seperator,.menu__separator')) {
            if (!hasItem || pending) hidden.add(item); else pending = item;
          } else if (!hidden.has(item) && !item.hidden) { hasItem = true; pending = null; }
        }
        if (pending) hidden.add(pending);
      }
    }
    for (const node of $$('[data-exh-menu-hidden]')) if (!hidden.has(node)) node.removeAttribute(marker);
    for (const node of hidden) if (!node.hasAttribute(marker)) node.setAttribute(marker, '');
  }
  function niceSize(value) {
    const size = Number(value);
    if (value == null || value === '' || !Number.isFinite(size) || size < 0) return '—';
    if (size < 1024) return `${size} B`;
    const n = Math.min(3, Math.floor(Math.log(size) / Math.log(1024)));
    return `${(size / 1024 ** n).toFixed(1)} ${['B', 'KiB', 'MiB', 'GiB'][n]}`;
  }
  let homeworkStarted = false, recordStarted = false, solutionStarted = false;
  function mainColumn() { return $('.main .medium-9.columns, .medium-9.columns, main, .main'); }
  function profileEntryTarget() {
    const primary = $('.main > .row > .medium-9.columns') || $('main, .main');
    if (!primary) return null;
    const header = $('.profile-header', primary);
    return (header && ($('.profile-header__contact-bar', header) || $('.profile-header__main', header) || header)) || primary;
  }
  async function homework() {
    if (homeworkStarted || !mainColumn()) return;
    homeworkStarted = true;
    const epoch = routeEpoch;
    try {
      let tdoc = current('tdoc');
      if (!tdoc?.title) { await loadPage(); tdoc = current('tdoc'); }
      if (epoch !== routeEpoch || !enabled('homework') || !tdoc) return;
      const heading = $('.medium-9.columns > .section:first-child .section__header h1, .medium-9.columns h1, main h1');
      const title = `${translate('Homework Introduction')} - ${tdoc.title || ''}`;
      if (heading && heading.textContent !== title) heading.textContent = title;
      broadcast('homework_detail.prepare', tdoc);
    } catch (error) { if (epoch === routeEpoch) notify(`作业增强：${error.message}`, true); }
  }
  function scoreboard() {
    for (const rank of $$('td.col--rank')) {
      const text = rank.textContent.trim();
      if (/^[123]$/.test(text)) {
        const medal = el('span', { class: 'exhloj-local-medal', title: `第 ${text} 名`, 'aria-label': `第 ${text} 名` }, ['', '🥇', '🥈', '🥉'][+text]);
        rank.replaceChildren(medal);
      }
    }
    const title = $('h2.text-center');
    if (title && !$('a', title) && /\/scoreboard\/?$/.test(location.pathname)) {
      const link = el('a', { href: location.pathname.replace(/\/scoreboard\/?$/, '') }, title.textContent);
      title.replaceChildren(link);
    }
    if (pageName() !== 'homework_scoreboard') return;
    for (const table of $$('.section__table-container > .data-table, table[data-exh-scoreboard]')) {
      const first = new Map(), winners = new Set();
      for (const row of $$('tbody > tr', table)) {
        [...row.children].forEach((cell, index) => {
          if (!cell.matches('td.col--problem')) return;
          const text = cell.textContent.trim();
          if (!text || text.split('\n')[0].includes('-')) return;
          const id = $('a[href*="/record/"]', cell)?.getAttribute('href')?.match(/\/record\/([\da-f]{24})(?:[/?#]|$)/i)?.[1];
          if (!id) return;
          const time = parseInt(id.slice(0, 8), 16);
          if (!first.has(index) || time < first.get(index).time) first.set(index, { time, cells: [cell] });
          else if (time === first.get(index).time) first.get(index).cells.push(cell);
        });
      }
      for (const { cells } of first.values()) for (const cell of cells) winners.add(cell);
      for (const cell of $$('td.col--problem', table)) {
        const wanted = winners.has(cell);
        if (cell.classList.contains('exhloj-local-earliest') !== wanted) cell.classList.toggle('exhloj-local-earliest', wanted);
        if (wanted && !$('.exhloj-local-earliest-label', cell)) {
          cell.dataset.exhEarliest = '1';
          cell.append(el('span', { class: 'exhloj-local-earliest-label', title: '本页可见记录中的最早提交（秒级，同秒并列）；不保证为 AC', 'aria-label': '本页最早提交' }, ' ◷'));
        } else if (!wanted && cell.dataset.exhEarliest) {
          delete cell.dataset.exhEarliest; $('.exhloj-local-earliest-label', cell)?.remove();
        }
      }
    }
  }

  const isProblemPage = (name = pageName()) => name === 'problem_detail' || name.endsWith('detail_problem');
  const hiddenContestSource = () => pageName() === 'contest_detail_problem' &&
    (settings.remoteContest === 'hide' || (settings.remoteContest === 'shortcut' && !contestRevealed));
  function titleLocation() {
    const column = $('.main .medium-9.columns') || $('.main .medium-12.columns') || $('.medium-9.columns') || $('main') || $('.main');
    if (!column) return {};
    const tags = isProblemPage() && $('.problem__tags', column);
    const section = tags && tags.closest('.section');
    const header = (section && $('.section__header', section)) || $$('.section__header', column).find(node =>
      !node.closest('[data-exh-files-in-helper],#exhloj-local-remote-content') && $('h1,h2,.section__title', node));
    const heading = !header && $$('h1,h2,.section__title', column).find(node => !node.closest('.typo,#exhloj-local-remote-content'));
    return { column, tags, header, heading };
  }
  function remoteActions(state) {
    const items = [], origin = state?.origin;
    if (origin?.luoguId || origin?.type === 'codeforces') items.push(['读取 / 刷新难度', 'remote-meta']);
    if (origin?.luoguId) items.push([state.showStatement ? '收起题面 / 翻译' : '题面 / 翻译', 'remote-statement'],
      [state.showSolutions ? '收起洛谷题解' : '查看洛谷题解', 'remote-solutions'], ['导出已加载内容', 'remote-export']);
    return items;
  }
  function titleModel() {
    const groups = [], name = pageName(); let label, note = '', view = '';
    if (isProblemPage(name)) {
      label = '题目工具';
      const local = [['markdown', '复制题面 Markdown', 'problem-copy'], ['cph', '发送到 CPH', 'cph'], ['editor', '发送到 CP Editor', 'editor']];
      groups.push(local.filter(([key]) => enabled(key)).map(([, ...item]) => item));
      if (settings.remote && !hiddenContestSource() && remoteState) {
        view = remoteState.id;
        groups.push([...remoteActions(remoteState), ['按题意搜索原题', 'remote-search'], ['配置题源', 'remote-config']]);
        note = remoteState.origin?.type === 'none' ? '已停用此题的自动题源识别' : remoteState.messages.join('；');
      } else if (settings.remote && hiddenContestSource() && settings.remoteContest === 'shortcut') note = '按 Ctrl+Q 显示比赛题源';
      if (settings.ui && groups.some(group => group.length)) groups.push([['编辑器设置', 'editor-settings']]);
    } else if (['contest_main', 'contest_detail', 'contest_scoreboard', 'homework_main', 'homework_detail', 'homework_scoreboard'].includes(name)) {
      label = name.startsWith('homework') ? '作业工具' : '比赛工具';
      if (name === 'homework_main' && settings.homeworkPlanner) groups.push([['补题计划', 'homework-plan-open']]);
      if (settings.userModule && name.startsWith('contest')) {
        const rating = [], target = contestContext();
        if (name !== 'contest_main' && ratedContestPath(target.domain + '/' + target.id, false)) rating.push(['加入 Rating 并结算', 'user-rate-current']);
        groups.push([...rating, ['时间轴结算', 'user-timeline'], ['Rating 记录与命令', 'user-rated']]);
      }
      if (settings.contestHelper && !name.endsWith('_main')) groups.push([[name.startsWith('homework') ? '作业助手' : '比赛助手', 'contest-helper']]);
    }
    return { label, groups: groups.filter(group => group.length), note, view };
  }
  let titleTrigger, titlePopup, titleHost, titleSignature;
  function closeTitleMenu(restore = false) {
    if (!titlePopup) return;
    titlePopup.remove(); titlePopup = undefined; titleSignature = '';
    titleTrigger?.setAttribute('aria-expanded', 'false'); titleTrigger?.removeAttribute('aria-controls');
    if (restore) titleTrigger?.focus({ preventScroll: true });
  }
  function removeTitleTools() {
    closeTitleMenu(); titleTrigger?.remove(); titleTrigger = undefined;
    titleHost?.classList.remove('exhloj-title-host'); titleHost = undefined;
  }
  function positionTitleMenu() {
    if (!titlePopup) return;
    const a = titleTrigger.getBoundingClientRect(), w = document.documentElement.clientWidth, h = window.innerHeight, pad = 6;
    if (!titleTrigger.isConnected || a.bottom < 0 || a.top > h) { closeTitleMenu(); return; }
    const below = h - a.bottom - pad * 2, above = a.top - pad * 2;
    const flip = below < titlePopup.scrollHeight + 2 && above > below;
    titlePopup.style.maxHeight = Math.max(40, flip ? above : below) + 'px';
    titlePopup.style.left = Math.max(pad, Math.min(w - titlePopup.offsetWidth - pad, a.right - titlePopup.offsetWidth)) + 'px';
    titlePopup.style.top = Math.max(pad, flip ? a.top - pad - titlePopup.offsetHeight : a.bottom + pad) + 'px';
  }
  function paintTitleMenu(model) {
    if (!titlePopup) return;
    const signature = JSON.stringify(model);
    if (signature !== titleSignature) {
      const focus = titlePopup.contains(document.activeElement) && document.activeElement.dataset.exhAction;
      const fragment = document.createDocumentFragment();
      model.groups.forEach((group, index) => {
        if (index) fragment.append(el('div', { role: 'separator' }));
        for (const [text, action] of group) fragment.append(el('button', { type: 'button', role: 'menuitem', tabindex: '-1',
          'data-exh-action': action, ...(model.view && action.startsWith('remote-') ? { 'data-remote-view': model.view } : {}) }, text));
      });
      if (model.note) fragment.append(el('div', { class: 'exhloj-remote-status', role: 'status' }, model.note));
      titlePopup.replaceChildren(fragment); titleSignature = signature;
      if (focus) ($$('button', titlePopup).find(node => node.dataset.exhAction === focus) || $('button', titlePopup))?.focus({ preventScroll: true });
    }
    positionTitleMenu();
  }
  function showTitleMenu(last = false) {
    syncPageContext(); syncTitleTools();
    if (!titleTrigger?.isConnected) return;
    if (!titlePopup) {
      titlePopup = el('div', { id: 'exhloj-title-popup', role: 'menu', 'aria-labelledby': 'exhloj-title-toggle' });
      document.body.append(titlePopup); titleTrigger.setAttribute('aria-controls', titlePopup.id); titleTrigger.setAttribute('aria-expanded', 'true');
    }
    paintTitleMenu(titleModel());
    if (titlePopup) $$('button', titlePopup).at(last ? -1 : 0)?.focus({ preventScroll: true });
  }
  function syncTitleTools() {
    const model = titleModel();
    if (!model.groups.length) { removeTitleTools(); return; }
    const { column, header, heading } = titleLocation();
    if (!column) { removeTitleTools(); return; }
    if (!titleTrigger) {
      titleTrigger = el('button', { type: 'button', id: 'exhloj-title-toggle', 'aria-haspopup': 'menu', 'aria-expanded': 'false' });
      titleTrigger.addEventListener('click', () => titlePopup ? closeTitleMenu(true) : showTitleMenu());
    }
    if (titleTrigger.textContent !== model.label) titleTrigger.textContent = model.label;
    if (titleHost !== header) { titleHost?.classList.remove('exhloj-title-host'); titleHost = header; }
    titleTrigger.classList.toggle('exhloj-title-fallback', !header);
    if (header) {
      header.classList.add('exhloj-title-host');
      if (titleTrigger.parentNode !== header) header.append(titleTrigger);
    } else if (!titleTrigger.isConnected || titleTrigger.parentNode !== (heading?.parentNode || column)) {
      if (heading) heading.before(titleTrigger); else column.prepend(titleTrigger);
    }
    paintTitleMenu(model);
  }
  document.addEventListener('pointerdown', event => {
    if (titlePopup && !titlePopup.contains(event.target) && !titleTrigger.contains(event.target)) closeTitleMenu();
  }, true);
  document.addEventListener('focusin', event => {
    if (titlePopup && !titlePopup.contains(event.target) && event.target !== titleTrigger) closeTitleMenu();
  });
  document.addEventListener('keydown', event => {
    if (event.target === titleTrigger && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault(); showTitleMenu(event.key === 'ArrowUp'); return;
    }
    if (!titlePopup) return;
    if (event.key === 'Escape') { event.preventDefault(); closeTitleMenu(true); return; }
    if (!titlePopup.contains(event.target)) return;
    if (event.key === 'Tab') { closeTitleMenu(true); return; }
    const nodes = $$('button', titlePopup), index = nodes.indexOf(document.activeElement);
    const next = { ArrowDown: (index + 1) % nodes.length, ArrowUp: (index + nodes.length - 1) % nodes.length, Home: 0, End: nodes.length - 1 }[event.key];
    if (next !== undefined) { event.preventDefault(); nodes[next]?.focus({ preventScroll: true }); }
  });
  window.addEventListener('resize', positionTitleMenu);
  document.addEventListener('scroll', event => { if (titlePopup && event.target !== titlePopup) positionTitleMenu(); }, true);
  async function problemDocument(needConfig = false) {
    if (!current('pdoc')?.content || (needConfig && !current('pdoc')?.config)) await loadPage();
    const pdoc = current('pdoc');
    if (!pdoc) throw new Error('页面未提供题目资料');
    return pdoc;
  }
  function samples() {
    const result = [];
    for (const input of $$('code[class*="language-input"]')) {
      const suffix = [...input.classList].find(c => /^language-input\d*$/.test(c))?.replace('language-input', '');
      if (suffix === undefined) continue;
      const output = $(`code.language-output${suffix}`);
      if (output) result.push({ input: input.textContent, output: output.textContent });
    }
    if (!result.length) {
      const inputs = $$('.sample .input pre, .sample-input pre');
      const outputs = $$('.sample .output pre, .sample-output pre');
      inputs.forEach((input, i) => { if (outputs[i]) result.push({ input: input.textContent, output: outputs[i].textContent }); });
    }
    return result;
  }
  async function cphPayload() {
    const pdoc = await problemDocument(true), config = isObject(pdoc.config) ? pdoc.config : {};
    const tdoc = current('tdoc');
    const oj = location.hostname === 'oj.hailiangedu.com' ? 'HLOJ' : location.hostname.includes('nfls') ? 'NFLSOJ' : 'OIFHA';
    const subType = typeof config.subType === 'string' ? config.subType : '';
    const fileBase = /^[\w.-]+$/.test(subType) ? subType : '';
    const problemId = pdoc._id || pdoc.docId || pdoc.pid || location.pathname;
    return { name: pdoc.title || document.title, group: oj + (tdoc?.title ? ` - ${tdoc.title}` : ''),
      url: location.href, interactive: config.type === 'interactive',
      memoryLimit: Number(config.memoryMax ?? config.memoryLimit) || 256,
      timeLimit: Number(config.timeMax ?? config.timeLimit) || 1000,
      tests: samples(), testType: 'single', input: fileBase ? { type: 'file', fileName: `${fileBase}.in` } : { type: 'stdin' },
      output: fileBase ? { type: 'file', fileName: `${fileBase}.out` } : { type: 'stdout' }, languages: {},
      // 每次点击只发送一道题，所以接收端的批次大小也必须是 1。
      batch: { id: `${oj}/${domainId()}/${problemId}/${Date.now()}`, size: 1 } };
  }
  function sendLocal(port, payload) {
    return new Promise((resolve, reject) => {
      let finished = false;
      const fail = message => { if (!finished) { finished = true; reject(new Error(message)); } };
      const timer = setTimeout(() => fail(`本机 ${port} 端口连接超时`), 6000);
      const done = fn => value => { if (finished) return; clearTimeout(timer); fn(value); };
      try {
        GM_xmlhttpRequest({ method: 'POST', url: `http://localhost:${port}/`, timeout: 5000,
          headers: { 'Content-Type': 'application/json' }, data: JSON.stringify(payload),
          onload: done(response => { if ([200, 201, 202, 204].includes(response.status)) { finished = true; resolve(); }
            else fail(`本机接收端返回 HTTP ${response.status}`); }),
          onerror: done(() => fail(`无法连接 localhost:${port}，请先启动对应扩展并允许本机连接`)),
          ontimeout: done(() => fail(`本机 ${port} 端口连接超时`)), onabort: done(() => fail('本机请求已取消')) });
      } catch (error) { clearTimeout(timer); fail(error.message); }
    });
  }

  async function solutionTools() {
    if (solutionStarted) return;
    const entries = $$('ul.dczcomments__list.view--solution > li.dczcomments__item > div.media, .solution-section .media');
    if (!entries.length) return;
    solutionStarted = true;
    // 原文在点击时才读取，初次打开题解页不额外抓取内容。
    for (const entry of entries) {
      if (!$('.typo.richmedia', entry) || $('[data-exh-action="solution-copy"]', entry)) continue;
      const raw = $('[data-raw-url]', entry)?.getAttribute('data-raw-url') || '';
      const id = entry.closest('[data-doc-id]')?.getAttribute('data-doc-id') || raw.replace(/\/raw\/?$/, '').split('/').pop() || '';
      const tool = button('复制 Markdown', 'solution-copy', { 'data-solution-id': id });
      ($('.media__left.top', entry) || entry).append(tool);
    }
    solutionStarted = false;
  }
  async function copySolution(control) {
    const id = control.dataset.solutionId;
    let docs = current('psdocs');
    if (!Array.isArray(docs)) { await loadPage(); docs = current('psdocs'); }
    const doc = docs?.find(item => String(item._id ?? item.docId) === id);
    if (!doc || typeof doc.content !== 'string') throw new Error('没有找到这篇题解的 Markdown（可能没有查看权限）');
    await copyText(doc.content);
  }

  function avatarTools() {
    if ($('#exhloj-local-avatar')) return;
    const target = $('.main .medium-10.columns > .section:first-child, .main .section, main');
    if (!target) return;
    const section = el('div', { id: 'exhloj-local-avatar', class: 'section__body typo' });
    section.append(el('h3', {}, '链接头像'), el('p', {}, '填入图片的 HTTP(S) 链接，或“我的文件”中的 /file/... 路径。点击保存后更新 OJ 头像。'));
    const label = el('label', {}, '图片链接');
    label.append(el('input', { class: 'textbox', type: 'text', name: 'exhloj-local-avatar-url', placeholder: `/file/${user()._id || ''}/avatar.png` }));
    section.append(label, button('保存头像', 'avatar-save')); target.append(section);
  }
  async function saveAvatar() {
    const input = $('[name="exhloj-local-avatar-url"]');
    const value = input?.value.trim();
    if (!value) throw new Error('请填写头像链接');
    const url = new URL(value, location.origin);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('头像必须是普通 HTTP(S) 链接');
    const payload = { avatar: `url:${url.href}` };
    const csrf = $('input[name="_csrf"]')?.value || $('meta[name="csrf-token"]')?.content;
    if (csrf) payload._csrf = csrf;
    const body = await requestJSON('/home/avatar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    if (!body.url) throw new Error('服务器未确认头像更新，请检查链接或站点兼容性');
    notify('头像已更新，刷新页面查看');
  }

  // captcha: 原 1.16.1 的 137 个字形特征；只识别本机页面已有的 SVG。
  const CAPTCHA_GLYPHS = {"986":["I","l"],"998":["1"],"1068":["I","l"],"1081":["1"],"1082":["v"],"1130":["Y"],"1134":["Y"],"1172":["v"],"1224":["Y"],"1274":["L","y"],"1298":["V"],"1311":["V"],"1360":["i"],"1380":["L","y"],"1406":["V"],"1473":["i"],"1478":["T"],"1491":["r"],"1598":["N","X"],"1601":["T"],"1604":["X"],"1610":["J","x"],"1613":["x"],"1614":["N"],"1615":["r","N"],"1616":["N"],"1617":["N"],"1618":["N"],"1634":["k"],"1637":["k"],"1694":["z","t"],"1706":["K"],"1709":["K"],"1731":["X","N"],"1744":["x","J"],"1754":["F"],"1770":["k"],"1835":["z","t"],"1838":["u"],"1840":["A"],"1844":["A"],"1848":["K"],"1850":["Z"],"1853":["Z"],"1886":["h"],"1900":["F"],"1922":["H"],"1928":["H"],"1960":["P"],"1991":["u"],"1993":["A"],"1996":["D"],"2004":["Z"],"2018":["w"],"2035":["w"],"2042":["7"],"2043":["h"],"2080":["j"],"2082":["H"],"2104":["R"],"2107":["R"],"2123":["P"],"2140":["4"],"2162":["D"],"2164":["O"],"2183":["w"],"2198":["n","C"],"2199":["C"],"2200":["C"],"2201":["C"],"2202":["C"],"2210":["f"],"2212":["7"],"2246":["E"],"2253":["j"],"2260":["o"],"2272":["d"],"2279":["R","M"],"2282":["M"],"2294":["U"],"2301":["U"],"2310":["W"],"2318":["4","W"],"2321":["M"],"2332":["a"],"2344":["O"],"2345":["W"],"2346":["W"],"2366":["s"],"2380":["b"],"2381":["n","C"],"2382":["0"],"2394":["f"],"2433":["E"],"2448":["o"],"2461":["d"],"2464":["p"],"2466":["M"],"2485":["U"],"2498":["c"],"2501":["e"],"2503":["W"],"2512":["q"],"2526":["a"],"2546":["2"],"2563":["s"],"2578":["b"],"2580":["0"],"2606":["5"],"2632":["6"],"2669":["p"],"2706":["c"],"2709":["e"],"2721":["q"],"2758":["2"],"2800":["9"],"2823":["5"],"2851":["6"],"3033":["9"],"3038":["S"],"3054":["B"],"3160":["g"],"3244":["Q"],"3254":["Q"],"3266":["G"],"3291":["S"],"3308":["B"],"3414":["8"],"3423":["g"],"3514":["Q"],"3538":["G"],"3663":["m"],"3667":["m"],"3698":["8"],"3878":["3"],"3968":["m"],"4201":["3"]};
  const CAPTCHA_RULES = {
    986: ['minY', 13, 'I', 'l'], 1068: ['minY', 13, 'I', 'l'],
    1274: ['moveY', 30, 'y', 'L'], 1380: ['moveY', 30, 'y', 'L'],
    1610: ['minY', 19, 'x', 'J'], 1744: ['minY', 19, 'x', 'J'],
    1615: ['minY', 18, 'r', 'N'], 2198: ['minY', 19, 'n', 'C'],
    2381: ['minY', 19, 'n', 'C'], 2318: ['width', 30, 'W', '4'],
    1598: ['minY', 13, 'X', 'N'], 1731: ['minY', 13, 'X', 'N'],
    1694: ['minY', 22, 'z', 't'], 1835: ['minY', 22, 'z', 't'],
    2279: ['minY', 13, 'R', 'M'],
  };
  function recognizeCaptcha(svg) {
    if (typeof svg !== 'string' || svg.length > 150000) return { answer: '', lengths: [] };
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    if (doc.querySelector('parsererror')) return { answer: '', lengths: [] };
    const paths = [...doc.querySelectorAll('path[d]')].map(p => p.getAttribute('d')).filter(d => d.length > 450);
    paths.sort((a, b) => Number(a.match(/[\d.]+/)?.[0]) - Number(b.match(/[\d.]+/)?.[0]));
    const letters = paths.map(d => {
      const rule = CAPTCHA_RULES[d.length];
      if (!rule) return CAPTCHA_GLYPHS[d.length]?.length === 1 ? CAPTCHA_GLYPHS[d.length][0] : '';
      const nums = (d.match(/\d+(?:\.\d*)?/g) || []).map(Number);
      const xs = nums.filter((_, i) => i % 2 === 0), ys = nums.filter((_, i) => i % 2 === 1);
      const value = rule[0] === 'minY' ? Math.min(...ys) : rule[0] === 'width' ? Math.max(...xs) - Math.min(...xs) :
        Number(d.match(/M(\d+(?:\.\d*)?)\s+(\d+(?:\.\d*)?)/)?.[2]);
      return Number.isFinite(value) ? value > rule[1] ? rule[2] : rule[3] : '';
    });
    return { answer: paths.length >= 3 && paths.length <= 8 && letters.every(Boolean) ? letters.join('') : '', lengths: paths.map(d => d.length) };
  }
  const captchaStates = new WeakMap();
  function captchaGroup(input) {
    const form = input.closest('form');
    const controls = 'input:not([type="hidden"]),textarea,select,button[type="submit"],button:not([type])';
    const safe = node => node !== form && node !== document.body &&
      !(node !== input && node.matches(controls)) && !$$(controls, node).some(control => control !== input);
    let anchor = input;
    for (let node = input.parentElement; node && node !== form && node !== document.body; node = node.parentElement) {
      if (!safe(node)) break;
      if (node === input.parentElement || node.matches('.row,.form__item,.form-group,.field,.captcha,[data-captcha]')) anchor = node;
    }
    const dedicated = $$('.captcha,.captcha-container,.captcha-image,.captcha__image,[data-captcha]', form || anchor).filter(safe);
    // 选择完整且只含验证码控件的行；其他布局仅折叠输入组与明确标识的验证码图像。
    const nodes = [...new Set([anchor, ...dedicated])];
    return { anchor, targets: nodes.filter(node => !nodes.some(parent => parent !== node && parent.contains(node))) };
  }
  function captchaSVG(input) {
    const group = captchaGroup(input), scope = input.closest('form') || group.anchor;
    const localImages = $$('img[src^="data:image/svg+xml"]', group.anchor);
    const image = localImages[0] || $('img[src^="data:image/svg+xml"]', scope);
    if (image) {
      try {
        const src = image.getAttribute('src');
        return /;base64,/.test(src) ? atob(src.split(',')[1]) : decodeURIComponent(src.slice(src.indexOf(',') + 1));
      } catch {}
    }
    const inline = $('svg.captcha, .captcha svg, svg[data-captcha]', scope) ||
      $$('svg', group.anchor).find(svg => $$('path[d]', svg).filter(path => path.getAttribute('d').length > 450).length >= 3);
    return inline ? new XMLSerializer().serializeToString(inline) : typeof ui().captcha === 'string' ? ui().captcha : '';
  }
  function restoreCaptchaNode(node, original) {
    if (original.value) node.style.setProperty('display', original.value, original.priority);
    else node.style.removeProperty('display');
    node.removeAttribute('data-exhloj-captcha-folded');
    node.removeAttribute('data-exhloj-captcha-display');
  }
  function syncCaptchaTargets(state, group = captchaGroup(state.input)) {
    state.anchor = group.anchor;
    state.styles ||= new Map();
    for (const [node, original] of state.styles) {
      if (!group.targets.includes(node)) { restoreCaptchaNode(node, original); state.styles.delete(node); }
    }
    state.targets = group.targets;
    if (state.collapsed) {
      for (const node of state.targets) {
        if (!node.isConnected) continue;
        if (!state.styles.has(node)) {
          let original = { value: node.style.getPropertyValue('display'), priority: node.style.getPropertyPriority('display') };
          // 原站克隆验证码 DOM 时也可能复制我们的隐藏样式，保留快照才能正确展开。
          try {
            const snapshot = JSON.parse(node.getAttribute('data-exhloj-captcha-display') || 'null');
            if (node.hasAttribute('data-exhloj-captcha-folded') && typeof snapshot?.value === 'string' && ['', 'important'].includes(snapshot.priority)) original = snapshot;
          } catch {}
          state.styles.set(node, original);
          node.setAttribute('data-exhloj-captcha-display', JSON.stringify(original));
        }
        node.setAttribute('data-exhloj-captcha-folded', '');
        node.style.setProperty('display', 'none', 'important');
      }
    }
  }
  function captchaVisible(state, visible) {
    state.collapsed = !visible;
    if (visible) {
      for (const [node, original] of state.styles || []) restoreCaptchaNode(node, original);
      state.styles?.clear();
    } else syncCaptchaTargets(state);
    const toggle = $('[data-exh-action="captcha-toggle"]', state.tools);
    if (toggle) {
      toggle.textContent = visible ? '折叠验证码' : '展开验证码';
      toggle.setAttribute('aria-expanded', String(visible));
    }
  }
  function runCaptcha(force = false) {
    if (!settings.captcha) return;
    for (const input of $$('input[name="captcha"]')) {
      if (input.disabled) continue;
      const svg = captchaSVG(input);
      if (!svg) continue;
      const prior = captchaStates.get(input);
      if (!force && prior?.svg === svg) {
        syncCaptchaTargets(prior);
        if (prior.anchor.nextElementSibling !== prior.tools) prior.anchor.after(prior.tools);
        continue;
      }
      if (prior) { captchaVisible(prior, true); prior.tools.remove(); }
      const result = recognizeCaptcha(svg), tools = el('div', { class: 'exhloj-captcha-tools' });
      const group = captchaGroup(input);
      const state = { svg, tools, result, input, anchor: group.anchor, targets: group.targets, styles: new Map(), collapsed: false }; captchaStates.set(input, state);
      const previousAuto = prior?.filled && prior.result.answer === input.value;
      if (!result.answer && previousAuto) { input.value = ''; input.dispatchEvent(new Event('input', { bubbles: true })); }
      const canFill = result.answer && (force || !input.value || previousAuto);
      state.filled = !!canFill;
      if (canFill) {
        input.value = result.answer;
        input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true }));
        if (settings.captchaRemember) {
          const remember = $('input[name="rememberme"]', input.closest('form') || document);
          if (remember && !remember.checked) { remember.checked = true; remember.dispatchEvent(new Event('change', { bubbles: true })); }
        }
        if (settings.captchaHide) captchaVisible(state, false);
      }
      tools.append(el('span', {}, canFill ? `验证码已填入 ${result.answer}。` : result.answer ? '保留你已输入的验证码。' : '此验证码未识别，请手动输入。'));
      if (result.answer) tools.append(button('折叠验证码', 'captcha-toggle'));
      tools.append(button('重新识别', 'captcha-retry'));
      state.anchor.after(tools);
      captchaVisible(state, !state.collapsed);
      const history = stored(CAPTCHA_KEY, []);
      save(CAPTCHA_KEY, [...(Array.isArray(history) ? history : []).slice(-49), { time: Date.now(), answer: result.answer, lengths: result.lengths }]);
    }
  }
  function showCaptchaHistory() {
    const body = modal('验证码识别记录', 'settings');
    body.append(el('p', {}, '最多保留 50 条本地识别记录，仅含识别结果与字形长度，不保存账号或密码。'));
    const records = stored(CAPTCHA_KEY, []);
    for (const item of (Array.isArray(records) ? records : []).slice().reverse()) {
      body.append(el('p', {}, `${new Date(item.time).toLocaleString()} · ${item.answer || '未识别'} · ${(item.lengths || []).join(', ')}`));
    }
    body.append(button('清空记录', 'captcha-clear'));
  }

  // remote-problem: 站内配置 / 本地映射 + 原站读取，不依赖共享插件服务器。
/* @EXHLOJ_MARKDOWN_VENDOR@ */
/* @EXHLOJ_PINYIN_VENDOR@ */

  const REMOTE_KEY = 'exhloj.local.remote.cache';
  const CF_KEY = 'exhloj.local.cf.ratings';
  const LUOGU_DIFFICULTY_SCALE = 2;
  const LUOGU_DIFFICULTIES = [
    ['暂无评定', '#777'], ['入门', '#fe4c61'], ['普及−', '#d47f00'], ['普及', '#987400'],
    ['普及+/提高−', '#299522'], ['提高', '#147d85'], ['提高+/省选−', '#2385c8'], ['省选/NOI−', '#9d3dcf'], ['NOI/NOI+/CTS', '#0e1d69'],
  ];
  // 旧版的手动选择按颜色保留；原站响应已经使用新版编号。
  const LEGACY_LUOGU_DIFFICULTIES = [0, 1, 2, 3, 4, 6, 7, 8];
  function luoguDifficulty(value) {
    const n = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : NaN;
    return Number.isInteger(n) && n >= 0 && n < LUOGU_DIFFICULTIES.length ? n : undefined;
  }
  function cacheObject() { try { return validateCache(stored(CACHE_KEY, {})); } catch { return {}; } }
  function safeLink(value) {
    try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : ''; }
    catch { return ''; }
  }
  function luoguId(value) {
    const text = String(value || '').trim().replace(/^https:\/\/(?:www\.)?luogu\.com\.cn\/problem\//i, '').split(/[?#]/)[0].replace(/\/$/, '');
    if (/^AT_[\w]+$/i.test(text)) return 'AT_' + text.slice(3).toLowerCase();
    return /^(?:P|B|U|T|CF|SP|UVA)\d+[A-Z]?\d?$/i.test(text) ? text.toUpperCase() : '';
  }
  function cfId(value) {
    let text = String(value || '').trim();
    const url = text.match(/^https:\/\/codeforces\.com\/(?:problemset\/problem\/(\d+)\/([A-Z]\d?)|(?:contest|gym)\/(\d+)\/problem\/([A-Z]\d?))/i);
    if (url) text = (url[1] || url[3]) + (url[2] || url[4]);
    const match = text.match(/^(?:CF|P)?(\d+)\/?([A-Z]\d?)$/i);
    return match ? `CF${match[1]}${match[2].toUpperCase()}` : '';
  }
  function atcoderId(value) {
    let text = String(value || '').trim().replace(/^AT_/i, '').replace(/^atcoder\//i, '');
    const url = text.match(/^https:\/\/atcoder\.jp\/contests\/[\w-]+\/tasks\/([\w-]+)/i);
    if (url) text = url[1];
    if (/^[a-z]+\d+[a-z]\d?$/i.test(text)) text = text.replace(/^([a-z]+\d+)([a-z]\d?)$/i, '$1_$2');
    return /^[a-z][\w-]*_[a-z\d]+$/i.test(text) ? text.toLowerCase() : '';
  }
  function normalizeOrigin(value) {
    if (typeof value === 'string') { try { value = value.trim().startsWith('{') ? JSON.parse(value) : { type: 'luogu', luoguId: value }; } catch { return null; } }
    if (!isObject(value)) return null;
    const type = String(value.type || 'luogu').toLowerCase();
    if (type === 'none') return { type: 'none', target: '', extra_links: [] };
    let target = String(value.target || value.luoguId || '').trim(), lid = luoguId(value.luoguId || '');
    if (type === 'luogu') { target = luoguId(target); lid = target; }
    else if (type === 'codeforces') { target = cfId(target); lid ||= target; }
    else if (type === 'atcoder') { target = atcoderId(target); lid ||= target ? `AT_${target}` : ''; }
    else if (type === 'qoj') { target = target.replace(/^https:\/\/qoj\.ac\/problem\//i, '').replace(/^[PQ]/i, '').replace(/\/$/, ''); if (!/^\d+$/.test(target)) target = ''; }
    else if (type !== 'other') return null;
    if (!target && type !== 'other') return null;
    const extra_links = (Array.isArray(value.extra_links) ? value.extra_links : []).slice(0, 20).filter(x => x && safeLink(x.link)).map(x => ({ name: String(x.name || x.link).slice(0, 150), link: safeLink(x.link) }));
    const result = { type, target, luoguId: lid, extra_links };
    const id = luoguDifficulty(value.difficulty), difficulty = value.difficultyScale === undefined ? LEGACY_LUOGU_DIFFICULTIES[id] : value.difficultyScale === LUOGU_DIFFICULTY_SCALE ? id : undefined;
    if (difficulty !== undefined) Object.assign(result, { difficulty, difficultyScale: LUOGU_DIFFICULTY_SCALE });
    return result;
  }
  function problemKey() { const pdoc = current('pdoc'); return `${pdoc?.domainId || domainId()}/${pdoc?.docId ?? pdoc?._id ?? location.pathname}`; }
  function qojTitleOrigin(title) {
    if (typeof title !== 'string') return null;
    const ids = new Set();
    for (const match of title.normalize('NFKC').matchAll(/(?:^|[^a-z0-9_])QOJ\s*#?\s*(\d+)(?![a-z0-9_])/gi)) {
      const id = Number(match[1]);
      if (Number.isSafeInteger(id) && id > 0) ids.add(String(id));
    }
    return ids.size === 1 ? normalizeOrigin({ type: 'qoj', target: [...ids][0] }) : null;
  }
  function inferOrigin() {
    const cache = cacheObject(), key = problemKey();
    const local = cache['exhloj.remoteOrigins'];
    if (isObject(local) && Object.hasOwn(local, key)) return normalizeOrigin(local[key]);
    const old = cache['exhloj.problemOriginCache'];
    if (isObject(old) && Object.hasOwn(old, key)) { const result = normalizeOrigin(old[key]); if (result) return result; }
    const pdoc = current('pdoc') || {}, config = pdoc.config || {};
    const subtype = String(config.subType || '').toLowerCase();
    if (['luogu', 'codeforces', 'qoj', 'atcoder'].includes(subtype) && config.target) return normalizeOrigin({ type: subtype, target: config.target });
    if (/^CF\d+[A-Z]\d?$/i.test(pdoc.pid || '')) return normalizeOrigin({ type: 'codeforces', target: pdoc.pid });
    if ((pdoc.domainId || domainId()) === 'luogu' && luoguId(pdoc.pid)) return normalizeOrigin({ type: 'luogu', target: pdoc.pid });
    for (const link of $$('.remote__tags a[href]')) {
      const href = link.href;
      if (/^https:\/\/(?:www\.)?luogu\.com\.cn\/problem\//i.test(href)) return normalizeOrigin({ type: 'luogu', target: href });
      if (cfId(href)) return normalizeOrigin({ type: 'codeforces', target: href });
      if (/^https:\/\/qoj\.ac\/problem\/\d+/i.test(href)) return normalizeOrigin({ type: 'qoj', target: href });
      if (/^https:\/\/atcoder\.jp\/contests\//i.test(href)) return normalizeOrigin({ type: 'atcoder', target: href });
    }
    return qojTitleOrigin(pdoc.title);
  }
  function originLinks(origin) {
    if (!origin || origin.type === 'none') return [];
    const links = [], cf = cfId(origin.luoguId) || (origin.type === 'codeforces' ? origin.target : '');
    if (cf) { const [, contest, index] = cf.match(/^CF(\d+)(.+)$/); links.push({ name: `Codeforces ${contest}${index}`, link: `https://codeforces.com/${+contest >= 100000 ? 'gym' : 'contest'}/${contest}/problem/${index}` }); }
    if (origin.type === 'qoj') links.push({ name: `QOJ ${origin.target}`, link: `https://qoj.ac/problem/${origin.target}` });
    if (origin.type === 'atcoder') { const contest = origin.target.split('_').slice(0, -1).join('_'); links.push({ name: `AtCoder ${origin.target}`, link: `https://atcoder.jp/contests/${contest}/tasks/${origin.target}` }); }
    if (origin.luoguId) links.push({ name: `洛谷 ${origin.luoguId}`, link: `https://www.luogu.com.cn/problem/${origin.luoguId}` });
    for (const link of origin.extra_links || []) if (!links.some(x => x.link === link.link)) links.push(link);
    return links;
  }
  const externalRequests = new Map();
  function externalText(address) {
    const url = new URL(address);
    if (url.protocol !== 'https:' || !['www.luogu.com.cn', 'codeforces.com', 'qoj.ac'].includes(url.hostname) || url.username || url.password) return Promise.reject(new Error('不允许读取此站点'));
    if (externalRequests.has(url.href)) return externalRequests.get(url.href);
    const promise = new Promise((resolve, reject) => {
      let settled = false;
      const finish = (fn, value) => { if (!settled) { settled = true; clearTimeout(timer); fn(value); } };
      const timer = setTimeout(() => finish(reject, new Error('原站请求超时')), 15000);
      try {
        GM_xmlhttpRequest({ method: 'GET', url: url.href, timeout: 14000,
          anonymous: url.hostname !== 'www.luogu.com.cn', headers: { Accept: 'text/html,application/json' },
          onload(response) {
            if (response.finalUrl) {
              try { if (new URL(response.finalUrl).origin !== url.origin) return finish(reject, new Error('原站跳转到了其他站点，请直接打开原链接查看')); } catch { return finish(reject, new Error('原站跳转地址无效')); }
            }
            if ([401, 403].includes(response.status)) return finish(reject, new Error('原站拒绝读取，请在原站登录并确认访问权限'));
            if (response.status < 200 || response.status >= 300) return finish(reject, new Error(`原站返回 HTTP ${response.status}`));
            const text = response.responseText ?? response.response;
            if (typeof text !== 'string' || text.length > 12 * 1024 * 1024) return finish(reject, new Error('原站返回的数据过大或无效'));
            finish(resolve, text);
          }, onerror: () => finish(reject, new Error('无法连接原站，请检查网络与油猴的跨站权限')),
          ontimeout: () => finish(reject, new Error('原站请求超时')), onabort: () => finish(reject, new Error('原站请求被取消')) });
      } catch (error) { finish(reject, error); }
    });
    externalRequests.set(url.href, promise);
    promise.finally(() => externalRequests.delete(url.href)).catch(() => {});
    return promise;
  }
  function parseLuogu(text) {
    try { const data = JSON.parse(text); if (isObject(data)) return data; } catch {}
    const doc = new DOMParser().parseFromString(text, 'text/html');
    const json = doc.querySelector('script#lentille-context, script#__NEXT_DATA__')?.textContent;
    if (json) { try { return JSON.parse(json); } catch {} }
    const old = text.match(/JSON\.parse\(decodeURIComponent\(("(?:[^"\\]|\\.)*")\)\)/);
    if (old) { try { return JSON.parse(decodeURIComponent(JSON.parse(old[1]))); } catch {} }
    throw new Error('洛谷页面结构变化或需要验证，请直接打开原站');
  }
  function statementMarkdown(problem, content, id) {
    content = isObject(content) ? content : problem;
    let text = `# ${id} ${content.name || problem.title || problem.name || ''}\n\n`;
    for (const [title, keys] of [['题目背景', ['background']], ['题目描述', ['description']], ['输入格式', ['formatI', 'inputFormat']], ['输出格式', ['formatO', 'outputFormat']]]) {
      const value = keys.map(key => content[key]).find(x => typeof x === 'string' && x.trim());
      if (value) text += `## ${title}\n\n${value.trim()}\n\n`;
    }
    for (const [i, sample] of (Array.isArray(problem.samples) ? problem.samples : []).entries()) {
      if (Array.isArray(sample)) text += `## 样例 ${i + 1}\n\n\`\`\`input\n${sample[0]}\n\`\`\`\n\n\`\`\`output\n${sample[1]}\n\`\`\`\n\n`;
    }
    if (typeof content.hint === 'string' && content.hint.trim()) text += `## 说明/提示\n\n${content.hint.trim()}\n`;
    if (typeof problem.translation === 'string' && problem.translation.trim()) text += `\n## 题目翻译\n\n${problem.translation.trim()}\n`;
    return text;
  }
  async function luoguProblem(id, force = false) {
    const cache = stored(REMOTE_KEY, {}), cached = isObject(cache) ? cache[id] : null;
    if (!force && cached?.difficultyScale === LUOGU_DIFFICULTY_SCALE && cached.time > Date.now() - 86400000 && isObject(cached.value)) return cached.value;
    const payload = parseLuogu(await externalText(`https://www.luogu.com.cn/problem/${encodeURIComponent(id)}`));
    const data = payload.data || payload.currentData || payload, problem = data.problem;
    if (!isObject(problem)) throw new Error('洛谷未返回题目资料，题号或访问权限可能不正确');
    const content = data.translations?.['zh-CN'] || data.translations?.zh || problem.content || problem.contenu || problem;
    const value = { id, title: problem.title || problem.name || content.name || id,
      difficulty: luoguDifficulty(problem.difficulty),
      statement: statementMarkdown(problem, content, id) };
    const next = Object.entries(isObject(cache) ? cache : {}).filter(([key, item]) => key !== id && item?.difficultyScale === LUOGU_DIFFICULTY_SCALE && item.time > Date.now() - 86400000).sort((a, b) => a[1].time - b[1].time).slice(-14);
    save(REMOTE_KEY, { ...Object.fromEntries(next), [id]: { time: Date.now(), difficultyScale: LUOGU_DIFFICULTY_SCALE, value } });
    return value;
  }
  let cfPromise;
  async function cfRating(id, force = false) {
    let cache = stored(CF_KEY, {});
    if (force || !isObject(cache.ratings) || cache.time < Date.now() - 3 * 86400000) {
      if (!cfPromise) {
        cfPromise = externalText('https://codeforces.com/api/problemset.problems').then(text => {
          const data = JSON.parse(text);
          if (data.status !== 'OK' || !Array.isArray(data.result?.problems)) throw new Error('Codeforces API 未返回题目列表');
          const ratings = {};
          for (const p of data.result.problems) if (Number.isInteger(p.contestId) && /^[A-Z]\d?$/.test(p.index) && Number.isFinite(p.rating)) ratings[`CF${p.contestId}${p.index}`] = p.rating;
          const value = { time: Date.now(), ratings }; save(CF_KEY, value); return value;
        }).finally(() => { cfPromise = undefined; });
      }
      cache = await cfPromise;
    }
    return cache.ratings[id];
  }
  const SEARCH_ENGINES = Object.freeze({
    yuantiji: { name: '原题机', home: 'https://yuantiji.ac/', endpoint: 'https://yuantiji.ac/api/search' },
    cpret: { name: 'CPRet', home: 'https://cpret.online/', endpoint: 'https://cpret.online/api/search' },
  });
  const semanticCache = new Map();
  let semanticPanel;
  function searchCandidate(value) {
    if (!isObject(value)) return null;
    const link = safeLink(value.url);
    if (!link) return null;
    const url = new URL(link), host = url.hostname.toLowerCase().replace(/^www\./, ''), path = url.pathname;
    let origin;
    if (host === 'luogu.com.cn' && /^\/problem\/[^/]+\/?$/.test(path)) origin = normalizeOrigin({ type: 'luogu', target: path.split('/')[2] });
    else if (host === 'codeforces.com' && /^\/(?:problemset\/problem\/\d+\/[a-z]\d?|(?:contest|gym)\/\d+\/problem\/[a-z]\d?)\/?$/i.test(path)) origin = normalizeOrigin({ type: 'codeforces', target: `https://codeforces.com${path}` });
    else if (host === 'qoj.ac' && /^\/problem\/\d+(?:\/|$)/.test(path)) origin = normalizeOrigin({ type: 'qoj', target: path.split('/')[2] });
    else if (host === 'atcoder.jp' && /^\/contests\/[\w-]+\/tasks\/[\w-]+\/?$/.test(path)) origin = normalizeOrigin({ type: 'atcoder', target: `https://atcoder.jp${path}` });
    const title = String(value.title || url.hostname).slice(0, 300), source = String(value.source || url.hostname).slice(0, 80);
    origin ||= normalizeOrigin({ type: 'other', extra_links: [{ name: title, link }] });
    const canonical = originLinks(origin).find(row => new URL(row.link).hostname.replace(/^www\./, '') === host)?.link || link;
    return { title, source, url: canonical, origin, score: Number.isFinite(value.score) ? value.score : null,
      snippet: typeof value.snippet === 'string' ? value.snippet.slice(0, 5000) : '', alternatives: [] };
  }
  function parseSearchResults(engine, data) {
    if (!isObject(data)) throw new Error('返回格式已变化，请打开网站检索');
    let rows;
    if (engine === 'yuantiji') {
      if (!Array.isArray(data.results)) throw new Error('未返回候选列表，请打开原题机检索');
      rows = data.results.slice(0, 20).map(row => isObject(row) ? {
        title: row.title, source: row.src, url: row.url, score: row.cos, snippet: row.t0 || row.original,
        alternatives: (Array.isArray(row.also) ? row.also : []).slice(0, 8).filter(isObject).map(other => ({ title: other.uid, url: other.url })),
      } : null);
    } else {
      if (typeof data.html !== 'string' || !Number.isSafeInteger(data.total) || data.total < 0) throw new Error('返回格式已变化，请打开 CPRet 检索');
      // 模板内容仅在惰性 DOM 内解析，绝不将外站 HTML、图片或脚本插入当前页面。
      const template = document.createElement('template'); template.innerHTML = data.html;
      const cards = [...template.content.querySelectorAll('.result-list > .result-card')].slice(0, 20);
      if (data.total && !cards.length) throw new Error('未识别到候选列表，请打开 CPRet 检索');
      const read = (node, selector) => node.querySelector(selector)?.textContent?.trim() || '';
      rows = cards.map(card => ({ title: read(card, '.result-title'), source: read(card, '.result-meta > .oj-tag'),
        url: card.querySelector('.result-title')?.getAttribute('href'), score: parseFloat(read(card, '.score-col > .score-num')),
        alternatives: [...card.querySelectorAll('.dups li')].slice(0, 8).map(other => ({ title: read(other, 'a.t'), source: read(other, '.oj-tag'),
          url: other.querySelector('a.t')?.getAttribute('href'), score: parseFloat(read(other, '.num')) })),
      }));
    }
    const results = [], seen = new Set();
    for (const row of rows) {
      const candidate = searchCandidate(row);
      if (!candidate || seen.has(candidate.url)) continue;
      seen.add(candidate.url);
      const alternatives = new Set([candidate.url]);
      for (const other of row.alternatives || []) {
        const value = searchCandidate(other);
        if (value && !alternatives.has(value.url)) { alternatives.add(value.url); candidate.alternatives.push(value); }
      }
      results.push(candidate);
    }
    if (rows.length && !results.length) throw new Error('候选中没有有效原题链接，请打开网站检索');
    return results;
  }
  function semanticRequest(engine, query, signal) {
    const service = SEARCH_ENGINES[engine];
    if (!service) return Promise.reject(new Error('未知的检索网站'));
    const address = new URL(service.endpoint), post = engine === 'yuantiji';
    if (!post) {
      address.search = new URLSearchParams({ q: query, lang: 'zh', page: '1', dedup: '1', mmr: '0' }).toString();
      if (address.href.length > 7500) return Promise.reject(new Error('题意过长，请精简后重试 CPRet，或使用原题机；本次没有向 CPRet 发送请求'));
    }
    return new Promise((resolve, reject) => {
      let settled = false, request;
      const finish = (fn, value) => { if (settled) return; settled = true; clearTimeout(timer); signal.removeEventListener('abort', abort); fn(value); };
      const abort = () => { finish(reject, new Error('已停止搜索')); request?.abort?.(); };
      const timer = setTimeout(() => { finish(reject, new Error('检索超时，可重试或打开网站搜索')); request?.abort?.(); }, 46000);
      if (signal.aborted) { abort(); return; }
      signal.addEventListener('abort', abort, { once: true });
      try {
        request = GM_xmlhttpRequest({ method: post ? 'POST' : 'GET', url: address.href, anonymous: true, timeout: 45000,
          headers: { Accept: 'application/json', ...(post ? { 'Content-Type': 'application/json' } : {}) },
          ...(post ? { data: JSON.stringify({ query, k: 20, rewrite: false, rerank: false, skip_short: false }) } : {}),
          onload(response) {
            try {
              if (response.finalUrl && new URL(response.finalUrl).origin !== address.origin) throw new Error('检索跳转到了其他网站，请打开原站查看');
              if (response.status === 429) throw new Error('网站请求较多，请稍后再试');
              if (response.status === 414) throw new Error('题意过长，请缩短后重试');
              if (response.status < 200 || response.status >= 300) throw new Error(`网站返回 HTTP ${response.status}，可打开原站查看`);
              const text = response.responseText ?? response.response;
              if (typeof text !== 'string' || text.length > 2 * 1024 * 1024) throw new Error('返回内容过大或无效');
              let data; try { data = JSON.parse(text); } catch { throw new Error('网站未返回检索数据，可能需要验证；请打开原站查看'); }
              finish(resolve, parseSearchResults(engine, data));
            } catch (error) { finish(reject, error); }
          }, onerror: () => finish(reject, new Error('无法连接检索网站，请检查网络与油猴的跨站权限')),
          ontimeout: () => finish(reject, new Error('检索超时，可重试或打开网站搜索')),
          onabort: () => finish(reject, new Error('已停止搜索')),
        });
      } catch (error) { finish(reject, error); }
    });
  }
  function assertSearchPanel(state) {
    if (!settings.remote || !state || state !== semanticPanel || !state.body.isConnected || !state.dialog.open || !sameOriginContext(state.context)) throw new Error('题目、账号或面板已变化，请重新打开原题搜索');
  }
  function renderSearchResults(state) {
    if (!state.body.isConnected || !state.dialog.open) return;
    const root = $('#exhloj-search-results', state.body); root.replaceChildren(); state.candidates.clear();
    let valid = true; try { assertSearchPanel(state); } catch { valid = false; }
    if (state.query !== undefined && $('#exhloj-search-query', state.body).value.trim() !== state.query) {
      valid = false; root.append(el('p', { role: 'status' }, '题意已修改，以下为上次搜索的候选；请重新搜索后关联。'));
    }
    const appendCandidate = (parent, row, id, rank) => {
      state.candidates.set(id, row);
      const card = el('article', { class: 'exhloj-search-candidate', 'data-search-candidate': id });
      card.append(el('strong', {}, rank + ' '), el('a', { href: row.url, target: '_blank', rel: 'noopener noreferrer', referrerpolicy: 'no-referrer' }, row.title));
      card.append(el('p', { class: 'exhloj-search-note' }, `${row.source}${row.score === null ? '' : ` · 相似度 ${row.score.toFixed(4)}`}`));
      if (row.snippet) { const details = el('details'); details.append(el('summary', {}, '查看候选题意'), el('pre', {}, row.snippet)); card.append(details); }
      if (state.context.key) card.append(button('核对并关联', 'remote-search-select', { 'data-search-id': id, ...(!valid ? { disabled: '' } : {}) }));
      if (row.alternatives.length) {
        const details = el('details'); details.append(el('summary', {}, `同组候选（${row.alternatives.length}，仍需逐题核对）`));
        row.alternatives.forEach((other, index) => appendCandidate(details, other, `${id}-${index}`, '↳')); card.append(details);
      }
      parent.append(card);
    };
    for (const [engine, group] of Object.entries(state.groups)) {
      const section = el('section', { 'data-search-engine-results': engine });
      section.append(el('h3', {}, SEARCH_ENGINES[engine].name), el('p', { class: 'exhloj-search-status', role: 'status' }, group.message));
      group.rows.forEach((row, index) => appendCandidate(section, row, `${engine}-${index}`, `${index + 1}.`)); root.append(section);
    }
  }
  /* @EXHLOJ_PDF_VENDOR@ */

  /* @EXHLOJ_SEMANTIC_PDF@ */

  function openSemanticSearch() {
    if (!settings.remote) throw new Error('请先在设置中开启题源与题解');
    const body = modal('按题意搜索原题', 'remote'), context = originContext();
    const state = { body, dialog: body.closest('dialog'), context, groups: {}, candidates: new Map(), controller: null };
    semanticPanel = state;
    body.append(el('p', {}, context.key ? `当前题目：${current('pdoc').title || current('pdoc').pid || context.key}` : '可搜索相似题。在题目页打开此工具，才能将候选关联到当前题目。'));
    const label = el('label', { for: 'exhloj-search-query' }, '题面或题意简述'), input = el('textarea', { id: 'exhloj-search-query', placeholder: '保留要求计算的内容、操作与限制；也可直接粘贴题面。' });
    Object.assign(state, { input, automaticText:'', editRevision:0, statementRead:0 });
    input.addEventListener('input', () => { state.editRevision++; renderSearchResults(state); });
    body.append(label, input, mountSearchPdfTools(state), el('p', { class: 'exhloj-search-note' }, '点击搜索才会把此框内容发送到勾选的网站。建议精简长题面；CPRet 最多处理 2048 token。'));
    const options = el('div', { class: 'exhloj-search-options' });
    for (const [engine, service] of Object.entries(SEARCH_ENGINES)) {
      const label = el('label'), checkbox = el('input', { type: 'checkbox', 'data-search-engine': engine }); checkbox.checked = true; label.append(checkbox, service.name); options.append(label);
    }
    body.append(options, button('开始搜索', 'remote-search-run'), button('停止搜索', 'remote-search-cancel', { disabled: '' }), button('复制题意', 'remote-search-copy'));
    if (context.key) body.append(button('重新载入当前题面', 'remote-search-fill'));
    const links = el('p', { class: 'exhloj-panel-footer' });
    for (const service of Object.values(SEARCH_ENGINES)) links.append(el('a', { href: service.home, target: '_blank', rel: 'noopener noreferrer', referrerpolicy: 'no-referrer' }, `打开 ${service.name}`));
    body.append(links, el('p', { class: 'exhloj-search-note' }, '结果按网站分别排序，分数不能跨网站比较。相似度不代表同题，请核对题意、数据范围和样例后再保存。'), el('div', { id: 'exhloj-search-results', 'aria-live': 'polite' }));
    state.dialog.addEventListener('close', () => { state.controller?.abort(); state.pdfController?.abort(); }, { once: true });
    void task(() => fillSearchStatement());
  }
  async function fillSearchStatement(force = false) {
    const state = semanticPanel; assertSearchPanel(state);
    if (hiddenContestSource()) return;
    let pdoc = isProblemPage() ? current('pdoc') : null;
    const read = ++state.statementRead;
    let statement = semanticStatement(pdoc);
    if (pdoc && !statement.body && !statement.refs.length) {
      const before = state.input.value, revision = state.editRevision;
      const { area, status } = state.pdfControls;
      state.statementLoading = true; area.hidden = false; status.textContent = '正在读取当前题面…';
      try {
        const payload = await loadPage();
        if (read !== state.statementRead || !state.body.isConnected || !state.dialog.open) return;
        assertSearchPanel(state);
        const data = isObject(payload.raw) ? payload.raw : payload;
        pdoc = data.pdoc || current('pdoc');
        statement = semanticStatement(pdoc, data);
      } catch (error) {
        if (read !== state.statementRead || !state.body.isConnected || !state.dialog.open) return;
        assertSearchPanel(state);
        status.textContent = '未能从 OJ 读取题面，可手动粘贴。';
        if (force) throw error;
        return;
      } finally {
        if (read === state.statementRead) state.statementLoading = false;
      }
      if (state.input.value !== before || state.editRevision !== revision || (!force && before !== state.automaticText)) {
        status.textContent = '已保留手动输入。';
        if (force) throw new Error('你已编辑题意，保留当前输入');
        return;
      }
    }
    if (read === state.statementRead && !state.controller) await applySearchStatement(state, pdoc, statement, force);
  }
  async function runSemanticSearch() {
    const state = semanticPanel; assertSearchPanel(state);
    if (state.controller) return;
    const query = $('#exhloj-search-query', state.body).value.trim(), engines = $$('[data-search-engine]:checked', state.body).map(node => node.dataset.searchEngine);
    if (!query) throw new Error(state.pdfController || state.statementLoading ? '正在读取题面；请稍等或手动填写题意' : '请先输入题面或题意');
    if (pdfSearchContainsAttachment(query) || semanticPdfData.markdown(query).refs.length) throw new Error('请先提取或粘贴题意，并移除附件地址；未发送请求');
    if (query.length > 16000) throw new Error('题意超过 16000 字符，请精简后再搜索；未发送请求');
    if (!engines.length) throw new Error('请至少选择一个检索网站');
    state.pdfController?.abort(new Error('已停止读取，使用当前输入的题意。'));
    const controller = new AbortController(); state.controller = controller; state.query = query;
    state.groups = Object.fromEntries(engines.map(engine => [engine, { rows: [], message: '正在搜索…' }]));
    const controls = [$('#exhloj-search-query', state.body), ...$$('[data-search-engine], [data-exh-action="remote-search-run"], [data-exh-action="remote-search-fill"]', state.body)];
    controls.forEach(node => { node.disabled = true; }); $('[data-exh-action="remote-search-cancel"]', state.body).disabled = false; renderSearchResults(state);
    try {
      await Promise.allSettled(engines.map(async engine => {
        const group = state.groups[engine], key = JSON.stringify([engine, query]);
        try {
          const cached = semanticCache.get(key), rows = cached || await semanticRequest(engine, query, controller.signal);
          assertSearchPanel(state); if (controller.signal.aborted) throw new Error('已停止搜索');
          group.rows = rows; group.message = rows.length ? `前 ${rows.length} 条候选${cached ? ' · 复用本次页面的搜索结果' : ''}` : '未找到可用候选，可调整题意或打开网站查看';
          if (!cached) { semanticCache.set(key, rows); if (semanticCache.size > 8) semanticCache.delete(semanticCache.keys().next().value); }
        } catch (error) { group.message = error.message || '检索失败，可重试或打开网站查看'; }
        renderSearchResults(state);
      }));
    } finally {
      state.controller = null; controls.forEach(node => { node.disabled = false; }); $('[data-exh-action="remote-search-cancel"]', state.body).disabled = true;
    }
  }
  function selectSearchCandidate(control) {
    const state = semanticPanel; assertSearchPanel(state);
    if (!state.context.key) throw new Error('请在需要关联的题目页搜索');
    if ($('#exhloj-search-query', state.body).value.trim() !== state.query) throw new Error('题意已修改，请重新搜索后关联');
    const candidate = state.candidates.get(control.dataset.searchId);
    if (!candidate) throw new Error('候选列表已变化，请重新选择');
    state.controller?.abort(); configureOrigin(candidate.origin, candidate.title);
  }

  const remoteViews = new Map();
  let remoteState, remoteCounter = 0, remotePending = false, contestRevealed = false;
  function makeRemoteState(origin, local = false) {
    const state = { id: String(++remoteCounter), origin, local, solutions: [], solutionPage: 0, total: 0, exhausted: false, messages: [] };
    remoteViews.set(state.id, state);
    if (remoteViews.size > 12) remoteViews.delete(remoteViews.keys().next().value);
    return state;
  }
  function stateFor(control) {
    const id = control.closest('[data-remote-view]')?.dataset.remoteView;
    const state = remoteState?.id === id ? remoteState : remoteViews.get(id);
    if (!state || (state.local && state !== remoteState)) throw new Error('工具面板已过期，请重新打开');
    return state;
  }
  function renderedMarkdown(text) {
    const node = el('div', { class: 'typo richmedia' }); node.innerHTML = ExhlojMarkdown.render(text);
    for (const a of $$('a[href]', node)) {
      const href = a.getAttribute('href');
      if (href && !href.startsWith('#')) { try { a.href = new URL(href, 'https://www.luogu.com.cn/').href; } catch { a.removeAttribute('href'); } }
      a.target = '_blank'; a.rel = 'noopener noreferrer';
    }
    for (const img of $$('img', node)) {
      const src = img.getAttribute('src');
      if (src && !src.startsWith('data:')) { try { img.src = new URL(src, 'https://www.luogu.com.cn/').href; } catch { img.removeAttribute('src'); } }
      img.loading = 'lazy'; img.referrerPolicy = 'no-referrer';
    }
    return node;
  }
  function renderRemote(state) {
    let root = state.root;
    if (!root?.isConnected || (state.local && (state !== remoteState || hiddenContestSource()))) return;
    root.dataset.remoteView = state.id;
    const tools = state.local ? document.createDocumentFragment() : el('div', { class: 'exhloj-remote-tools' });
    for (const link of originLinks(state.origin)) tools.append(el('a', { href: link.link, target: '_blank', rel: 'noopener noreferrer' }, link.name));
    const difficulty = luoguDifficulty(state.origin?.difficulty ?? state.problem?.difficulty);
    if (difficulty !== undefined) {
      const [label, color] = LUOGU_DIFFICULTIES[difficulty], chip = el('span', { class: 'exhloj-remote-chip', 'data-exh-difficulty': difficulty }, label);
      if (settings.remoteColor === 'text') chip.style.color = color;
      if (settings.remoteColor === 'background') { chip.style.backgroundColor = color; chip.style.color = '#fff'; }
      tools.append(chip);
    }
    if (state.rating !== undefined) tools.append(el('span', { class: 'exhloj-remote-chip', 'data-exh-cf-rating': '' }, `CF *${state.rating}`));
    if (state.local) {
      if (!state.origin) tools.append(button('查找原题', 'remote-search', { class: 'exhloj-find-source', title: '未识别题源，按题意查找原题' }));
      root.replaceChildren(tools); state.color = settings.remoteColor;
      syncTitleTools();
      let content = $('#exhloj-local-remote-content');
      if (!state.showStatement && !state.showSolutions) { content?.remove(); return; }
      if (!content) content = el('div', { id: 'exhloj-local-remote-content' });
      const anchor = root.closest('.problem__tags') || root;
      if (content.previousElementSibling !== anchor) anchor.after(content);
      root = content; root.dataset.remoteView = state.id; root.replaceChildren();
    } else {
      for (const [name, action] of remoteActions(state)) tools.append(button(name, action));
      if (state.messages.length) tools.append(el('div', { class: 'exhloj-remote-status', role: 'status' }, state.messages.join('；')));
      root.replaceChildren(tools);
    }
    if (state.showStatement && state.problem) {
      const article = el('section', { class: 'exhloj-remote-article' });
      article.append(button('复制题面 Markdown', 'remote-copy-statement'), renderedMarkdown(state.problem.statement)); root.append(article);
    }
    if (state.showSolutions) {
      const content = el('div', { class: 'exhloj-remote-solutions' });
      content.append(el('p', {}, `已加载 ${state.solutions.length} 篇题解${state.total ? ` / 原站共 ${state.total} 篇` : ''}；仅导出已加载内容。`));
      state.solutions.forEach((solution, index) => {
        const article = el('section', { class: 'exhloj-remote-article' });
        const header = el('p', {}, `作者：${solution.author} `);
        if (/^[\w-]+$/.test(solution.id)) header.append(el('a', { href: `https://www.luogu.com.cn/article/${solution.id}`, target: '_blank', rel: 'noopener noreferrer' }, '原文'));
        header.append(button('复制 Markdown', 'remote-copy-solution', { 'data-index': index }));
        article.append(header, renderedMarkdown(solution.content)); content.append(article);
      });
      if (!state.exhausted) content.append(button('加载下一页题解', 'remote-more'));
      root.append(content);
    }
    try { (page.jQuery || page.$)?.(root).trigger('vjContentNew'); } catch {}
  }
  async function loadRemoteMeta(state, force = false) {
    if (state.metaPromise) return state.metaPromise;
    state.messages = ['正在读取原站资料…']; renderRemote(state);
    state.metaPromise = (async () => {
      const jobs = [], names = [];
      if (state.origin?.luoguId) { jobs.push(luoguProblem(state.origin.luoguId, force).then(p => { state.problem = p; })); names.push('洛谷'); }
      const cf = cfId(state.origin?.luoguId) || (state.origin?.type === 'codeforces' ? state.origin.target : '');
      if (cf) { jobs.push(cfRating(cf, force).then(rating => { state.rating = rating; })); names.push('Codeforces'); }
      const results = await Promise.allSettled(jobs);
      state.metaError = results.some(result => result.status === 'rejected');
      state.messages = results.flatMap((result, i) => result.status === 'rejected' ? [`${names[i]}：${result.reason.message}`] : []);
      if (!state.messages.length) state.messages = ['原站资料已读取；未评级的题目不显示 rating'];
      renderRemote(state);
    })().finally(() => { state.metaPromise = undefined; });
    return state.metaPromise;
  }
  async function loadRemoteSolutions(state) {
    if (!state.origin?.luoguId) throw new Error('请先配置洛谷题号');
    const number = state.solutionPage + 1;
    const payload = parseLuogu(await externalText(`https://www.luogu.com.cn/problem/solution/${encodeURIComponent(state.origin.luoguId)}?page=${number}`));
    const data = payload.data || payload.currentData || payload, list = data.solutions;
    const rows = Array.isArray(list) ? list : list?.result || list?.list;
    if (!Array.isArray(rows)) throw new Error('未获得题解列表；请在洛谷登录并确认有查看权限');
    const known = new Set(state.solutions.map(x => x.id));
    let added = 0;
    for (const row of rows) {
      if (typeof row.content !== 'string') continue;
      const id = String(row.lid || row.id || row._id || `page${number}-${added}`);
      if (known.has(id)) continue;
      known.add(id); state.solutions.push({ id, author: String(row.author?.name || row.author?.uname || '未知'), content: row.content }); added++;
    }
    state.solutionPage = number; state.total = Number(list?.count ?? list?.total ?? state.total) || 0;
    state.showSolutions = true;
    state.exhausted = rows.length === 0 || added === 0 || (state.total > 0 && state.solutions.length >= state.total) || state.solutions.length >= 500;
    state.messages = rows.length ? [] : ['原站没有更多题解']; renderRemote(state);
  }
  function clearLocalRemote() {
    remoteState = undefined; $('#exhloj-local-remote')?.remove(); $('#exhloj-local-remote-content')?.remove();
  }
  function remoteProblem() {
    const { column, tags, header, heading } = titleLocation();
    if (!settings.remote || hiddenContestSource() || !column) { clearLocalRemote(); return; }
    if (!current('pdoc')) {
      if (!remotePending) { remotePending = true; const epoch = routeEpoch; loadPage().then(() => { if (epoch === routeEpoch) schedule(); }).catch(() => {}); }
      return;
    }
    let root = $('#exhloj-local-remote');
    const tag = tags && /^(UL|OL)$/.test(tags.tagName) ? 'LI' : 'SPAN';
    if (root?.tagName !== tag) { root?.remove(); root = el(tag, { id: 'exhloj-local-remote' }); }
    if (tags) { if (root.parentNode !== tags) tags.append(root); }
    else if (header || heading) { const anchor = header || heading; if (root.previousElementSibling !== anchor) anchor.after(root); }
    else if (root.parentNode !== column) column.prepend(root);
    const origin = inferOrigin(), signature = problemKey() + JSON.stringify(origin);
    if (remoteState?.signature === signature) {
      const content = $('#exhloj-local-remote-content');
      if (remoteState.root !== root || remoteState.color !== settings.remoteColor ||
          ((remoteState.showStatement || remoteState.showSolutions) && content?.previousElementSibling !== (tags || root))) {
        remoteState.root = root; renderRemote(remoteState);
      }
      return;
    }
    const state = makeRemoteState(origin, true); state.signature = signature; state.root = root; remoteState = state; renderRemote(state);
    if (settings.remoteAuto && origin?.type !== 'none' && (origin?.luoguId || origin?.type === 'codeforces')) loadRemoteMeta(state);
  }
  let originEditor;
  function originContext() { return { key: current('pdoc') ? problemKey() : null, epoch: routeEpoch, address: location.href, owner: String(user()._id || 0) }; }
  function sameOriginContext(context) {
    return context && context.epoch === routeEpoch && context.address === location.href && context.owner === String(user()._id || 0) && context.key === (current('pdoc') ? problemKey() : null);
  }
  function configureOrigin(suggested, candidateTitle = '') {
    if (!settings.remote || !current('pdoc')) throw new Error('请在需要关联的题目页配置题源');
    const origin = suggested || remoteState?.origin || inferOrigin() || { type: 'luogu', target: '', extra_links: [] };
    const body = modal('本地题源配置', 'remote');
    originEditor = { body, context: originContext(), baseline: JSON.stringify(cacheObject()['exhloj.remoteOrigins']?.[problemKey()] ?? null) };
    if (suggested) body.append(el('p', {}, `候选：${candidateTitle}`), el('p', {}, '请核对题意、数据范围和样例。确认并保存后，将使用下面的配置替换此题的本地题源。'));
    body.append(el('p', {}, `只保存到本机。题目键：${problemKey()}。普通本地 P 题号不会被自动当成洛谷题号。`));
    const type = el('select', { id: 'exhloj-origin-type' });
    for (const [id, label] of [['luogu', '洛谷'], ['codeforces', 'Codeforces'], ['qoj', 'QOJ'], ['atcoder', 'AtCoder'], ['other', '其他链接'], ['none', '停用此题识别']]) type.append(el('option', { value: id }, label));
    type.value = origin.type; body.append(type);
    for (const [key, title, value] of [['target', '原站编号或原题链接', origin.target], ['luoguId', '对应洛谷题号（可留空）', origin.luoguId]]) {
      const label = el('label', {}, title); label.append(el('input', { id: `exhloj-origin-${key}`, type: 'text', class: 'exhloj-source-input', value: value || '' })); body.append(label);
    }
    const label = el('label', {}, '难度 '), difficulty = el('select', { id: 'exhloj-origin-difficulty' });
    difficulty.append(el('option', { value: '' }, '跟随原站'));
    LUOGU_DIFFICULTIES.forEach(([name], id) => difficulty.append(el('option', { value: id }, name)));
    difficulty.value = String(origin.difficulty ?? ''); label.append(difficulty); body.append(label);
    body.append(el('p', {}, '附加链接：每行“显示名,https://...”'));
    const extra = el('textarea', { id: 'exhloj-origin-extra' }); extra.value = (origin.extra_links || []).map(x => `${x.name},${x.link}`).join('\n'); body.append(extra);
    body.append(button(suggested ? '确认并保存题源' : '保存本地题源', 'remote-save-origin'), button('清除手动配置', 'remote-reset-origin'));
  }
  function saveOrigin(reset = false) {
    if (!settings.remote || !originEditor?.body.isConnected || !originEditor.body.closest('dialog')?.open || !sameOriginContext(originEditor.context)) throw new Error('题目或账号已变化，请在当前题目重新打开题源配置');
    const cache = cacheObject(), map = isObject(cache['exhloj.remoteOrigins']) ? { ...cache['exhloj.remoteOrigins'] } : {};
    if (JSON.stringify(map[problemKey()] ?? null) !== originEditor.baseline) throw new Error('此题的本地题源已修改，请重新打开配置');
    if (reset) delete map[problemKey()];
    else {
      const value = { type: $('#exhloj-origin-type').value, target: $('#exhloj-origin-target').value,
        luoguId: $('#exhloj-origin-luoguId').value, extra_links: [] };
      if (value.luoguId && !luoguId(value.luoguId)) throw new Error('对应洛谷题号的格式不正确');
      const diff = $('#exhloj-origin-difficulty').value;
      if (diff !== '') {
        const difficulty = luoguDifficulty(diff); if (difficulty === undefined) throw new Error('请选择有效难度');
        Object.assign(value, { difficulty, difficultyScale: LUOGU_DIFFICULTY_SCALE });
      }
      for (const line of $('#exhloj-origin-extra').value.split('\n').filter(x => x.trim())) {
        const split = line.indexOf(',');
        if (split < 0 || !safeLink(line.slice(split + 1).trim())) throw new Error('附加链接格式错误');
        value.extra_links.push({ name: line.slice(0, split).trim(), link: line.slice(split + 1).trim() });
      }
      const origin = normalizeOrigin(value); if (!origin) throw new Error('原站编号格式不正确'); map[problemKey()] = origin;
    }
    cache['exhloj.remoteOrigins'] = map; save(CACHE_KEY, cache); remoteState = undefined;
    $('#exhloj-local-dialog')?.close(); remoteProblem(); notify(reset ? '已清除手动配置' : '本地题源已保存');
  }
  function openLuoguTool(value) {
    const id = luoguId(value); if (!id) throw new Error('请输入正确的洛谷题号，例如 P1001 或 CF1234A');
    const body = modal(`洛谷工具 · ${id}`, 'remote'), root = el('div'); body.append(root);
    const state = makeRemoteState(normalizeOrigin({ type: 'luogu', target: id })); state.root = root; renderRemote(state);
    loadRemoteMeta(state);
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  function zipContent(files) {
    const encoder = new TextEncoder(), chunks = [], central = []; let offset = 0, directorySize = 0;
    for (const file of files) {
      const name = encoder.encode(file.name), data = file.bytes instanceof Uint8Array ? file.bytes :
        file.bytes instanceof ArrayBuffer ? new Uint8Array(file.bytes) : encoder.encode(file.content); let crc = 0xffffffff;
      for (const byte of data) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8); crc = (crc ^ 0xffffffff) >>> 0;
      const header = new Uint8Array(30 + name.length), view = new DataView(header.buffer);
      view.setUint32(0, 0x04034b50, true); view.setUint16(4, 20, true); view.setUint16(6, 0x800, true);
      view.setUint16(12, 33, true); // DOS date: 1980-01-01
      view.setUint32(14, crc, true); view.setUint32(18, data.length, true); view.setUint32(22, data.length, true); view.setUint16(26, name.length, true); header.set(name, 30);
      const record = new Uint8Array(46 + name.length), r = new DataView(record.buffer);
      r.setUint32(0, 0x02014b50, true); r.setUint16(4, 20, true); r.setUint16(6, 20, true); r.setUint16(8, 0x800, true);
      r.setUint16(14, 33, true);
      r.setUint32(16, crc, true); r.setUint32(20, data.length, true); r.setUint32(24, data.length, true); r.setUint16(28, name.length, true); r.setUint32(42, offset, true); record.set(name, 46);
      chunks.push(header, data); central.push(record); offset += header.length + data.length; directorySize += record.length;
    }
    const end = new Uint8Array(22), e = new DataView(end.buffer);
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, directorySize, true); e.setUint32(16, offset, true);
    return new Blob([...chunks, ...central, end], { type: 'application/zip' });
  }
  async function exportRemote(state) {
    if (!state.problem) { state.problem = await luoguProblem(state.origin.luoguId); renderRemote(state); }
    const files = [{ name: 'statement.md', content: state.problem.statement }, { name: 'source.json', content: JSON.stringify({ source: state.origin, solutionsLoaded: state.solutions.length, pagesLoaded: state.solutionPage, exportedAt: new Date().toISOString() }, null, 2) }];
    state.solutions.forEach((solution, i) => files.push({ name: `solutions/${String(i + 1).padStart(3, '0')}-${solution.id.replace(/[^\w-]/g, '_').slice(0, 80)}.md`, content: `Author: ${solution.author}\n\n${solution.content}` }));
    download(`Luogu_${state.origin.luoguId}.zip`, zipContent(files), 'application/zip');
  }
  function remoteSubmissionTools() {
    if ($('#exhloj-local-origin-code')) return;
    const record = current('rdoc'); if (!record || record.code?.trim()) return;
    const id = (Array.isArray(record.judgeTexts) ? record.judgeTexts.join(' ') : '').match(/^ID\s*=\s*(\d+)/)?.[1];
    const platform = String(record.lang || '').split('.')[0]; if (!id || !['qoj', 'codeforces'].includes(platform)) return;
    let link = `https://qoj.ac/submission/${id}`;
    if (platform === 'codeforces') {
      const origin = inferOrigin(), cf = cfId(origin?.luoguId) || cfId(origin?.target);
      if (!cf) return;
      const contest = cf.match(/^CF(\d+)/)[1]; link = `https://codeforces.com/${+contest >= 100000 ? 'gym' : 'contest'}/${contest}/submission/${id}`;
    }
    const root = el('div', { class: 'section__body', id: 'exhloj-local-origin-code' });
    root.append(el('a', { href: link, target: '_blank', rel: 'noopener noreferrer' }, '原站提交'), button('读取原站公开代码', 'remote-code', { 'data-url': link }));
    (mainColumn() || document.body).append(root);
  }
  async function loadSubmissionCode(control) {
    const root = $('#exhloj-local-origin-code'), html = await externalText(control.dataset.url);
    if (!root?.isConnected) return;
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const source = doc.querySelector('#program-source, #submission-source-code, .submission-source-code, .card-body pre > code');
    if (!source || !source.textContent.trim()) throw new Error('原站没有公开可读取的代码；请打开原站提交查看');
    $('pre', root)?.remove(); const pre = el('pre'), code = el('code', { class: 'language-cpp' }, source.textContent); pre.append(code); root.append(pre);
  }


  // contest-helper / juan-monitor 共用串行请求、进度与取消控制。
  const workStates = { contest: {}, juan: {}, auto: {}, user: {}, oier: {}, planner: {} }, workJobs = new Map();
  const SNAPSHOT_KEY = 'exhloj.local.juan.snapshots.v1', ATTEND_KEY = 'exhloj.local.attended.v1';
  const VERDICTS = { 0: 'Waiting', 1: 'Accepted', 2: 'Wrong Answer', 3: 'Time Limit Exceeded', 4: 'Memory Limit Exceeded',
    5: 'Output Limit Exceeded', 6: 'Runtime Error', 7: 'Compile Error', 8: 'System Error', 9: 'Cancelled', 20: 'Running', 21: 'Compiling', 30: 'Ignored' };
  let netQueue = Promise.resolve(), lastWorkRequest = 0;
  function workError(message, budget = false) { const error = new Error(message); error.budget = budget; return error; }
  function checkJob(job, requesting = false) {
    if (job.controller.signal.aborted) throw workError('任务已取消');
    if (job.owner !== +user()._id) throw workError('登录账号已变化，任务停止');
    if (job.kind === 'planner' && (!settings.homeworkPlanner || job.epoch !== routeEpoch || job.address !== location.href ||
        job.domain !== domainId() || pageName() !== 'homework_main')) throw workError('作业页面或账号已变化，请重新查找');
    if (job.kind === 'user' && (job.epoch !== routeEpoch || job.address !== location.href || job.pageName !== pageName())) throw workError('页面已变化，请重新开始结算');
    if (requesting && job.count >= job.limit) throw workError(`达到 ${job.limit} 次请求上限；本次结果不完整`, true);
  }
  function pauseWork(ms, signal) {
    if (signal.aborted) return Promise.reject(workError('任务已取消'));
    return new Promise((resolve, reject) => {
      const cancel = () => { clearTimeout(timer); signal.removeEventListener('abort', cancel); reject(workError('任务已取消')); };
      const timer = setTimeout(() => { signal.removeEventListener('abort', cancel); resolve(); }, ms);
      signal.addEventListener('abort', cancel, { once: true });
    });
  }
  function updateWorkProgress(kind) {
    const state = workStates[kind], root = state.root;
    if (!root?.isConnected) return;
    const progress = $(`[data-work-progress="${kind}"]`, root);
    if (progress) progress.textContent = `${state.running ? '运行中' : state.status || '就绪'} · ${state.job?.count || 0} 次请求\n${state.message || ''}`;
  }
  async function workRequest(job, label, fn) {
    const operation = netQueue.then(async () => {
      checkJob(job, true);
      await pauseWork(Math.max(0, job.delay - (Date.now() - lastWorkRequest)), job.controller.signal);
      checkJob(job, true); job.count++; lastWorkRequest = Date.now();
      workStates[job.kind].message = label; updateWorkProgress(job.kind);
      return fn(job.controller.signal);
    });
    netQueue = operation.catch(() => {}); return operation;
  }
  function jobJSON(job, path, options = {}) {
    const url = new URL(path, location.origin);
    return workRequest(job, url.pathname + url.search, signal => requestJSON(url.href, { ...options, signal }));
  }
  function postOptions(data) {
    const body = { ...data }, csrf = $('input[name="_csrf"]')?.value || $('meta[name="csrf-token"]')?.content;
    if (csrf) body._csrf = csrf;
    return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  }
  async function jobBytes(job, address, label) {
    const url = new URL(address, location.origin);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw workError('附件链接无效');
    return workRequest(job, `下载附件：${label}`, async signal => {
      const abort = new AbortController(), cancel = () => abort.abort(), timer = setTimeout(cancel, 30000);
      signal.addEventListener('abort', cancel, { once: true });
      try {
        const response = await fetch(url.href, { credentials: url.origin === location.origin ? 'same-origin' : 'omit', signal: abort.signal });
        if (!response.ok) throw workError(`附件返回 HTTP ${response.status}`);
        if (+response.headers.get('content-length') > 64 * 1024 * 1024) throw workError('附件超过 64 MiB，请在原站单独下载');
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.length > 64 * 1024 * 1024) throw workError('附件超过 64 MiB，请在原站单独下载');
        return bytes;
      } finally { clearTimeout(timer); signal.removeEventListener('abort', cancel); }
    });
  }
  async function runWork(kind, fn, local = false) {
    if (kind === 'user' || kind === 'planner') syncPageContext();
    if (workJobs.has(kind)) throw workError('此模块已有任务运行，请等待或取消');
    if (!local && !(+user()._id > 0)) throw workError('请先登录 OJ');
    const state = workStates[kind], job = { kind, count: 0, limit: settings.helperRequestLimit,
      delay: settings.helperDelay, owner: +user()._id, domain: domainId(), epoch: routeEpoch, address: location.href, pageName: pageName(), controller: new AbortController() };
    workJobs.set(kind, job); Object.assign(state, { kind, job, running: true, status: '', message: '', errors: [] }); updateWorkProgress(kind);
    try { return await fn(job, state); }
    catch (error) {
      state.status = job.controller.signal.aborted ? '已取消' : '未完成'; state.errors.push(error.message);
      if (!job.controller.signal.aborted) notify(error.message, true);
    } finally {
      state.running = false; state.status ||= state.errors.length ? '完成，存在缺失' : '已完成'; workJobs.delete(kind);
      updateWorkProgress(kind); showWorkErrors(state);
    }
  }
  function showWorkErrors(state) {
    const root = state.root; if (!root?.isConnected) return;
    let area = $(`[data-work-errors="${state.kind}"]`, root);
    if (!area) { area = el('div', { class: 'exhloj-work-errors', role: 'status', 'data-work-errors': state.kind }); root.append(area); }
    area.textContent = (state.errors || []).join('\n');
  }
  function workProgress(root, kind) {
    const row = el('div'); row.append(el('pre', { class: 'exhloj-work-progress', 'data-work-progress': kind, 'aria-live': 'polite' }), button('取消任务', 'work-cancel', { 'data-kind': kind })); root.append(row);
    workStates[kind].root = root; workStates[kind].kind = kind; updateWorkProgress(kind);
  }
  async function listPages(job, path, key, onPage = () => {}) {
    const result = [], signatures = new Set();
    try { for (let number = 1; number <= settings.helperPageLimit; number++) {
      const url = new URL(path, location.origin); url.searchParams.set('page', number);
      const body = await jobJSON(job, url.href), rows = body[key] ?? body.data?.[key];
      if (!Array.isArray(rows)) throw workError(`接口未返回 ${key} 列表`);
      onPage(body);
      if (!rows.length) return result;
      const signature = JSON.stringify(rows.map(row => String(row._id ?? row.docId ?? `${row.uid}/${row.pid}`)));
      if (signatures.has(signature)) throw workError('分页重复，已停止扫描；结果不完整');
      signatures.add(signature); result.push(...rows);
      const pages = Number(body.pageCount ?? body.totalPages ?? body.rpages ?? body.tpages ?? body.upcount ?? body.data?.upcount);
      if (pages > 0 && number >= pages) return result;
      if (number === settings.helperPageLimit) throw Object.assign(workError(`达到 ${number} 页上限；结果不完整`), { rows: result });
    } } catch (error) { error.rows ||= result; throw error; }
    return result;
  }
  function domainList(value) {
    const ids = [...new Set(String(value).split(/[\s,]+/).filter(Boolean))];
    if (!ids.length || ids.some(id => !/^[\p{L}\p{N}_-]{1,80}$/u.test(id))) throw workError('域 ID 格式不正确');
    return ids;
  }
  const seg = value => encodeURIComponent(String(value));
  function contestURL(domain, kind, id, suffix = '') { return `/d/${seg(domain)}/${kind}/${seg(id)}${suffix}`; }
  function alphabet(index) { let text = ''; do { text = String.fromCharCode(65 + index % 26) + text; index = Math.floor(index / 26) - 1; } while (index >= 0); return text; }
  function objectId(value) {
    if (typeof value === 'string') { const id = value.replace(/^ObjectId::/, ''); return /^[\da-f]{24}$/i.test(id) ? id : ''; }
    if (isObject(value)) return objectId(value.$oid || value.rid || value._id || value.raw || '');
    return '';
  }
  function recordTime(record) {
    for (const value of [record.submitAt, record.createdAt, record.timeAt]) {
      if (!value) continue;
      const time = typeof value === 'number' ? (value < 1e11 ? value * 1000 : value) : new Date(value).getTime();
      if (Number.isFinite(time)) return time;
    }
    return core.getTimeByObjectId(objectId(record._id || record.rid))?.getTime() || 0;
  }
  function textOnly(value) { return new DOMParser().parseFromString(String(value ?? ''), 'text/html').body.textContent || ''; }
  function csvField(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    let text = String(value ?? ''); if (/^[=+@\t\r]|^-\D/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }
  function csvContent(headers, rows) { return '\ufeff' + [headers, ...rows].map(row => row.map(csvField).join(',')).join('\r\n'); }
  function safeArchivePath(value) {
    const path = String(value).replace(/\\/g, '/'), parts = path.split('/');
    if (!path || path.startsWith('/') || parts.some(part => !part || part === '.' || part === '..' || /[\x00-\x1f:*?"<>|]/.test(part))) throw workError('附件文件名不合法');
    return path;
  }
  function fileReferences(markdown, pdoc) {
    const names = new Set();
    for (const match of markdown.matchAll(/file:\/\/([^\s)<>"']+)/g)) { try { names.add(decodeURIComponent(match[1])); } catch { names.add(match[1]); } }
    for (const file of Array.isArray(pdoc.additional_file) ? pdoc.additional_file : []) if (typeof file.name === 'string') names.add(file.name);
    return [...names];
  }
  function contestContext() {
    const match = location.pathname.match(/\/((?:contest|homework))\/([^/]+)/), tdoc = current('tdoc');
    return { domain: domainId(), kind: match?.[1] || (pageName().startsWith('homework') ? 'homework' : 'contest'), id: String(match?.[2] || tdoc?.docId || tdoc?._id || '') };
  }
  function contestInput() {
    const form = $('#exhloj-contest-form');
    const domain = domainList(form.elements.domain.value)[0], kind = form.elements.kind.value, id = form.elements.tid.value.trim();
    if (!['contest', 'homework'].includes(kind) || !/^(?:[\da-f]{24}|\d+)$/i.test(id)) throw workError('请输入正确的比赛 / 作业 ID');
    return { domain, kind, id, files: form.elements.files.checked, details: form.elements.details.checked };
  }
  const fileDetailPage = () => /^(contest|homework)_detail$/.test(pageName());
  const validFileName = name => typeof name === 'string' && !!name && !/[\\\x00-\x1f]/.test(name) && name.split('/').every(part => part && part !== '.' && part !== '..');
  function nativeFileSections(target) {
    if (!fileDetailPage()) return [];
    const base = contestURL(target.domain, target.kind, target.id, '/file/'), groups = [];
    for (const fragment of $$('.section > .files:is([data-fragment-id="files"],[data-fragment-id="files-public"],[data-fragment-id="files-private"])')) {
      const section = fragment.parentElement, items = [], rows = $$('tbody tr', fragment);
      if (!section.closest('main,.main')) continue;
      for (const row of rows) {
        const link = $('.col--name a[href]', row), name = row.dataset.filename || link?.textContent.trim();
        if (!link || !validFileName(name)) continue;
        let url; try { url = new URL(link.href); } catch { continue; }
        if (url.origin !== location.origin || !url.pathname.startsWith(base)) continue;
        const suffix = url.pathname.slice(base.length);
        const type = suffix.startsWith('private/') ? 'private' : 'public';
        const tail = suffix.replace(/^(public|private)\//, '');
        try { if (decodeURIComponent(tail) !== name) continue; } catch { continue; }
        items.push({ name, type, href: url.href, size: row.dataset.size, sizeText: $('.col--size', row)?.textContent.trim() });
      }
      // Only fold a standalone download list. Keep forms, extra links and file-management actions on the site.
      const downloads = new Set(items.map(item => item.href));
      const canFold = items.length && items.length === rows.length &&
        [...section.children].every(child => child === fragment || child.matches('.section__header')) &&
        !section.closest('form') && !section.querySelector('form,button,select,textarea,input:not([type="checkbox"]),.section__header a,.section__tools') &&
        $$('a[href]', fragment).every(link => downloads.has(link.href));
      if (items.length) groups.push({ section, items, canFold });
    }
    return groups;
  }
  function syncNativeFileSections() {
    const reachable = settings.contestHelper && ($('#exhloj-title-toggle') || $('.exhloj-local-menu') || typeof GM_registerMenuCommand === 'function');
    const folded = new Set(reachable && fileDetailPage() ? nativeFileSections(contestContext()).filter(group => group.canFold).map(group => group.section) : []);
    for (const section of $$('[data-exh-files-in-helper]')) if (!folded.has(section)) section.removeAttribute('data-exh-files-in-helper');
    for (const section of folded) section.setAttribute('data-exh-files-in-helper', '');
  }
  function mountContestFiles(box, form) {
    const heading = el('h3', { id: 'exhloj-files-heading' }), list = el('ul'), status = el('div', { 'aria-live': 'polite' });
    box.append(heading, list, status);
    let generation = 0, inputKey, controller;
    const epoch = routeEpoch, owner = routeOwner, address = location.href, name = pageName();
    const active = gen => gen === generation && box.closest('dialog')?.open && routeEpoch === epoch &&
      location.href === address && String(user()._id || 0) === owner && pageName() === name;
    function update(onOpen = false) {
      const key = JSON.stringify(['domain', 'kind', 'tid'].map(key => form.elements[key].value));
      if (key === inputKey) return;
      inputKey = key; const gen = ++generation; controller?.abort();
      const label = form.elements.kind.value === 'homework' ? '作业' : '比赛';
      heading.textContent = label + '附件'; list.replaceChildren(); status.replaceChildren();
      let target;
      try { target = contestInput(); } catch { status.textContent = '填写域和有效的比赛 / 作业 ID 后可查看附件。'; return; }
      const context = contestContext(), here = /^(contest|homework)_(detail|scoreboard)$/.test(pageName()) &&
        context.domain === target.domain && context.kind === target.kind && context.id === target.id;
      const groups = here ? nativeFileSections(target) : [];
      const matches = doc => doc && (!doc.docId && !doc._id || String(doc.docId || doc._id) === target.id);
      const local = here && current('tdoc');
      function draw(doc, availablePrivate) {
        const files = new Map();
        const add = item => files.set(item.type + '/' + item.name, item);
        for (const [type, records] of [['public', doc?.files], ['private', target.kind === 'contest' && availablePrivate]]) {
          for (const file of Array.isArray(records) ? records : []) if (validFileName(file?.name))
            add({ name: file.name, size: file.size, type, href: contestURL(target.domain, target.kind, target.id, '/file/' + type + '/' + seg(file.name)) });
        }
        // The site's link wins (including its query string). Never read the unfiltered tdoc.privateFiles.
        for (const group of groups) for (const item of group.items) add(item);
        list.replaceChildren();
        for (const file of files.values()) {
          const li = el('li');
          li.append(el('a', { href: file.href, download: file.name }, file.name), el('small', {}, file.sizeText || niceSize(file.size)));
          list.append(li);
        }
        heading.textContent = label + '附件' + (files.size ? '（' + files.size + '）' : '');
        status.textContent = files.size ? '' : '暂无可下载的附件。';
      }
      function offer(text, action) {
        const btn = el('button', { type: 'button', class: 'exhloj-local-button' }, action);
        btn.addEventListener('click', read); status.replaceChildren(text, btn);
      }
      async function read() {
        if (!active(gen)) return;
        status.textContent = '正在读取附件…';
        try {
          controller = new AbortController();
          const data = here && fileDetailPage() ? await loadPage() : await requestJSON(contestURL(target.domain, target.kind, target.id), { signal: controller.signal });
          if (!active(gen)) return;
          if (!matches(data.tdoc)) throw new Error('未读到这场比赛或作业的信息');
          draw(data.tdoc, data.files);
        } catch (error) { if (active(gen)) offer(error.message + ' ', '重试'); }
      }
      const known = matches(local) && Array.isArray(local.files);
      if (known || groups.length) draw(known ? local : null, matches(local) && fileDetailPage() && current('files'));
      if (known) return;
      if (here && onOpen) read(); else offer('', '查看附件');
    }
    for (const field of ['domain', 'kind', 'tid']) for (const event of ['input', 'change'])
      form.elements[field].addEventListener(event, () => update());
    list.addEventListener('click', event => { if (!active(generation)) event.preventDefault(); });
    box.closest('dialog').addEventListener('close', () => { generation++; controller?.abort(); }, { once: true });
    update(true);
  }
  function openContestHelper() {
    if (!settings.contestHelper) throw workError('请先启用 contest-helper');
    const context = contestContext(), body = modal(context.kind === 'homework' ? '作业助手' : '比赛助手', 'contest'), form = el('form', { id: 'exhloj-contest-form' });
    if (pageName() === 'homework_main' && settings.homeworkPlanner) body.append(button('补题计划', 'homework-plan-open'));
    for (const [name, title, value] of [['domain', '域 ID', context.domain], ['tid', '比赛 / 作业 ID', context.id]]) {
      const label = el('label', {}, title + ' '); label.append(el('input', { type: 'text', name, value, required: true })); form.append(label);
    }
    const kind = el('select', { name: 'kind' }); kind.append(el('option', { value: 'contest' }, '比赛'), el('option', { value: 'homework' }, '作业')); kind.value = context.kind; form.append(kind);
    const files = el('section', { id: 'exhloj-contest-files', 'aria-labelledby': 'exhloj-files-heading' }); form.append(files);
    for (const [name, title, checked] of [['files', '打包题面引用的附件及公开比赛附件', settings.contestFiles], ['details', '提交导出包含时间 / 内存详情（逐条读取）', settings.contestDetails]]) {
      const label = el('label'), input = el('input', { type: 'checkbox', name }); input.checked = checked; label.append(input, title); form.append(label);
    }
    form.append(button('导出题面 ZIP', 'contest-statements'), button('导出提交 CSV', 'contest-records-csv'), button('导出提交 JSON', 'contest-records-json'), button('导出 Ghost', 'contest-ghost'));
    body.append(form); mountContestFiles(files, form); workProgress(body, 'contest');
    body.append(el('h3', {}, '报名工具'), button('自动报名设置', 'panel-attend'), el('p', {}, '检查配置范围内尚未结束、未报名的比赛与作业。'));
    body.append(button('检查待报名', 'attend-preview'), el('div', { id: 'exhloj-attend-results' }));
    workProgress(body, 'auto'); showWorkErrors(workStates.contest); showWorkErrors(workStates.auto);
  }
  async function contestDocument(job, target) {
    const context = contestContext();
    let body = context.domain === target.domain && context.kind === target.kind && context.id === target.id && current('tdoc') ?
      { tdoc: current('tdoc'), pdict: current('pdict') || {}, tsdoc: current('tsdoc') } : await jobJSON(job, contestURL(target.domain, target.kind, target.id));
    if (!body.tdoc || !Array.isArray(body.tdoc.pids)) throw workError('未读取到比赛题目列表，请检查权限');
    return body;
  }
  async function exportContestStatements(target) {
    return runWork('contest', async (job, state) => {
      const body = await contestDocument(job, target), tdoc = body.tdoc;
      if (tdoc.duration && !body.tsdoc?.startAt && +tdoc.owner !== +user()._id) throw workError('请先在原站开始灵活计时比赛，再导出题面');
      const files = [], report = { version: VERSION, title: tdoc.title, target, problems: [], errors: [] };
      for (const [index, pid] of tdoc.pids.entries()) {
        const letter = alphabet(index), record = { id: letter, pid, attachments: [] }; report.problems.push(record);
        try {
          const url = `/d/${seg(target.domain)}/p/${seg(pid)}?tid=${seg(target.id)}`;
          const data = await jobJSON(job, url), pdoc = data.pdoc;
          if (!pdoc || typeof pdoc.content !== 'string' && !isObject(pdoc.content)) throw workError('题面未开放或接口没有返回正文');
          let markdown = markdownContent(pdoc.content);
          if (target.files) {
            const names = fileReferences(markdown, pdoc), safe = [];
            for (const name of names) { try { safe.push({ name, path: safeArchivePath(name) }); } catch (error) { report.errors.push(`${letter}/${name}: ${error.message}`); } }
            if (safe.length) {
              let links = {};
              try {
                const response = await jobJSON(job, `/d/${seg(target.domain)}/p/${seg(pid)}/files?tid=${seg(target.id)}`, postOptions({ operation: 'get_links', type: 'additional_file', files: safe.map(x => x.name) }));
                links = response.links || {};
              } catch (error) { if (job.controller.signal.aborted || error.budget) throw error; report.errors.push(`${letter} 附件链接: ${error.message}`); }
              for (const file of safe) {
                try {
                  const link = links[file.name]; if (!link) throw workError('未返回附件链接');
                  files.push({ name: `${letter}/files/${file.path}`, bytes: await jobBytes(job, link, file.name) }); record.attachments.push(file.name);
                  for (const token of [file.name, encodeURI(file.name), encodeURIComponent(file.name)]) markdown = markdown.split('file://' + token).join('files/' + file.path.split('/').map(seg).join('/'));
                } catch (error) { if (job.controller.signal.aborted || error.budget) throw error; report.errors.push(`${letter}/${file.name}: ${error.message}`); }
              }
            }
          }
          const config = isObject(pdoc.config) ? pdoc.config : {};
          files.push({ name: `${letter}/statement.md`, content: `# ${pdoc.title || letter}\n\nTime: ${config.timeMax ?? '?'} ms\nMemory: ${config.memoryMax ?? '?'} MiB\n\n${markdown}` }); record.title = pdoc.title;
        } catch (error) {
          if (job.controller.signal.aborted || error.budget) throw error;
          report.errors.push(`${letter}: ${error.message}`); files.push({ name: `${letter}/ERROR.txt`, content: error.message });
        }
      }
      if (target.files && target.kind === 'contest') for (const file of Array.isArray(tdoc.files) ? tdoc.files : []) {
        try {
          const name = safeArchivePath(file.name);
          files.push({ name: `attachments/${name}`, bytes: await jobBytes(job, contestURL(target.domain, target.kind, target.id, `/file/public/${seg(file.name)}`), file.name) });
        } catch (error) { if (job.controller.signal.aborted || error.budget) throw error; report.errors.push(`比赛附件 ${file.name}: ${error.message}`); }
      }
      report.complete = !report.errors.length; state.errors.push(...report.errors); report.exportedAt = new Date().toISOString();
      files.push({ name: 'REPORT.json', content: JSON.stringify(report, null, 2) });
      download(`contest-${target.id}.zip`, zipContent(files), 'application/zip'); state.message = `已打包 ${tdoc.pids.length} 道题；缺失项目 ${report.errors.length}，详见 REPORT.json`;
    });
  }
  async function collectContestRecords(job, target) {
    const body = await contestDocument(job, target), tdoc = body.tdoc, users = {}, problems = tdoc.pids.map((pid, i) => ({ id: alphabet(i), pid, title: body.pdict?.[pid]?.title || '', fullScore: tdoc.score?.[pid] || 100 }));
    const rows = await listPages(job, `/d/${seg(target.domain)}/record?tid=${seg(target.id)}`, 'rdocs', page => Object.assign(users, page.udict || {}));
    const unique = new Map();
    for (let record of rows) {
      const rid = objectId(record._id); if (!rid || unique.has(rid)) continue;
      let detail = {};
      if (target.details) { const response = await jobJSON(job, `/d/${seg(target.domain)}/record/${seg(rid)}`); detail = response; record = { ...record, ...response.rdoc }; }
      const problem = problems.find(p => String(p.pid) === String(record.pid ?? detail.pdoc?.docId)); if (!problem) continue;
      if (detail.udoc) users[record.uid] = detail.udoc;
      const cases = Array.isArray(record.testCases) ? record.testCases : [];
      const at = recordTime(record), begin = new Date(tdoc.beginAt).getTime();
      unique.set(rid, { rid, uid: record.uid, submitter: String(users[record.uid]?.uname || `User ${record.uid}`), problem: problem.id, pid: problem.pid,
        score: record.score ?? '', status: Number(record.status), verdict: VERDICTS[record.status] || `Status ${record.status}`,
        submitTime: at, elapsed: Number.isFinite(begin) && at ? at - begin : null,
        codeSize: typeof record.code === 'string' ? record.code.length : record.length ?? null,
        maxTime: cases.length ? Math.max(0, ...cases.map(x => +x.time || 0)) : record.time ?? null,
        maxMemory: cases.length ? Math.max(0, ...cases.map(x => +x.memory || 0)) : record.memory ?? null,
        judgedCases: cases.length ? cases.filter(x => ![0, 9, 20, 21].includes(+x.status)).length : null });
    }
    return { version: VERSION, target, title: tdoc.title || target.id, beginAt: tdoc.beginAt, endAt: tdoc.endAt, problems, records: [...unique.values()].sort((a, b) => a.submitTime - b.submitTime || a.rid.localeCompare(b.rid)) };
  }
  function ghostText(data) {
    const clean = value => String(value ?? '').replace(/[\r\n,"\t]/g, ' '), teams = [...new Set(data.records.map(x => String(x.uid)))];
    const minutes = Math.max(0, Math.round((new Date(data.endAt) - new Date(data.beginAt)) / 60000)) || 0;
    return [`@contest "${clean(data.title)}"`, `@contlen ${minutes}`, `@problems ${data.problems.length}`, `@teams ${teams.length}`, `@submissions ${data.records.length}`,
      ...data.problems.map(p => `@p ${p.id},${clean(p.title)},20,0`), ...teams.map((uid, i) => `@t ${i + 1},0,1,${clean(data.records.find(r => String(r.uid) === uid).submitter)}`),
      ...data.records.map(r => `@s ${teams.indexOf(String(r.uid)) + 1},${r.problem},0,${Math.max(0, Math.ceil((r.elapsed || 0) / 1000))},${r.status === 1 ? 'AC' : 'RJ'},${r.score}`)].join('\n') + '\n';
  }
  async function exportContestRecords(target, format) {
    return runWork('contest', async (job, state) => {
      const data = await collectContestRecords(job, target); state.result = data;
      if (format === 'json') download(`contest-${target.id}-records.json`, JSON.stringify(data, null, 2));
      else if (format === 'ghost') download(`contest-${target.id}.ghost`, ghostText(data), 'text/plain;charset=utf-8');
      else download(`contest-${target.id}-records.csv`, csvContent(['submitter', 'uid', 'problem', 'pid', 'score', 'status', 'submitTime', 'elapsedMs', 'codeSize', 'maxTimeMs', 'maxMemoryKiB', 'judgedCases'],
        data.records.map(r => [r.submitter, r.uid, r.problem, r.pid, r.score, r.verdict, r.submitTime ? new Date(r.submitTime).toISOString() : '', r.elapsed, r.codeSize, r.maxTime, r.maxMemory, r.judgedCases])), 'text/csv;charset=utf-8');
      state.message = `已导出 ${data.records.length} 次提交，${data.problems.length} 道题`;
    });
  }
  function attendTargets() {
    const targets = [];
    for (const line of settings.autoAttendTargets.split(/[\s,]+/).filter(Boolean)) {
      const [domain, kind, extra] = line.split('/');
      domainList(domain);
      if (extra || !['contest', 'homework'].includes(kind)) throw workError('报名目标格式应为 域ID/contest 或 域ID/homework');
      if (!targets.some(t => t.domain === domain && t.kind === kind)) targets.push({ domain, kind });
    }
    if (!targets.length) throw workError('请先在设置中填写报名目标');
    return targets;
  }
  async function findAttendCandidates(job) {
    const results = [], known = stored(ATTEND_KEY, {}), rules = settings.autoAttendRules.split(/[\s,]+/).filter(Boolean);
    for (const target of attendTargets()) {
      const statuses = {}, docs = await listPages(job, `/d/${seg(target.domain)}/${target.kind}`, 'tdocs', page => Object.assign(statuses, page.tsdict || {}));
      for (const tdoc of docs) {
        const id = String(tdoc.docId || tdoc._id || ''), key = `${target.domain}/${target.kind}/${id}`, end = new Date(tdoc.endAt).getTime();
        if (!id || !Number.isFinite(end) || end <= Date.now() || (settings.autoAttendTitle && !String(tdoc.title).includes(settings.autoAttendTitle)) || (rules.length && !rules.includes(tdoc.rule))) continue;
        if (known[key] || statuses[id]?.attend === 1) continue;
        const detail = await jobJSON(job, contestURL(target.domain, target.kind, id));
        if (detail.tsdoc?.attend || +detail.tdoc?.owner === +user()._id) continue;
        results.push({ ...target, id, key, title: String(tdoc.title || id), endAt: end });
      }
    }
    return results;
  }
  async function attendOne(job, candidate) {
    await jobJSON(job, contestURL(candidate.domain, candidate.kind, candidate.id), postOptions({ operation: 'attend' }));
    const known = stored(ATTEND_KEY, {}), next = {};
    if (isObject(known)) for (const [key, end] of Object.entries(known)) if (end > Date.now()) next[key] = end;
    next[candidate.key] = candidate.endAt; save(ATTEND_KEY, next);
  }
  function renderAttendCandidates() {
    const box = $('#exhloj-attend-results'); if (!box) return;
    const list = workStates.auto.candidates || []; box.replaceChildren(el('p', {}, `待报名 ${list.length} 项`));
    list.forEach((item, index) => { const row = el('p'); row.append(el('a', { href: contestURL(item.domain, item.kind, item.id), target: '_blank', rel: 'noopener noreferrer' }, `${item.domain} · ${item.title}`), button('报名', 'attend-one', { 'data-index': index })); box.append(row); });
  }
  async function checkAttendance(automatic = false) {
    return runWork('auto', async (job, state) => {
      state.candidates = []; renderAttendCandidates();
      state.candidates = await findAttendCandidates(job); renderAttendCandidates();
      if (automatic) {
        for (const item of state.candidates) {
          if (!settings.autoAttend || !settings.contestHelper) break;
          await attendOne(job, item);
        }
        state.message = `自动报名处理 ${state.candidates.length} 项`; state.candidates = []; renderAttendCandidates();
      } else state.message = `检查完成，待报名 ${state.candidates.length} 项`;
    });
  }
  let autoTimer, autoSignature = '';
  function configureAutoAttend() {
    const signature = JSON.stringify([settings.contestHelper, settings.autoAttend, settings.autoAttendTargets, settings.autoAttendTitle, settings.autoAttendRules, settings.autoAttendInterval, user()._id]);
    if (signature === autoSignature) return;
    autoSignature = signature; clearTimeout(autoTimer); workJobs.get('auto')?.controller.abort();
    if (!settings.contestHelper || !settings.autoAttend || !(+user()._id > 0) || !settings.autoAttendTargets) return;
    const tick = async () => {
      if (signature !== autoSignature) return;
      const last = stored('exhloj.local.autoAttend.lastRun', 0), gap = settings.autoAttendInterval * 1000;
      if (Date.now() - last >= gap && !workJobs.has('auto')) {
        save('exhloj.local.autoAttend.lastRun', Date.now()); await task(() => checkAttendance(true));
      }
      if (signature === autoSignature) autoTimer = setTimeout(tick, gap);
    };
    autoTimer = setTimeout(tick, 300);
  }

  // 榜单按原始 score（100 分制）判断满分，不能把列中最高的部分分当作 AC。
  function boardAccepts(cell, rule, fullScore) {
    if (!cell) return [];
    if (cell.type === 'records' && Array.isArray(cell.raw)) return cell.raw.flatMap(part => boardAccepts({ ...part, type: 'record' }, rule, fullScore));
    const raw = cell.raw;
    const explicit = isObject(raw) ? raw.status : undefined;
    let accepted;
    if (explicit !== undefined) accepted = +explicit === 1;
    else if (cell.score !== undefined && cell.score !== null) accepted = Number(cell.score) >= 100;
    else if (rule === 'acm') accepted = /icon-check/.test(String(cell.value)) || /^\+\d*(?:\s|$)/.test(textOnly(cell.value).trim());
    else accepted = /^\d+(?:\.\d+)?(?:\s|\(|$)/.test(textOnly(cell.value).trim()) && parseFloat(textOnly(cell.value)) >= fullScore;
    return accepted ? [{ time: recordTime({ _id: objectId(raw) }), rid: objectId(raw) }] : [];
  }
  function acceptedBoard(body, domain, onAccept, onName) {
    const rows = body.rows; if (!Array.isArray(rows)) throw workError('榜单没有返回 rows，可能无权访问');
    const header = rows.find(row => Array.isArray(row) && row.some(cell => cell?.type === 'problem'));
    if (!header) { if (rows.length > 1 && body.tdoc?.pids?.length) throw workError('无法识别榜单题目列'); return; }
    const columns = header.map((cell, index) => ({ cell, index })).filter(x => x.cell?.type === 'problem');
    for (const row of rows) {
      if (row === header || !Array.isArray(row)) continue;
      const u = row.find(cell => cell?.type === 'user'), uid = Number(u?.raw);
      if (!Number.isSafeInteger(uid) || uid <= 0) continue;
      onName(uid, String(body.udict?.[uid]?.uname || textOnly(u.value) || `User ${uid}`));
      for (const { cell, index } of columns) {
        const pid = isObject(cell.raw) ? cell.raw.docId ?? cell.raw.pid : cell.raw;
        if (pid === undefined || pid === null) continue;
        for (const evidence of boardAccepts(row[index], body.tdoc?.rule, Number(body.tdoc?.score?.[pid]) || 100)) onAccept(uid, domain, pid, evidence.time);
      }
    }
  }
  function monitorFormSettings() {
    const form = $('#exhloj-juan-form'), domains = domainList(form.elements.domains.value);
    return { domains, records: form.elements.records.checked, contests: form.elements.contests.checked, homeworks: form.elements.homeworks.checked, period: +form.elements.period.value };
  }
  function openJuanMonitor() {
    if (!settings.juanMonitor) throw workError('请先启用 juan-monitor');
    const body = modal('卷王监视器', 'juan'), form = el('form', { id: 'exhloj-juan-form' });
    body.append(el('p', {}, '同一用户在同一域通过同一道题只计一次。区间 AC 按可见提交时间去重；缺少时间的榜单成绩仅计入累计。'));
    const label = el('label', {}, '训练域 ID（每行一个）'), domains = el('textarea', { name: 'domains' }); domains.value = settings.juanDomains || domainId(); label.append(domains); form.append(label, button('读取可访问域', 'juan-domains'), el('div', { id: 'exhloj-juan-domains' }));
    for (const [name, text, checked] of [['records', '公开 AC 提交', settings.juanRecords], ['contests', '比赛榜单', settings.juanContests], ['homeworks', '作业榜单', settings.juanHomeworks]]) {
      const label = el('label'), input = el('input', { type: 'checkbox', name }); input.checked = checked; label.append(input, text); form.append(label);
    }
    const period = el('select', { name: 'period' });
    for (const [days, text] of [[0.25, '6 小时'], [1, '1 天'], [3, '3 天'], [7, '7 天'], [30, '30 天'], [90, '90 天'], [365, '1 年']]) period.append(el('option', { value: days }, text));
    period.value = String(settings.juanPeriod); form.append(el('span', {}, '近期范围 '), period, button('开始统计', 'juan-start'));
    body.append(form); workProgress(body, 'juan');
    body.append(button('导出 CSV', 'juan-csv'), button('导出 JSON', 'juan-json'), button('复制榜单', 'juan-copy'), el('div', { class: 'exhloj-work-results', id: 'exhloj-juan-results' }));
    renderJuanResults(); showWorkErrors(workStates.juan);
  }
  function renderJuanResults() {
    const box = $('#exhloj-juan-results'), state = workStates.juan; if (!box || !state.result) return;
    const result = state.result;
    box.replaceChildren(el('p', {}, `${result.complete ? '扫描完成' : '部分结果（不保存快照）'} · ${result.rows.length} 名用户 · ${result.period} 天内 AC · 无时间证据 ${result.unknownTime} 项`));
    box.append(el('p', {}, result.baseline ? `新增列与 ${new Date(result.baseline).toLocaleString()} 的相同范围快照比较` : '暂无可比较的完整快照，新增列显示 —'));
    const table = el('table'), head = el('tr'); for (const title of ['排名', '用户', '累计 AC', '区间 AC', '较上次新增']) head.append(el('th', {}, title)); table.append(head);
    result.rows.slice(0, 100).forEach((row, index) => {
      const tr = el('tr'), who = el('td'); who.append(el('a', { href: `/user/${row.uid}`, target: '_blank', rel: 'noopener noreferrer' }, `${row.name} (${row.uid})`));
      tr.append(el('td', {}, index + 1), who, el('td', {}, row.total), el('td', {}, row.recent), el('td', {}, row.added ?? '—')); table.append(tr);
    }); box.append(table);
  }
  async function scanJuan(config) {
    if (!config.records && !config.contests && !config.homeworks) throw workError('请至少选择一种统计来源');
    settings.juanDomains = config.domains.join('\n'); settings.juanRecords = config.records; settings.juanContests = config.contests; settings.juanHomeworks = config.homeworks; settings.juanPeriod = config.period; save(SETTINGS_KEY, settings);
    return runWork('juan', async (job, state) => {
      state.result = undefined; const users = new Map(), now = Date.now(), cutoff = now - config.period * 86400000;
      const get = uid => { if (!users.has(uid)) users.set(uid, { uid, name: `User ${uid}`, solved: new Map() }); return users.get(uid); };
      const name = (uid, value) => { if (+uid > 0 && value) get(+uid).name = String(value); };
      const accept = (uid, domain, pid, time) => {
        uid = +uid; if (!Number.isSafeInteger(uid) || uid <= 0 || pid === undefined || pid === null) return;
        const solved = get(uid).solved, key = `${domain}/${pid}`; solved.set(key, Math.max(solved.get(key) || 0, time > 0 && time <= now + 60000 ? time : 0));
      };
      const ingestRecords = (rows, domain) => { for (const r of rows) if (+r.status === 1) accept(r.uid, domain, r.pid, recordTime(r)); };
      const fail = (label, error) => { if (job.controller.signal.aborted || error.budget) throw error; state.errors.push(`${label}: ${error.message}`); };
      try { for (const domain of config.domains) {
        if (config.records) {
          try { ingestRecords(await listPages(job, `/d/${seg(domain)}/record?status=1`, 'rdocs', page => { for (const [uid, u] of Object.entries(page.udict || {})) name(uid, u.uname); }), domain); }
          catch (error) { if (error.rows) ingestRecords(error.rows, domain); fail(`${domain} 提交`, error); }
        }
        for (const [kind, enabled] of [['contest', config.contests], ['homework', config.homeworks]]) {
          if (!enabled) continue; let docs = [];
          try { docs = await listPages(job, `/d/${seg(domain)}/${kind}`, 'tdocs'); }
          catch (error) { docs = error.rows || []; fail(`${domain}/${kind} 列表`, error); }
          const seen = new Set();
          for (const doc of docs) {
            const id = String(doc.docId || doc._id || ''); if (!id || seen.has(id)) continue; seen.add(id);
            try { acceptedBoard(await jobJSON(job, contestURL(domain, kind, id, '/scoreboard')), domain, accept, name); }
            catch (error) { fail(`${domain}/${kind}/${id}`, error); }
          }
        }
      } } catch (error) { state.errors.push(error.message); state.status = job.controller.signal.aborted ? '已取消' : '未完成'; }
      const complete = !state.errors.length, scope = JSON.stringify([+user()._id, [...config.domains].sort(), config.records, config.contests, config.homeworks]);
      const snapshots = stored(SNAPSHOT_KEY, {}), prior = isObject(snapshots) ? snapshots[scope] : undefined;
      const baseline = complete && isObject(prior?.solved) ? prior : null;
      let unknownTime = 0;
      const rows = [...users.values()].filter(u => u.solved.size).map(u => {
        const before = new Set(baseline?.solved?.[u.uid] || []), keys = [...u.solved.keys()]; unknownTime += [...u.solved.values()].filter(time => !time).length;
        return { uid: u.uid, name: u.name, total: keys.length, recent: [...u.solved.values()].filter(time => time >= cutoff).length, added: baseline ? keys.filter(key => !before.has(key)).length : null };
      }).sort((a, b) => b.recent - a.recent || b.total - a.total || a.uid - b.uid);
      state.result = { version: VERSION, generatedAt: now, config, period: config.period, complete, baseline: baseline?.time || null, unknownTime, rows, errors: state.errors };
      if (complete) {
        const saved = { time: now, solved: Object.fromEntries([...users.values()].filter(u => u.solved.size).map(u => [u.uid, [...u.solved.keys()].sort()])),
          history: [...(Array.isArray(prior?.history) ? prior.history : []).slice(-30), { time: now, counts: Object.fromEntries(rows.map(r => [r.uid, r.total])) }] };
        const entries = Object.entries(isObject(snapshots) ? snapshots : {}).filter(([key]) => key !== scope).sort((a, b) => (a[1]?.time || 0) - (b[1]?.time || 0)).slice(-4);
        const next = { ...Object.fromEntries(entries), [scope]: saved };
        if (JSON.stringify(next).length <= 8 * 1024 * 1024) save(SNAPSHOT_KEY, next);
        else state.errors.push('结果过大，本次快照未保存');
      }
      state.message = `统计 ${rows.length} 名用户；按区间 AC 排序，同题同域去重`; renderJuanResults();
      try { if (page.UiContext?.exhloj) page.UiContext.exhloj['juan-monitor'] = state.result; } catch {}
    });
  }
  function juanResult() { const result = workStates.juan.result; if (!result) throw workError('请先完成一次统计'); return result; }


  // user：所有资料编辑和 Rating 结算均在本机完成，不设置指定 UID 的编辑门槛。
  const USER_INITIAL_RATING = 1800;
  const USER_DISPLAY_MODES = [['no-change', '不更改'], ['display-realname', '显示姓名'], ['display-realname-color', '姓名及颜色'],
    ['display-username', '显示用户名'], ['display-username-color', '用户名及颜色'], ['display-username-realname', '姓名（用户名）'], ['display-username-realname-color', '姓名（用户名）及颜色']];
  let userMemo, userMemoSignature, userMemoRaw, userLoadError = '';
  const userNameNodes = new Map();
  function localUid(value) { const uid = Number(value); if (!Number.isSafeInteger(uid) || uid <= 0) throw workError('用户 ID 必须为正整数'); return uid; }
  function localNumber(value, label, min = 0, max = 1e9) {
    const n = Number(value); if (!Number.isFinite(n) || n < min || n > max) throw workError(`${label} 应在 ${min}–${max} 之间`); return n;
  }
  function localText(value, max = 500) { return typeof value === 'string' ? value.slice(0, max) : ''; }
  function normalizeUserData(value = {}) {
    if (!isObject(value)) throw workError('用户资料必须是对象');
    const result = { oiers: {}, teachers: [], practice: {} };
    if (value.oiers !== undefined && !isObject(value.oiers) && !Array.isArray(value.oiers)) throw workError('oiers 必须为用户 ID 映射');
    for (const [key, item] of Object.entries(value.oiers || {})) {
      if (item === null) continue; const uid = localUid(key);
      if (!isObject(item)) throw workError(`用户 ${uid} 的资料必须是对象`);
      const data = { name: localText(item.name, 120), uname: localText(item.uname, 120), oierId: localNumber(item.oierId || 0, 'OIerDB ID'),
        level: localNumber(item.level || 0, 'CCF 级别', 0, 10), grade: localNumber(item.grade || 0, '高中毕业年份', 0, 3000), records: [] };
      for (const key of ['oierId', 'level', 'grade']) if (!Number.isInteger(data[key])) throw workError(`${key} 必须为整数`);
      for (const key of ['oierRank', 'oierScore']) if (item[key] !== undefined) {
        data[key] = localNumber(item[key], key, key === 'oierRank' ? 1 : 0, 1e12);
        if (key === 'oierRank' && !Number.isInteger(data[key])) throw workError('OIerDb 排名必须为整数');
      }
      if (item.oierSyncedAt !== undefined) data.oierSyncedAt = localNumber(item.oierSyncedAt, 'OIerDb 更新时间', 0, 1e15);
      if (item.oierVersion !== undefined) {
        if (typeof item.oierVersion !== 'string' || !/^[a-f\d]{7}\/[a-f\d]{7}$/.test(item.oierVersion)) throw workError('OIerDb 数据版本格式无效');
        data.oierVersion = item.oierVersion;
      }
      if (item.records !== undefined && !Array.isArray(item.records)) throw workError(`用户 ${uid} 的获奖记录必须是数组`);
      if ((item.records?.length || 0) > 200) throw workError('每人至多 200 条获奖记录');
      data.records = (item.records || []).map(record => {
        if (!isObject(record)) throw workError('获奖记录必须为对象');
        const item = { contest: localText(record.contest, 250), awards: localText(record.awards, 120), score: record.score === '' || record.score === undefined ? '' : localNumber(record.score, '获奖分数', -1e6, 1e9) };
        for (const key of ['fullScore', 'rank', 'participants', 'contestId', 'schoolId']) if (record[key] !== undefined) {
          item[key] = localNumber(record[key], key, ['fullScore', 'contestId', 'schoolId'].includes(key) ? 0 : 1);
          if (key !== 'fullScore' && !Number.isInteger(item[key])) throw workError(`${key} 必须为整数`);
        }
        for (const key of ['province', 'school', 'grade']) if (record[key] !== undefined) item[key] = localText(record[key], 250);
        return item;
      }); result.oiers[uid] = data;
    }
    if (value.teachers !== undefined && !Array.isArray(value.teachers)) throw workError('teachers 必须为用户 ID 数组');
    result.teachers = [...new Set((value.teachers || []).map(localUid))];
    if (value.practice !== undefined && !isObject(value.practice)) throw workError('practice 必须为用户 ID 映射');
    for (const [uid, score] of Object.entries(value.practice || {})) result.practice[localUid(uid)] = localNumber(score, '题目分');
    return result;
  }
  function normalizeUserRatings(value = {}) {
    if (!isObject(value) || value.contests !== undefined && !Array.isArray(value.contests) || value.records !== undefined && !Array.isArray(value.records)) throw workError('Rating 数据应包含 contests 和 records 数组');
    const contests = (value.contests || []).map(row => {
      if (!Array.isArray(row) || row.length < 3 || typeof row[0] !== 'string' || !row[0].trim()) throw workError('比赛信息格式应为 [比赛路径, 标题, 权重]');
      return [row[0].trim().slice(0, 250), localText(row[1], 250), localNumber(row[2], 'Rating 权重', 0, 10)];
    });
    if (new Set(contests.map(row => row[0])).size !== contests.length) throw workError('Rated 比赛路径不能重复');
    const seen = new Set(), records = (value.records || []).map(row => {
      if (!Array.isArray(row) || row.length < 5) throw workError('Rating 记录格式应为 [UID, 比赛下标, 排名, 新 Rating, 表现分]');
      const uid = localUid(row[0]), index = Number(row[1]), rank = Number(row[2]);
      if (!Number.isInteger(index) || index < 0 || index >= contests.length || !Number.isInteger(rank) || rank <= 0) throw workError('Rating 记录的比赛下标或排名无效');
      const key = `${uid}/${index}`; if (seen.has(key)) throw workError('同一比赛中同一用户的 Rating 记录重复'); seen.add(key);
      return [uid, index, rank, localNumber(row[3], 'Rating', -1e6, 1e6), localNumber(row[4], '表现分', -1e6, 1e6)];
    });
    return { contests, records, commands: localText(value.commands, 200000) };
  }
  function userStore() {
    let raw; try { raw = GM_getValue(CACHE_KEY, null); } catch {}
    if (typeof raw === 'string' && raw === userMemoRaw && userMemo) return userMemo;
    userMemoRaw = typeof raw === 'string' ? raw : undefined;
    const cache = cacheObject(), signature = JSON.stringify([cache['exhloj.user'], cache['exhloj.ratedcontests']]);
    if (userMemo && userMemoSignature === signature) return userMemo;
    userMemoSignature = signature; userLoadError = '';
    let users, ratings; const errors = [];
    try { users = normalizeUserData(cache['exhloj.user']); }
    catch (error) { errors.push(`用户资料：${error.message}`); users = normalizeUserData(); }
    try { ratings = normalizeUserRatings(cache['exhloj.ratedcontests']); }
    catch (error) { errors.push(`Rating：${error.message}`); ratings = normalizeUserRatings(); }
    userLoadError = errors.join('；');
    const histories = new Map(), byContest = new Map();
    for (const row of ratings.records) {
      const [uid, index, rank, rating, performance] = row, history = histories.get(uid) || [];
      const record = { uid, index, rank, rating, performance, old: history.at(-1)?.rating ?? USER_INITIAL_RATING };
      history.push(record); histories.set(uid, history); byContest.set(`${index}/${uid}`, record);
    }
    return userMemo = { users, ratings, histories, byContest };
  }
  function writeUserStore(users, ratings, repair = false) {
    const nextUsers = normalizeUserData(users), nextRatings = normalizeUserRatings(ratings), cache = cacheObject();
    if (!repair) {
      try { normalizeUserData(cache['exhloj.user']); normalizeUserRatings(cache['exhloj.ratedcontests']); }
      catch (error) { throw workError(`本地数据格式异常，未保存：${error.message}。请在资料 JSON 工具中明确修复异常部分。`); }
    }
    cache['exhloj.user'] = nextUsers; cache['exhloj.ratedcontests'] = nextRatings; cache['exhloj.userStoreVersion'] = Date.now();
    if (new Blob([JSON.stringify(cache)]).size > LIMIT - 32768) throw workError('本地用户资料过大，请减少获奖记录或比赛数量');
    save(CACHE_KEY, cache); userMemoSignature = userMemoRaw = undefined; refreshUserModule();
  }
  function userRating(uid) { return userStore().histories.get(+uid)?.at(-1)?.rating ?? USER_INITIAL_RATING; }
  function userLevel(rating) { const thresholds = [0, 0, 1200, 1400, 1600, 1900, 2100, 2400, 3000, 4000, 5000]; let level = 1; while (level < 10 && rating >= thresholds[level + 1]) level++; return level; }
  function ratingNode(rating) { return el('span', { class: `exhloj-user-rating exhloj-user-level-${userLevel(rating)}` }, rating); }
  function localUserName(uid) { return userStore().users.oiers[uid]?.uname || current('udict')?.[uid]?.uname || (+current('udoc')?._id === +uid ? current('udoc').uname : '') || `User ${uid}`; }
  function localUserLink(uid) { return el('a', { href: `/user/${uid}`, 'data-exh-user': uid }, localUserName(uid)); }
  function uidFromNode(node) {
    if (node.dataset.exhUser) return +node.dataset.exhUser;
    if (!node.getAttribute('href')) return node.classList.contains('user-profile-name') ? +current('udoc')?._id : 0;
    try { const url = new URL(node.getAttribute('href'), location.origin); return url.origin === location.origin ? +(url.pathname.match(/\/user\/(\d+)\/?$/)?.[1] || 0) : 0; } catch { return 0; }
  }
  function resetUserName(node, state) {
    if (state.applied === node.innerHTML) node.replaceChildren(...state.nodes);
    node.classList.remove('exhloj-user-name', ...Array.from({ length: 10 }, (_, i) => `exhloj-user-level-${i + 1}`), 'exhloj-user-level-teacher');
    node.removeAttribute('data-exh-user-rendered');
  }
  function ccfBadge(level) {
    const badge = el('span', { class: `exhloj-user-ccf exhloj-user-ccf-${level <= 5 ? 'green' : level <= 7 ? 'blue' : 'gold'}`, title: `本地资料：CCF ${level} 级`, 'aria-label': `CCF ${level} 级` });
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 16 16'); svg.setAttribute('width', '16'); svg.setAttribute('height', '16'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M16 8C16 6.84375 15.25 5.84375 14.1875 5.4375C14.6562 4.4375 14.4688 3.1875 13.6562 2.34375C12.8125 1.53125 11.5625 1.34375 10.5625 1.8125C10.1562 0.75 9.15625 0 8 0C6.8125 0 5.8125 0.75 5.40625 1.8125C4.40625 1.34375 3.15625 1.53125 2.34375 2.34375C1.5 3.1875 1.3125 4.4375 1.78125 5.4375C0.71875 5.84375 0 6.84375 0 8C0 9.1875 0.71875 10.1875 1.78125 10.5938C1.3125 11.5938 1.5 12.8438 2.34375 13.6562C3.15625 14.5 4.40625 14.6875 5.40625 14.2188C5.8125 15.2812 6.8125 16 8 16C9.15625 16 10.1562 15.2812 10.5625 14.2188C11.5938 14.6875 12.8125 14.5 13.6562 13.6562C14.4688 12.8438 14.6562 11.5938 14.1875 10.5938C15.25 10.1875 16 9.1875 16 8ZM11.4688 6.625L7.375 10.6875C7.21875 10.8438 7 10.8125 6.875 10.6875L4.5 8.3125C4.375 8.1875 4.375 7.96875 4.5 7.8125L5.3125 7C5.46875 6.875 5.6875 6.875 5.8125 7.03125L7.125 8.34375L10.1562 5.34375C10.3125 5.1875 10.5312 5.1875 10.6562 5.34375L11.4688 6.15625C11.5938 6.28125 11.5938 6.5 11.4688 6.625Z');
    svg.append(path); badge.append(svg); return badge;
  }
  function refreshUserNames() {
    const store = userStore();
    for (const [node, state] of userNameNodes) if (!node.isConnected) userNameNodes.delete(node);
    if (!settings.userModule) { for (const [node, state] of userNameNodes) resetUserName(node, state); userNameNodes.clear(); return; }
    const candidates = $$('.user-profile-name, .col--submit-by>a, .col--user a[href], a.username[href], a[data-exh-user]')
      .filter(node => !node.closest('#exhloj-local-dialog, #exhloj-local-user-card, .user-profile-badge') && !$('.user-profile-name', node)
        && (node.matches('.user-profile-name, a.username, a[data-exh-user]') || node.textContent.trim()));
    const active = new Set(candidates);
    for (const [node, state] of userNameNodes) if (!active.has(node)) { resetUserName(node, state); userNameNodes.delete(node); }
    for (const node of candidates) {
      const uid = uidFromNode(node); if (!(uid > 0)) continue;
      let state = userNameNodes.get(node);
      if (!state || node.innerHTML !== state.applied) {
        for (const badge of $$(':scope > .exhloj-user-ccf', node)) badge.remove();
        if (state) { node.classList.remove('exhloj-user-name', ...Array.from({ length: 10 }, (_, i) => `exhloj-user-level-${i + 1}`), 'exhloj-user-level-teacher'); }
        const text = node.textContent.trim(), known = current('udict')?.[uid]?.uname || (+current('udoc')?._id === uid ? current('udoc').uname : '');
        state = { nodes: [...node.childNodes], text, uname: known || text.match(/\(([^()]*)\)\s*$/)?.[1] || text, applied: node.innerHTML }; userNameNodes.set(node, state);
      }
      const profile = store.users.oiers[uid], mode = settings.userDisplay, uname = profile?.uname || state.uname || `User ${uid}`, name = profile?.name || uname;
      const text = mode === 'no-change' ? state.text : mode.includes('username-realname') ? (profile?.name ? `${name} (${uname})` : uname) : mode.includes('realname') ? name : uname;
      const level = store.users.teachers.includes(uid) ? 'teacher' : userLevel(userRating(uid));
      const signature = JSON.stringify([uid, text, mode, settings.userCCF && profile?.level, level]);
      if (node.dataset.exhUserRendered === signature && node.innerHTML === state.applied) continue;
      if (mode === 'no-change') node.replaceChildren(...state.nodes); else node.textContent = text;
      node.classList.remove('exhloj-user-name', ...Array.from({ length: 10 }, (_, i) => `exhloj-user-level-${i + 1}`), 'exhloj-user-level-teacher');
      if (mode.endsWith('-color')) node.classList.add('exhloj-user-name', `exhloj-user-level-${level}`);
      if (settings.userCCF && profile?.level >= 3) node.append(ccfBadge(profile.level));
      node.dataset.exhUserRendered = signature; state.applied = node.innerHTML;
    }
  }
  function userProfileId() { return +(location.pathname.match(/\/user\/(\d+)/)?.[1] || 0) || +current('udoc')?._id; }
  function profileGrade(grade) {
    if (!grade) return '未填写'; const date = new Date(), year = date.getFullYear(), offset = grade - year + (date.getMonth() < 8 ? 1 : 0);
    return ({ 1: '高三', 2: '高二', 3: '高一', 4: '初三', 5: '初二', 6: '初一', 7: '六年级', 8: '五年级', 9: '四年级', 10: '三年级' })[offset] || (offset <= 0 ? `高中毕业 ${1 - offset} 年` : '未到对应年级');
  }
  function refreshUserProfile() {
    const trigger = $('#exhloj-profile-entry'), view = $('#exhloj-profile-view');
    const uid = pageName() === 'user_detail' && userProfileId();
    const target = uid > 0 && settings.options.profileInfoEntry && (settings.userModule || enabled('permissions')) && profileEntryTarget();
    if (!target) { trigger?.remove(); view?.closest('dialog[open]')?.close(); return; }
    const entry = trigger || button('用户信息', 'profile-info', { id: 'exhloj-profile-entry', 'aria-haspopup': 'dialog' });
    if (entry.dataset.uid !== String(uid)) entry.dataset.uid = uid;
    if (entry.parentElement !== target) {
      if (target.closest('.profile-header')) target.append(entry); else target.prepend(entry);
    }
    if (view?.closest('dialog[open]')) {
      if (+view.dataset.uid !== uid) view.closest('dialog').close();
      else renderProfileInfo(view, uid);
    }
  }
  function openProfileInfo(control) {
    syncPageContext();
    const uid = userProfileId();
    if (!settings.options.profileInfoEntry || pageName() !== 'user_detail' || !(uid > 0) || +control.dataset.uid !== uid ||
        (!settings.userModule && !enabled('permissions'))) { refreshUserProfile(); return; }
    const body = modal('用户信息', 'user'), dialog = body.closest('dialog');
    const view = el('div', { id: 'exhloj-profile-view', 'data-uid': uid });
    body.append(view); renderProfileInfo(view, uid);
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
  }
  function renderProfileInfo(view, uid) {
    const data = current('udoc'), doc = +data?._id === uid ? data : null;
    const store = settings.userModule ? userStore() : null, profile = store?.users.oiers[uid], rating = store ? userRating(uid) : null;
    const permEnabled = enabled('permissions'), bits = permEnabled ? permissionValue(doc) : null;
    const title = doc?.uname || profile?.uname || '';
    const signature = JSON.stringify([uid, title, domainId(), doc?.role, permEnabled, bits?.toString(), !!store, profile,
      store?.users.teachers.includes(uid), store?.users.practice[uid], rating]);
    if (view.exhProfileSignature === signature) return;
    const permsOpen = !!$('#exhloj-profile-permissions', view)?.open, awardsOpen = !!$('#exhloj-profile-awards', view)?.open;
    view.exhProfileSignature = signature;
    view.replaceChildren(el('p', { class: 'exhloj-panel-summary' }, (title ? title + ' · ' : '') + 'UID ' + uid + ' · 当前域：' + domainId()));
    if (permEnabled) renderProfilePermissions(view, doc, bits, permsOpen);
    if (store) {
      const body = el('section', { id: 'exhloj-local-user-card' }); body.append(el('h3', {}, '本地资料'));
      view.append(body); renderLocalProfile(body, uid, store, awardsOpen);
    }
  }
  function renderLocalProfile(body, uid, store, awardsOpen) {
    const profile = store.users.oiers[uid], teacher = store.users.teachers.includes(uid);
    const dl = el('dl', { class: 'exhloj-user-data' });
    for (const [title, value] of [['教练标记', teacher ? '是' : '否'], ['姓名', profile?.name || '未填写'], ['CCF 评级', profile?.level ? `${profile.level} 级` : '未填写'], ['就读年级', profileGrade(profile?.grade)], ['题目分', store.users.practice[uid] ?? '未填写']]) dl.append(el('dt', {}, title), el('dd', {}, value));
    const rating = el('dd'); rating.append(ratingNode(userRating(uid))); dl.append(el('dt', {}, 'Rating'), rating);
    if (profile?.oierId) { const dd = el('dd'); dd.append(el('a', { href: `https://oier.baoshuo.dev/oier/${profile.oierId}`, target: '_blank', rel: 'noopener noreferrer' }, `#${profile.oierId}`)); dl.append(el('dt', {}, 'OIerDB'), dd); }
    if (profile?.oierRank) dl.append(el('dt', {}, 'OIerDb 排名'), el('dd', {}, profile.oierRank));
    if (profile?.oierScore !== undefined) dl.append(el('dt', {}, 'OIerDb 积分'), el('dd', {}, profile.oierScore));
    if (profile?.oierSyncedAt) dl.append(el('dt', {}, 'OIerDb 更新'), el('dd', {}, new Date(profile.oierSyncedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })));
    body.append(dl, button('编辑本地资料', 'user-edit', { 'data-uid': uid }), button('Rating 历史', 'user-history', { 'data-uid': uid }), button('Rating 排行榜', 'user-ranking'));
    if (profile?.oierId) body.append(button('刷新 OIerDb 资料', 'user-oier-refresh', { 'data-uid': uid }));
    if (profile?.records.length) {
      const awards = el('details', { id: 'exhloj-profile-awards' }); awards.open = awardsOpen;
      awards.append(el('summary', {}, '获奖信息（' + profile.records.length + '）')); body.append(awards);
      for (const record of profile.records) {
        const p = el('p'), medal = ['一等奖', '金牌'].includes(record.awards) ? '🥇 ' : ['二等奖', '银牌'].includes(record.awards) ? '🥈 ' : ['三等奖', '铜牌'].includes(record.awards) ? '🥉 ' : '';
        p.append(el('strong', {}, record.contest), el('br'), el('span', {}, `${medal}${record.awards}${record.score === '' ? '' : `（${record.score}${record.fullScore === undefined ? '' : ` / ${record.fullScore}`} 分）`}`));
        const details = [record.rank ? `排名 ${record.rank}${record.participants ? ` / ${record.participants}` : ''}` : '', record.province, record.school, record.grade].filter(Boolean);
        if (details.length) p.append(el('br'), el('small', {}, details.join(' · '))); awards.append(p);
      }
    }
  }
  function refreshUserScoreboards() {
    const store = userStore(), context = contestContext(), index = store.ratings.contests.findIndex(row => row[0] === `${context.domain}/${context.id}`);
    for (const table of $$('.section__table-container > .data-table, table[data-exh-scoreboard]')) {
      if (!settings.userModule || pageName() !== 'contest_scoreboard' || index < 0) { for (const cell of $$('[data-exh-user-column]', table)) cell.remove(); delete table.dataset.exhUserRating; continue; }
      const signature = JSON.stringify([index, store.ratings.records]);
      if (table.dataset.exhUserRating !== signature) { for (const cell of $$('[data-exh-user-column]', table)) cell.remove(); table.dataset.exhUserRating = signature; }
      const col = $('col.col--total_score', table); if (col && !col.previousElementSibling?.hasAttribute('data-exh-user-column')) for (const name of ['performance', 'rating']) col.before(el('col', { 'data-exh-user-column': name }));
      for (const row of $$('tr', table)) {
        const total = $(':scope > .col--total_score', row); if (!total) continue;
        const uid = +$('button.star[data-uid]', row)?.dataset.uid || uidFromNode($('.col--user a', row) || el('span')), record = store.byContest.get(`${index}/${uid}`);
        const rowSignature = JSON.stringify([index, uid, total.tagName, record]);
        if (row.dataset.exhUserRatingRow === rowSignature && $$('[data-exh-user-column]', row).length === 2) continue;
        for (const cell of $$('[data-exh-user-column]', row)) cell.remove(); row.dataset.exhUserRatingRow = rowSignature;
        if (total.tagName === 'TH') { total.before(el('th', { 'data-exh-user-column': 'performance' }, '表现分'), el('th', { 'data-exh-user-column': 'rating' }, '本地 Rating Δ')); continue; }
        const performance = el('td', { 'data-exh-user-column': 'performance' }, record?.performance ?? ''), rating = el('td', { 'data-exh-user-column': 'rating' });
        if (record) { const diff = record.rating - record.old; rating.append(ratingNode(record.old), el('span', { class: diff > 0 ? 'exhloj-user-gain' : diff < 0 ? 'exhloj-user-loss' : '' }, ` ${diff >= 0 ? '+' : '−'}${Math.abs(diff)} = `), ratingNode(record.rating)); }
        total.before(performance, rating);
      }
    }
  }
  function refreshUserModule() {
    if (!settings.userModule) { workJobs.get('user')?.controller.abort(); workJobs.get('oier')?.controller.abort(); }
    try { if (page.UiContext?.exhloj) { if (settings.userModule) page.UiContext.exhloj.user = localUserAPI; else delete page.UiContext.exhloj.user; } } catch {}
    refreshUserProfile(); refreshUserScoreboards(); refreshUserNames();
  }
  function userToolBody(title) { if (!settings.userModule) throw workError('请先启用用户资料与 Rating'); return modal(title, 'user'); }
  function openUserTools() {
    const body = userToolBody('用户工具 · 本地'), store = userStore();
    body.append(el('p', {}, '资料、教练标记和 Rating 只在本机生效。所有用户均可编辑，没有特定 UID 的管理员限制。'));
    if (userLoadError) body.append(el('p', { class: 'exhloj-work-errors' }, `本地数据格式异常：${userLoadError}；请用 JSON 工具修正或重新导入。`));
    const form = el('form', { id: 'exhloj-user-options' }), label = el('label', {}, '名字显示 '), display = el('select', { name: 'display' });
    for (const [value, title] of USER_DISPLAY_MODES) display.append(el('option', { value }, title)); display.value = settings.userDisplay; label.append(display); form.append(label);
    const ccf = el('input', { name: 'ccf', type: 'checkbox' }); ccf.checked = settings.userCCF; const ccfLabel = el('label'); ccfLabel.append(ccf, '显示本地 CCF 评级标记'); form.append(ccfLabel, button('保存显示设置', 'user-options-save')); body.append(form);
    body.append(el('p', {}, `${Object.keys(store.users.oiers).length} 份资料，${store.ratings.contests.length} 场比赛，${store.ratings.records.length} 条 Rating 记录。`));
    const uidLabel = el('label', {}, '编辑用户 ID '); uidLabel.append(el('input', { type: 'number', min: 1, step: 1, id: 'exhloj-user-id', value: userProfileId() || +user()._id || 1 })); body.append(uidLabel, button('编辑资料', 'user-edit'), button('查看 Rating 历史', 'user-history'));
    body.append(button('Rating 排行榜', 'user-ranking'), button('Rated 比赛与结算', 'user-rated'), button('时间轴结算', 'user-timeline'), button('资料 JSON 导入 / 编辑', 'user-json'), button('导出用户数据', 'user-export'), button('从卷王统计更新题目分', 'user-practice'));
    const bindings = el('details', { open: '' }); bindings.append(el('summary', {}, '已绑定的 OIerDb 资料'), el('div', { id: 'exhloj-user-oier-bindings', class: 'exhloj-work-results' }), button('刷新全部 OIerDb 资料', 'user-oier-refresh-all'));
    body.append(button('OIerDb 快捷导入', 'user-oier-quick-open'), bindings); workProgress(body, 'oier'); renderOIerBindings();
  }
  const OIER_API = 'https://oier.api.baoshuo.dev';
  const OIER_AWARDS = ['金牌', '银牌', '铜牌', '一等奖', '二等奖', '三等奖', '国际金牌', '国际银牌', '国际铜牌', '前5%', '前15%', '前25%'];
  const OIER_PROVINCES = ['安徽', '北京', '福建', '甘肃', '广东', '广西', '贵州', '海南', '河北', '河南', '黑龙江', '湖北', '湖南', '吉林', '江苏', '江西', '辽宁', '内蒙古', '山东', '山西', '陕西', '上海', '四川', '天津', '新疆', '浙江', '重庆', '宁夏', '云南', '澳门', '香港', '青海', '西藏', '台湾'];
  let oierDatabaseCache;
  function oierIdFromURL(value) {
    try {
      const url = new URL(String(value).trim()), match = url.pathname.match(/^\/oier\/([1-9]\d*)\/?$/);
      if (url.protocol === 'https:' && url.hostname === 'oier.baoshuo.dev' && !url.port && !url.username && !url.password && match) {
        const id = Number(match[1]); if (Number.isSafeInteger(id) && id <= 1e9) return id;
      }
    } catch {}
    throw workError('请粘贴完整的 OIerDb 选手链接：https://oier.baoshuo.dev/oier/数字ID；不支持排名页、网页文字或 Markdown');
  }
  function oierRequest(job, path, limit) {
    return workRequest(job, `OIerDb：${path.includes('.info.') ? '检查数据库版本' : path.startsWith('static.') ? '下载基础资料' : '下载获奖记录'}`, signal => new Promise((resolve, reject) => {
      let settled = false, request;
      const finish = (fn, value) => { if (settled) return; settled = true; clearTimeout(timer); signal.removeEventListener('abort', abort); fn(value); };
      const abort = () => { finish(reject, workError('任务已取消')); request?.abort?.(); };
      const timer = setTimeout(() => { finish(reject, workError('OIerDb 读取超时，请重试')); request?.abort?.(); }, 75000);
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) return abort();
      try {
        request = GM_xmlhttpRequest({ method: 'GET', url: OIER_API + '/' + path, anonymous: true, timeout: 70000,
          headers: { Accept: 'application/json,text/plain', 'Cache-Control': 'no-cache' },
          onprogress(event) {
            if (settled) return;
            if (event.loaded > limit) { finish(reject, workError('OIerDb 数据超过大小限制')); request?.abort?.(); return; }
            workStates.oier.message = `正在下载 OIerDb · ${(event.loaded / 1048576).toFixed(1)} MiB`; updateWorkProgress('oier');
          },
          onload(response) {
            if (settled) return;
            try {
              if (response.finalUrl && new URL(response.finalUrl).origin !== OIER_API) throw workError('OIerDb 数据跳转到了其他站点');
              if (response.status < 200 || response.status >= 300) throw workError(`OIerDb 返回 HTTP ${response.status}`);
              const text = response.responseText ?? response.response;
              if (typeof text !== 'string' || new Blob([text]).size > limit) throw workError('OIerDb 返回的数据过大或无效');
              finish(resolve, text);
            } catch (error) { finish(reject, error); }
          },
          onerror: () => finish(reject, workError('无法连接 OIerDb；请检查网络，并在油猴提示中允许访问 oier.api.baoshuo.dev')),
          ontimeout: () => finish(reject, workError('OIerDb 读取超时，请重试')),
          onabort: () => finish(reject, workError('OIerDb 请求已取消')) });
      } catch (error) { finish(reject, error); }
    }));
  }
  async function loadOIerDatabase(job) {
    const info = (text, limit) => {
      const value = JSON.parse(text);
      if (!isObject(value) || !/^[a-f\d]{128}$/.test(value.sha512) || !Number.isSafeInteger(value.size) || value.size <= 0 || value.size > limit) throw workError('OIerDb 数据版本信息无效');
      return value;
    };
    const nonce = Date.now(), staticText = await oierRequest(job, `static.info.json?_=${nonce}`, 65536), resultText = await oierRequest(job, `result.info.json?_=${nonce}`, 65536);
    const staticInfo = info(staticText, 8 * 1048576), resultInfo = info(resultText, 64 * 1048576), version = staticInfo.sha512 + '/' + resultInfo.sha512;
    checkJob(job);
    if (oierDatabaseCache?.version === version) return oierDatabaseCache;
    const read = async (kind, meta) => {
      const text = await oierRequest(job, `${kind}.${meta.sha512.slice(0, 7)}.${kind === 'static' ? 'json' : 'txt'}`, meta.size);
      const bytes = new TextEncoder().encode(text);
      if (bytes.length !== meta.size) throw workError('OIerDb 下载不完整，请重试');
      if (globalThis.crypto?.subtle) {
        const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-512', bytes))].map(x => x.toString(16).padStart(2, '0')).join('');
        if (digest !== meta.sha512) throw workError('OIerDb 数据校验失败，请重试');
      }
      checkJob(job); return text;
    };
    const staticsText = await read('static', staticInfo), results = await read('result', resultInfo), statics = JSON.parse(staticsText);
    if (!isObject(statics) || !Array.isArray(statics.contests) || !statics.contests.length || !Array.isArray(statics.schools)) throw workError('无法识别 OIerDb 数据格式');
    checkJob(job); oierDatabaseCache = { version, shortVersion: staticInfo.sha512.slice(0, 7) + '/' + resultInfo.sha512.slice(0, 7), statics, results };
    return oierDatabaseCache;
  }
  function oierRecordGrade(relative) {
    return relative >= 6 ? `高中毕业 ${relative - 5} 年` : ['一年级', '二年级', '三年级', '四年级', '五年级', '六年级', '初一', '初二', '初三', '高一', '高二', '高三'][relative + 6] || '未知';
  }
  async function readOIerProfiles(database, ids, job) {
    const wanted = new Set(ids), selected = new Map(), counts = new Map(), { contests, schools } = database.statics;
    let position = 0, lastScore, lastRank = 0, offset = 0;
    while (offset < database.results.length) {
      const end = database.results.indexOf('\n', offset), line = database.results.slice(offset, end < 0 ? undefined : end).replace(/\r$/, '');
      offset = end < 0 ? database.results.length : end + 1;
      if (!line) continue;
      const fields = line.split(','), id = Number(fields[0]), score = Number(fields[5]);
      if (fields.length !== 9 || !Number.isSafeInteger(id) || id <= 0 || !fields[2] || !Number.isFinite(score)) throw workError('无法识别 OIerDb 选手数据格式');
      const rank = score === lastScore ? lastRank : position + 1; lastScore = score; lastRank = rank; position++;
      const records = fields[8] ? fields[8].split('/') : [];
      for (const record of records) {
        const contestId = Number(record.split(':', 1)[0]);
        if (!Number.isInteger(contestId) || !contests[contestId]) throw workError('OIerDb 比赛索引无效');
        counts.set(contestId, (counts.get(contestId) || 0) + 1);
      }
      if (wanted.has(id)) {
        if (selected.has(id)) throw workError('OIerDb 选手 ID 重复，未更新资料');
        selected.set(id, { fields, records, rank });
      }
      if (position % 2000 === 0) {
        checkJob(job); workStates.oier.message = `正在读取 OIerDb 资料 · ${Math.floor(offset / database.results.length * 100)}%`; updateWorkProgress('oier');
        await pauseWork(0, job.controller.signal);
      }
    }
    checkJob(job);
    const result = new Map(), syncedAt = Date.now();
    for (const [id, row] of selected) {
      const middle = Number(row.fields[4]), level = Number(row.fields[7]);
      if (!Number.isInteger(middle) || middle < 0 || middle > 2994 || !Number.isInteger(level) || level < 0 || level > 10) throw workError('OIerDb 年级或 CCF 等级无效');
      const records = row.records.map(raw => {
        const fields = raw.split(/[:;]/), [contestId, schoolId, score, rank, province, award, enrollment] = fields;
        const contest = contests[+contestId], school = schools[+schoolId];
        if (![6, 7].includes(fields.length) || !contest || !Array.isArray(school) || !school[0] || OIER_AWARDS[+award] === undefined || OIER_PROVINCES[+province] === undefined) throw workError('OIerDb 获奖记录格式无效');
        const year = Number(contest.year) - (contest.fall_semester ? 0 : 1), recordMiddle = raw.includes(';') && enrollment !== undefined ? Number(enrollment) : middle;
        return { contest: contest.name, awards: OIER_AWARDS[+award], score: score === '' ? '' : Number(score), fullScore: Number(contest.full_score), rank: Number(rank),
          participants: Number(contest.capacity) || counts.get(+contestId), province: OIER_PROVINCES[+province], school: school[0], grade: oierRecordGrade(year - recordMiddle), contestId: +contestId, schoolId: +schoolId };
      }).reverse();
      const profile = { name: row.fields[2], oierId: id, level, grade: middle ? middle + 6 : 0, oierRank: row.rank, oierScore: Number(row.fields[5]), records,
        oierSyncedAt: syncedAt, oierVersion: database.shortVersion };
      normalizeUserData({ oiers: { 1: profile } }); result.set(id, profile);
    }
    return result;
  }
  // 快捷导入：只对已同意关联的成员使用；识别与候选队列只在当前页面内存中保留。
  let oierQuickQueue;
  function normalizeOIerLetters(text) {
    return text.normalize('NFKC').replace(/[üǖǘǚǜ]/gi, 'v').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  }
  function oierNamePinyins(name, readings) {
    const chars = [...name.replace(/·/g, '')];
    if (chars.length < 2 || chars.length > 12 || chars.some(char => !/^\p{Script=Han}$/u.test(char))) return [];
    let variants = [''];
    for (const char of chars) {
      if (!readings.has(char)) {
        const choices = ExhlojPinyin.polyphonic(char, { type: 'array', toneType: 'none', v: true })[0] || [];
        readings.set(char, [...new Set(choices.map(normalizeOIerLetters).filter(value => /^[a-z]+$/.test(value)))]);
      }
      const choices = readings.get(char);
      if (!choices.length || variants.length * choices.length > 256) return [];
      variants = [...new Set(variants.flatMap(prefix => choices.map(value => prefix + value)))];
    }
    return variants;
  }
  async function indexOIerSearch(database, job) {
    if (database.searchIndex) return database.searchIndex;
    const names = new Map(), initials = new Map(), fullPinyin = new Map(), lengths = new Set(); let offset = 0, count = 0;
    const add = (map, key, ids) => { const values = map.get(key) || []; values.push(...ids); map.set(key, values); };
    const seen = new Set();
    while (offset < database.results.length) {
      const end = database.results.indexOf('\n', offset), line = database.results.slice(offset, end < 0 ? undefined : end).replace(/\r$/, '');
      offset = end < 0 ? database.results.length : end + 1; if (!line) continue;
      const fields = line.split(','), id = +fields[0];
      if (fields.length !== 9 || !Number.isSafeInteger(id) || id <= 0 || !fields[2] || seen.has(id)) throw workError('OIerDb 搜索索引无效或选手 ID 重复');
      seen.add(id); add(names, fields[2].normalize('NFKC').toLowerCase(), [id]);
      const key = fields[1].toLowerCase(); if (/^[a-z]{2,8}$/.test(key)) add(initials, key, [id]);
      if (++count % 2000 === 0) {
        checkJob(job); workStates.oier.message = `建立本地搜索索引 · ${count} 人`; updateWorkProgress('oier'); await pauseWork(0, job.controller.signal);
      }
    }
    const readings = new Map(); let indexed = 0;
    for (const [name, ids] of names) {
      for (const key of oierNamePinyins(name, readings)) { add(fullPinyin, key, ids); lengths.add(key.length); }
      if (++indexed % 1000 === 0) {
        checkJob(job); workStates.oier.message = `建立本地全拼索引 · ${indexed}/${names.size} 个姓名`; updateWorkProgress('oier'); await pauseWork(0, job.controller.signal);
      }
    }
    checkJob(job); return database.searchIndex = { names, initials, fullPinyin, lengths: [...lengths].sort((a, b) => b - a), count };
  }
  function matchOIerUser(uname, index) {
    const han = [...uname.normalize('NFKC').matchAll(/\p{Script=Han}/gu)].map(match => match[0]).join('');
    if (han && index.names.has(han)) return { ids: new Set(index.names.get(han)), evidence: [`汉字：${han}`] };
    const text = normalizeOIerLetters(uname.normalize('NFKC').replace(/([a-z])([A-Z])/g, '$1_$2'));
    const full = [], initials = [];
    for (const group of text.matchAll(/[a-z]+(?:[\s_.'’-]+[a-z]+)*/g)) {
      const compact = group[0].replace(/[^a-z]/g, ''), groupId = group.index;
      let partOffset = 0;
      for (const part of group[0].matchAll(/[a-z]+/g)) {
        const key = part[0], ids = index.initials.get(key);
        if (ids) initials.push({ groupId, start: partOffset, end: partOffset + key.length, ids, evidence: `首字母：${key}` });
        partOffset += key.length;
      }
      // 数字分隔两侧分别识别；字母前后缀内也可命中完整姓名全拼，不把数字两侧拼成一个姓名。
      for (let start = 0; start < compact.length; start++) for (const length of index.lengths) {
        if (start + length > compact.length) continue;
        const key = compact.slice(start, start + length), ids = index.fullPinyin.get(key);
        if (ids) full.push({ groupId, start, end: start + length, ids, evidence: `全拼：${key}（完整姓名读音）` });
      }
    }
    // 优先完整姓名全拼；同一片段里的短姓名不会覆盖较长姓名，等长/分离片段的多候选交给用户选择。
    const signals = full.length ? full : initials;
    const maximal = signals.filter(a => !signals.some(b => a.groupId === b.groupId && b.start <= a.start && b.end >= a.end && b.end - b.start > a.end - a.start));
    return { ids: new Set(maximal.flatMap(signal => signal.ids)), evidence: [...new Set(maximal.map(signal => signal.evidence))] };
  }
  function quickOIerContext(queue = oierQuickQueue) {
    if (!queue || queue.owner !== +user()._id || queue.epoch !== routeEpoch || queue.routeDomain !== domainId()) throw workError('账号或页面已变化，请重新扫描排名页');
    return queue;
  }
  function openQuickOIerImport() {
    const body = userToolBody('OIerDb 快捷导入'), form = el('form', { id: 'exhloj-oier-quick-form' }), label = el('label', {}, '排名页所在域 ID ');
    label.append(el('input', { name: 'domain', type: 'text', value: domainId(), maxlength: 80 })); form.append(label);
    form.append(el('p', {}, '用于已同意关联的成员。扫描排名页可见用户，汉字按完整姓名搜索；全拼/字母子串核对完整姓名读音，支持数字前后缀。命中 1–3 人进入折叠候选组，选择并确认后才保存。已绑定用户自动跳过。'),
      button('扫描排名页并识别', 'user-oier-quick-scan'));
    body.append(form); workProgress(body, 'oier'); body.append(el('div', { id: 'exhloj-oier-quick-results', class: 'exhloj-work-results' }));
    renderQuickOIerImport(); showWorkErrors(workStates.oier);
  }
  function renderQuickOIerImport() {
    const box = $('#exhloj-oier-quick-results'); if (!box) return; box.replaceChildren();
    const scan = $('[data-exh-action="user-oier-quick-scan"]'); if (scan) scan.disabled = !!workStates.oier.running;
    if (!oierQuickQueue) { box.append(el('p', {}, '尚无候选。OIerDb 基础资料与获奖记录在整轮识别中各下载一次；同版本在当前页面继续复用。')); return; }
    let queue; try { queue = quickOIerContext(); } catch (error) { box.append(el('p', {}, error.message)); return; }
    const pending = queue.rows.filter(row => !row.done), size = 30, pages = Math.max(1, Math.ceil(pending.length / size)); queue.page = Math.min(queue.page, pages - 1);
    box.append(el('p', { id: 'exhloj-oier-quick-summary' }, `域 ${queue.domain} · 排名页 ${queue.scanned} 人 · 待确认 ${pending.length} 人 · 已绑定跳过 ${queue.bound} 人 · 未入队 ${queue.unmatched.length} 人 · 数据版本 ${queue.version}`));
    if (queue.message) box.append(el('p', { role: 'status' }, queue.message));
    if (pending.length) {
      box.append(button('选中本页', 'user-oier-quick-select', { 'data-selected': 'yes' }), button('取消本页选择', 'user-oier-quick-select', { 'data-selected': 'no' }),
        button('确认导入选中项', 'user-oier-quick-apply'), button('移除选中项', 'user-oier-quick-remove'));
      const table = el('table'), head = el('tr'); for (const title of ['选择', 'OJ 用户', '匹配依据', 'OIerDb 候选资料', '操作']) head.append(el('th', {}, title)); table.append(head);
      for (const row of pending.slice(queue.page * size, (queue.page + 1) * size)) {
        const tr = el('tr', { 'data-oier-candidate': row.uid }), choice = el('input', { type: 'checkbox', 'data-oier-choice': row.uid, 'aria-label': `选择 ${row.uname}` }); choice.checked = !!row.selected;
        choice.addEventListener('change', () => { row.selected = choice.checked; });
        const select = el('td'); select.append(choice);
        const oj = el('td'); oj.append(el('a', { href: `/d/${seg(queue.domain)}/user/${row.uid}`, target: '_blank', rel: 'noopener noreferrer' }, `${row.uname} · #${row.uid}`));
        const candidate = el('td'), details = el('details', { 'data-oier-options': row.uid }), summary = el('summary'); details.open = !!row.expanded;
        const updateSummary = () => { const chosen = row.options.find(profile => profile.oierId === row.chosenId); summary.textContent = `${row.options.length} 位候选 · ${chosen ? '当前选择：' + chosen.name + ' #' + chosen.oierId : '展开选择一人'}`; };
        updateSummary(); details.append(summary); details.addEventListener('toggle', () => { row.expanded = details.open; });
        const confirm = button('确认此人', 'user-oier-quick-apply', { 'data-uid': row.uid }); confirm.disabled = !row.chosenId;
        for (const profile of row.options) {
          const card = el('div', { class: 'exhloj-oier-option', 'data-oier-profile': profile.oierId }), label = el('label'), radio = el('input', { type: 'radio', name: `oier-choice-${row.uid}`, value: profile.oierId, 'aria-label': `选择 ${profile.name} #${profile.oierId}` });
          radio.checked = row.chosenId === profile.oierId; label.append(radio, `${profile.name} · #${profile.oierId}`); card.append(label);
          radio.addEventListener('change', () => {
            if (!radio.checked) return; row.chosenId = profile.oierId; row.selected = true; choice.checked = true; confirm.disabled = false; updateSummary();
          });
          const latest = profile.records.at(0);
          card.append(el('a', { href: `https://oier.baoshuo.dev/oier/${profile.oierId}`, target: '_blank', rel: 'noopener noreferrer' }, '查看 OIerDb 选手页'),
            el('p', {}, `CCF ${profile.level} 级 · ${profile.grade ? profile.grade + ' 年高中毕业' : '年级未知'} · ${profile.records.length} 条获奖记录`),
            el('p', {}, latest ? `${latest.school} · ${latest.province} · ${latest.contest} ${latest.awards}` : '无获奖记录'));
          if (queue.rows.some(other => other.uid !== row.uid && other.options.some(option => option.oierId === profile.oierId))) card.append(el('p', {}, '同一 OIerDb ID 也匹配了其他账号，请分别核对。'));
          details.append(card);
        }
        candidate.append(details); const actions = el('td'); actions.append(confirm, button('移除', 'user-oier-quick-remove', { 'data-uid': row.uid }));
        tr.append(select, oj, el('td', {}, row.evidence.join('\n')), candidate, actions); table.append(tr);
      }
      box.append(table, button('上一页', 'user-oier-quick-page', { 'data-step': '-1', ...(queue.page === 0 ? { disabled: '' } : {}) }),
        el('span', {}, ` 第 ${queue.page + 1}/${pages} 页 `), button('下一页', 'user-oier-quick-page', { 'data-step': '1', ...(queue.page + 1 >= pages ? { disabled: '' } : {}) }));
    }
    if (queue.unmatched.length) {
      const details = el('details'); details.append(el('summary', {}, `未入队 ${queue.unmatched.length} 人（超过 3 人或无匹配）`));
      for (const row of queue.unmatched.slice(0, 100)) details.append(el('p', {}, `${row.uname} · #${row.uid}：${row.reason}${row.evidence?.length ? '；' + row.evidence.join('；') : ''}`));
      if (queue.unmatched.length > 100) details.append(el('p', {}, '这里只展示前 100 人。')); box.append(details);
    }
  }
  async function scanQuickOIerImport() {
    const form = $('#exhloj-oier-quick-form'), domains = domainList(form.elements.domain.value); if (domains.length !== 1) throw workError('一次请选择一个排名域');
    if (workJobs.has('oier')) throw workError('OIerDb 已有任务运行，请等待或取消');
    oierQuickQueue = undefined; renderQuickOIerImport();
    await runWork('oier', async (job, state) => {
      const queue = { owner: job.owner, epoch: routeEpoch, routeDomain: domainId(), domain: domains[0], rows: [], unmatched: [], bound: 0, scanned: 0, page: 0 };
      job.quick = true; renderQuickOIerImport();
      const rows = await listPages(job, `/d/${seg(queue.domain)}/ranking`, 'udocs'), members = new Map(), store = userStore();
      quickOIerContext(queue);
      for (const row of rows) {
        const uid = Number(row._id ?? row.uid);
        if (!Number.isSafeInteger(uid) || uid <= 1 || typeof row.uname !== 'string' || !row.uname.trim() || row.uname.length > 120 || row.deleted === true) continue;
        if (members.has(uid) && members.get(uid).uname !== row.uname) throw workError('排名页用户名在扫描中变化，请重新扫描');
        members.set(uid, { uid, uname: row.uname });
      }
      queue.scanned = members.size;
      const unbound = [];
      for (const row of members.values()) {
        if (store.users.oiers[row.uid]?.oierId) { queue.bound++; continue; }
        unbound.push({ ...row, baseline: JSON.stringify(store.users.oiers[row.uid] ?? null) });
      }
      if (!unbound.length) {
        checkJob(job); quickOIerContext(queue); queue.version = '无需下载'; oierQuickQueue = queue; state.message = `已扫描 ${queue.scanned} 人，没有未绑定成员`; return;
      }
      const database = await loadOIerDatabase(job), index = await indexOIerSearch(database, job), matched = [];
      for (const [number, row] of unbound.entries()) {
        let match; try { match = matchOIerUser(row.uname, index); } catch (error) { queue.unmatched.push({ ...row, reason: error.message }); continue; }
        if (match.ids.size >= 1 && match.ids.size <= 3) matched.push({ ...row, ids: [...match.ids], evidence: match.evidence });
        else queue.unmatched.push({ ...row, evidence: match.evidence, reason: match.ids.size ? `搜索命中 ${match.ids.size} 人，超过 3 人，未入队` : '未找到完整姓名、首字母或可匹配的全拼片段' });
        if (number % 25 === 0) {
          checkJob(job); quickOIerContext(queue); state.message = `本地识别 ${number + 1}/${unbound.length} 人`; updateWorkProgress('oier'); await pauseWork(0, job.controller.signal);
        }
      }
      const profiles = matched.length ? await readOIerProfiles(database, matched.flatMap(row => row.ids), job) : new Map();
      for (const row of matched) {
        const options = row.ids.map(id => profiles.get(id)); if (options.some(profile => !profile)) throw workError('候选资料不完整，请重试');
        queue.rows.push({ ...row, options, chosenId: options.length === 1 ? options[0].oierId : 0 });
      }
      checkJob(job); quickOIerContext(queue); queue.version = database.shortVersion; oierQuickQueue = queue;
      state.message = `识别完成，${queue.rows.length} 人进入待确认队列；尚未保存任何资料`;
    });
    renderQuickOIerImport();
  }
  function applyQuickOIerImport(uid) {
    if (workJobs.has('oier')) throw workError('请等待当前 OIerDb 任务结束');
    const queue = quickOIerContext(), selected = queue.rows.filter(row => !row.done && (uid === undefined ? row.selected : row.uid === uid));
    if (!selected.length) throw workError('请先勾选候选，或点击对应的“确认此人”');
    const store = userStore(), next = clone(store.users), errors = []; let saved = 0; const accepted = [];
    for (const row of selected) {
      const profile = row.options.find(option => option.oierId === row.chosenId);
      if (!profile) { errors.push(`#${row.uid} 有多个候选，请先展开并选择一人`); continue; }
      if (JSON.stringify(next.oiers[row.uid] ?? null) !== row.baseline) { errors.push(`#${row.uid} 的本地资料已变化，请重新扫描`); continue; }
      next.oiers[row.uid] = { ...next.oiers[row.uid], ...profile, uname: row.uname }; saved++; accepted.push(row);
    }
    if (saved) { writeUserStore(next, store.ratings); for (const row of accepted) row.done = true; }
    queue.message = `已确认保存 ${saved} 人${errors.length ? '；' + errors.join('；') : ''}`; renderQuickOIerImport(); notify(queue.message, !saved);
  }
  function changeQuickOIerQueue(action, control) {
    const queue = quickOIerContext();
    if (action === 'user-oier-quick-page') queue.page = Math.max(0, queue.page + Number(control.dataset.step));
    else {
      const displayed = new Set($$('[data-oier-choice]').map(input => +input.dataset.oierChoice));
      for (const row of queue.rows) {
        if (row.done) continue;
        if (action === 'user-oier-quick-select' && displayed.has(row.uid)) row.selected = control.dataset.selected === 'yes';
        if (action === 'user-oier-quick-remove' && (control.dataset.uid ? row.uid === +control.dataset.uid : row.selected)) row.done = true;
      }
    }
    renderQuickOIerImport();
  }
  function renderOIerBindings() {
    const box = $('#exhloj-user-oier-bindings'); if (!box) return;
    const rows = Object.entries(userStore().users.oiers).filter(([, profile]) => profile.oierId);
    box.replaceChildren(el('p', {}, `${rows.length} 人已绑定 OIerDb ID。刷新只更新姓名、CCF 评级、年级、排名和获奖记录；OJ 用户名、教练标记、题目分及 Rating 保留。`));
    if (!rows.length) return;
    const table = el('table'), head = el('tr'); for (const title of ['OJ 用户', 'OIerDb ID', '最后更新', '操作']) head.append(el('th', {}, title)); table.append(head);
    for (const [uid, profile] of rows.slice(0, 100)) {
      const tr = el('tr'), idCell = el('td'), actions = el('td');
      idCell.append(el('a', { href: `https://oier.baoshuo.dev/oier/${profile.oierId}`, target: '_blank', rel: 'noopener noreferrer' }, `#${profile.oierId}`));
      actions.append(button('刷新', 'user-oier-refresh', { 'data-uid': uid }), button('编辑', 'user-edit', { 'data-uid': uid }));
      tr.append(el('td', {}, `${profile.name || profile.uname || '用户'} · #${uid}`), idCell, el('td', {}, profile.oierSyncedAt ? new Date(profile.oierSyncedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : '尚未刷新'), actions); table.append(tr);
    }
    box.append(table); if (rows.length > 100) box.append(el('p', {}, '仅展示前 100 人；刷新全部会更新所有已绑定资料。'));
  }
  function oierEditorSnapshot(form) {
    return JSON.stringify(['name', 'level', 'grade', 'oierId', 'awards'].map(name => form.elements[name].value));
  }
  async function fillUserFromOIerLink(form) {
    const address = form.elements.oierURL.value.trim(), status = $('#exhloj-user-oier-status'), baseline = oierEditorSnapshot(form); let id;
    try { id = oierIdFromURL(address); } catch (error) { status.textContent = `读取失败：${error.message}`; throw error; }
    status.textContent = '正在读取 OIerDb…';
    await runWork('oier', async (job, state) => {
      const database = await loadOIerDatabase(job), profiles = await readOIerProfiles(database, [id], job), profile = profiles.get(id);
      checkJob(job);
      if (!form.isConnected || form.elements.oierURL.value.trim() !== address) throw workError('编辑页面或链接已变化，请重新读取');
      if (oierEditorSnapshot(form) !== baseline) throw workError('编辑内容已变化，已保留当前输入；需要导入时请重新读取链接');
      if (!profile) throw workError(`OIerDb 中未找到选手 #${id}；请检查链接，原资料已保留`);
      for (const key of ['name', 'level', 'grade', 'oierId']) form.elements[key].value = profile[key];
      form.elements.awards.value = JSON.stringify(profile.records, null, 2); form.exhlojOIerPreview = profile;
      state.message = `已读取 ${profile.name} · OIerDb #${id} · ${profile.records.length} 条获奖记录。点击“保存本地资料”后生效。`;
      status.textContent = state.message;
    }, true);
    if (workStates.oier.errors.length) status.textContent = `读取失败：${workStates.oier.errors.join('；')}`;
  }
  async function refreshOIerUsers(uid, control) {
    const mappings = Object.entries(userStore().users.oiers).filter(([key, profile]) => profile.oierId && (uid === undefined || +key === +uid)).map(([key, profile]) => [+key, profile.oierId, JSON.stringify(profile)]);
    if (!mappings.length) throw workError('没有已绑定的 OIerDb ID；请先在编辑资料中粘贴选手链接并保存');
    const editor = $('#exhloj-user-editor'), editorBaseline = editor ? oierEditorSnapshot(editor) : undefined;
    const sourceProfile = control.closest('#exhloj-profile-view'), sourceEpoch = routeEpoch;
    if (sourceProfile) {
      const body = sourceProfile.parentElement;
      if (!$('[data-work-progress="oier"]', body)) workProgress(body, 'oier');
    } else if (!control.closest('#exhloj-local-dialog')) { const body = userToolBody('刷新 OIerDb 资料'); workProgress(body, 'oier'); }
    await runWork('oier', async (job, state) => {
      const database = await loadOIerDatabase(job), profiles = await readOIerProfiles(database, mappings.map(([, id]) => id), job);
      checkJob(job);
      if (sourceProfile) syncPageContext();
      if (sourceProfile && (sourceEpoch !== routeEpoch || !sourceProfile.closest('dialog[open]') || userProfileId() !== uid))
        throw workError('已离开此用户资料页，未写入刷新结果');
      const { users, ratings } = userStore(), next = clone(users), updatedKeys = new Set(); let updated = 0;
      for (const [key, id, baseline] of mappings) {
        if (next.oiers[key]?.oierId !== id) { state.errors.push(`OJ #${key} 的绑定已变化，已跳过`); continue; }
        if (JSON.stringify(next.oiers[key]) !== baseline) { state.errors.push(`OJ #${key} 的本地资料已变化，已跳过；重新刷新可更新`); continue; }
        const profile = profiles.get(id);
        if (!profile) { state.errors.push(`OIerDb 未找到 #${id}（OJ #${key}），原资料已保留`); continue; }
        next.oiers[key] = { ...next.oiers[key], ...profile }; updated++; updatedKeys.add(key);
      }
      checkJob(job); if (updated) writeUserStore(next, ratings);
      const form = $('#exhloj-user-editor');
      if (form && form === editor && updatedKeys.has(+form.dataset.uid) && next.oiers[form.dataset.uid]) {
        if (oierEditorSnapshot(form) !== editorBaseline) state.errors.push('编辑内容已变化，已保留编辑框草稿；已保存资料的刷新结果可重新打开查看');
        else {
          const profile = next.oiers[form.dataset.uid]; for (const key of ['name', 'level', 'grade', 'oierId']) form.elements[key].value = profile[key];
          form.elements.awards.value = JSON.stringify(profile.records, null, 2); form.exhlojOIerPreview = profile;
        }
      }
      renderOIerBindings(); state.message = `已刷新并保存 ${updated}/${mappings.length} 份 OIerDb 资料${state.errors.length ? `；${state.errors.length} 项未更新` : ''}`; notify(state.message);
    }, true);
  }
  function userOIerLinkControls(form, profile) {
    const box = el('details', { open: '', class: 'exhloj-oier-import' }); box.append(el('summary', {}, '从 OIerDb 选手链接导入'));
    box.append(el('p', {}, '粘贴选手页面链接后自动读取，也可点击读取按钮。核对后保存；以后可按已记录的 ID 刷新资料。'));
    const label = el('label', {}, 'OIerDb 选手链接 '), input = el('input', { type: 'text', class: 'exhloj-source-input', name: 'oierURL', placeholder: 'https://oier.baoshuo.dev/oier/12345' });
    input.value = profile.oierId ? `https://oier.baoshuo.dev/oier/${profile.oierId}` : ''; label.append(input);
    box.append(label, button('读取链接并填入', 'user-oier-import'));
    if (profile.oierId) box.append(button('刷新已保存资料', 'user-oier-refresh', { 'data-uid': form.dataset.uid }));
    box.append(el('pre', { id: 'exhloj-user-oier-status', role: 'status', 'aria-live': 'polite' })); workProgress(box, 'oier'); form.append(box);
    input.addEventListener('paste', event => { if (!event.clipboardData) return; event.preventDefault(); input.value = event.clipboardData.getData('text/plain').trim(); task(() => fillUserFromOIerLink(form)); });
  }

  function openUserEditor(uid) {
    uid = localUid(uid); const body = userToolBody(`编辑本地用户 #${uid}`), store = userStore(), profile = store.users.oiers[uid] || {}, form = el('form', { id: 'exhloj-user-editor', 'data-uid': uid });
    userOIerLinkControls(form, profile);
    for (const [name, title, type, value] of [['name', '姓名', 'text', profile.name || ''], ['uname', 'OJ 用户名', 'text', profile.uname || localUserName(uid)], ['oierId', 'OIerDb ID（从链接记录）', 'number', profile.oierId || 0], ['level', 'CCF 级别（0–10）', 'number', profile.level || 0], ['grade', '高中毕业年份（0 表示未填写）', 'number', profile.grade || 0], ['practice', '题目分', 'number', store.users.practice[uid] ?? 0]]) {
      const label = el('label', {}, title + ' '); label.append(el('input', { name, type, value, ...(name === 'oierId' ? { readonly: '' } : {}), ...(type === 'number' ? { min: 0, step: 1 } : { maxlength: 120 }) })); form.append(label);
    }
    const teacher = el('input', { type: 'checkbox', name: 'teacher' }); teacher.checked = store.users.teachers.includes(uid); const teacherLabel = el('label'); teacherLabel.append(teacher, '教练标记（本地）'); form.append(teacherLabel);
    const awardsLabel = el('label', {}, '获奖记录 JSON：[{"contest":"NOIP 2026","awards":"一等奖","score":300}]'), awards = el('textarea', { name: 'awards', spellcheck: 'false' }); awards.value = JSON.stringify(profile.records || [], null, 2); awardsLabel.append(awards); form.append(awardsLabel);
    form.append(button('保存本地资料', 'user-save'), button('读取 OJ 用户名', 'user-fetch-name'), button('清除此用户的本地资料', 'user-clear')); body.append(form);
  }
  function saveUserEditor(clear = false) {
    const form = $('#exhloj-user-editor'); if (!form.reportValidity()) return;
    const uid = localUid(form.dataset.uid), { users, ratings } = userStore(), next = clone(users);
    next.teachers = next.teachers.filter(id => id !== uid);
    if (clear) { delete next.oiers[uid]; delete next.practice[uid]; }
    else {
      next.oiers[uid] = { ...next.oiers[uid], ...form.exhlojOIerPreview, name: form.elements.name.value, uname: form.elements.uname.value, oierId: +form.elements.oierId.value, level: +form.elements.level.value, grade: +form.elements.grade.value, records: JSON.parse(form.elements.awards.value) };
      next.practice[uid] = +form.elements.practice.value; if (form.elements.teacher.checked) next.teachers.push(uid);
    }
    writeUserStore(next, ratings); notify(clear ? '本地资料已清除' : '本地资料已保存');
  }
  function userExportData() {
    const { users, ratings } = userStore(), original = userLoadError ? cacheObject() : {};
    return { format: 'exhloj-user', schemaVersion: 1, version: VERSION,
      users: Object.hasOwn(original, 'exhloj.user') ? original['exhloj.user'] : users,
      ratings: Object.hasOwn(original, 'exhloj.ratedcontests') ? original['exhloj.ratedcontests'] : ratings };
  }
  function openUserJSON() {
    const body = userToolBody('用户数据 JSON'), area = el('textarea', { id: 'exhloj-user-json', spellcheck: 'false' }); area.value = JSON.stringify(userExportData(), null, 2);
    body.append(el('p', {}, '保存将替换这里提供的用户资料和 Rating。也可粘贴旧版 exhloj.user / exhloj.ratedcontests 缓存；未提供的部分保留。'), area, button('校验并保存', 'user-json-save'), button('导出用户数据', 'user-export'));
  }
  function importUserJSON(text) {
    if (new Blob([text]).size > LIMIT) throw workError('用户数据超过 2 MiB');
    const data = JSON.parse(text); if (!isObject(data)) throw workError('用户数据必须为对象');
    const cache = cacheObject(); let users = cache['exhloj.user'], ratings = cache['exhloj.ratedcontests'];
    if (data.format === 'exhloj-user') { if (data.schemaVersion !== 1 || !Object.hasOwn(data, 'users') || !Object.hasOwn(data, 'ratings')) throw workError('用户备份格式无效'); users = data.users; ratings = data.ratings; }
    else if (Object.hasOwn(data, 'exhloj.user') || Object.hasOwn(data, 'exhloj.ratedcontests')) { users = data['exhloj.user'] ?? users; ratings = data['exhloj.ratedcontests'] ?? ratings; }
    else if (Object.hasOwn(data, 'oiers') || Object.hasOwn(data, 'teachers') || Object.hasOwn(data, 'practice')) users = data;
    else if (Object.hasOwn(data, 'contests') && Object.hasOwn(data, 'records')) ratings = data;
    else throw workError('没有找到用户资料或 Rating 数据');
    writeUserStore(users, ratings, true); notify('用户数据已保存');
  }
  function openUserHistory(uid) {
    uid = localUid(uid); const body = userToolBody(`Rating 历史 · ${localUserName(uid)} (#${uid})`), store = userStore(), history = store.histories.get(uid) || [];
    const p = el('p'); p.append('本地 Rating：', ratingNode(userRating(uid)), `；最高 ${Math.max(USER_INITIAL_RATING, ...history.map(record => record.rating))}`); body.append(p);
    if (!history.length) body.append(el('p', {}, '暂无结算记录；初始 Rating 为 1800。'));
    const table = el('table'), head = el('tr'); for (const text of ['比赛', '排名', '表现分', 'Rating 变化']) head.append(el('th', {}, text)); table.append(head);
    for (const row of [...history].reverse()) {
      const contest = store.ratings.contests[row.index], tr = el('tr'), title = el('td'), url = ratedContestPath(contest[0], false), diff = row.rating - row.old;
      title.append(url ? el('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, contest[1] || contest[0]) : el('span', {}, contest[1] || contest[0]));
      const rating = el('td'); rating.append(ratingNode(row.old), ` ${diff >= 0 ? '+' : '−'}${Math.abs(diff)} → `, ratingNode(row.rating)); tr.append(title, el('td', {}, row.rank), el('td', {}, row.performance), rating); table.append(tr);
    } body.append(table, button('Rating 排行榜', 'user-ranking'));
  }
  function userRanking(mode = 'current') {
    const store = userStore(), minIndex = store.ratings.contests.length - 20;
    const rows = [...store.histories].map(([uid, history]) => ({ uid, current: history.at(-1).rating, max: Math.max(USER_INITIAL_RATING, ...history.map(row => row.rating)),
      up: history.filter(row => row.index >= minIndex).reduce((sum, row) => sum + Math.max(0, row.rating - row.old), 0),
      down: history.filter(row => row.index >= minIndex).reduce((sum, row) => sum + Math.max(0, row.old - row.rating), 0), eligible: history.some(row => row.index >= minIndex) }))
      .filter(row => !['up', 'down'].includes(mode) || row.eligible).sort((a, b) => b[mode] - a[mode] || a.uid - b.uid);
    rows.forEach((row, i) => { row.rank = i && row[mode] === rows[i - 1][mode] ? rows[i - 1].rank : i + 1; }); return rows;
  }
  function openUserRanking(mode = 'current') {
    if (!['current', 'max', 'up', 'down'].includes(mode)) throw workError('排行榜类型无效');
    const body = userToolBody('本地 Rating 排行榜'); for (const [key, title] of [['current', '当前 Rating'], ['max', '历史最高'], ['up', '近 20 场上分'], ['down', '近 20 场下分']]) body.append(button(title, 'user-ranking', { 'data-mode': key, ...(key === mode ? { disabled: '' } : {}) }));
    body.append(el('p', {}, ['up', 'down'].includes(mode) ? '按比赛列表最后 20 场的变化量累计；只显示参与过这些比赛的用户。' : '仅显示有结算记录的用户，同分并列。'));
    const table = el('table'), head = el('tr'); for (const title of ['排名', '用户', '数值', '历史']) head.append(el('th', {}, title)); table.append(head);
    const rows = userRanking(mode); for (const row of rows) { const tr = el('tr'), who = el('td'), value = el('td'), history = el('td'); who.append(localUserLink(row.uid)); value.append(['current', 'max'].includes(mode) ? ratingNode(row[mode]) : el('span', {}, row[mode])); history.append(button('查看', 'user-history', { 'data-uid': row.uid })); tr.append(el('td', {}, row.rank), who, value, history); table.append(tr); }
    body.append(table, el('p', {}, `${rows.length} 名用户`));
  }
  function ratedContestPath(value, strict = true) {
    const parts = String(value).split('/');
    if (parts.length === 2 && /^[\p{L}\p{N}_-]{1,80}$/u.test(parts[0]) && /^(?:[\da-f]{24}|\d+)$/i.test(parts[1])) return contestURL(parts[0], 'contest', parts[1]);
    if (strict) throw workError('Rated 比赛格式应为 域ID/比赛ID'); return '';
  }
  function openUserRated() {
    const body = userToolBody('Rated 比赛 · 本地结算'), area = el('textarea', { id: 'exhloj-user-commands', spellcheck: 'false' }), { ratings } = userStore(); area.value = ratings.commands;
    body.append(el('p', { id: 'exhloj-rating-summary' }, ratingSummary()),
      el('p', {}, '普通结算沿用已保存的分数和历史，只追加新比赛；已结算的比赛自动跳过。比赛页可直接加入并结算。需要重新开始时，使用时间轴结算。'),
      button('时间轴结算', 'user-timeline'), button('Rating 排行榜', 'user-ranking'),
      el('pre', {}, 'version:2\ncontest:域ID/比赛ID,比赛标题,1\nrating:域ID/比赛ID'),
      el('p', {}, 'version:1 只结算正分选手；version:2 结算所有有提交且有排名的选手。权重范围 0–10。contest 行可在第四项附上 [[UID,排名],...]，使用已有名次时无需读取 OJ。# 开头的行是注释。'), area,
      button('保存命令草稿', 'user-commands-save'), button('结算新增比赛并保存', 'user-calculate'), button('导出用户数据', 'user-export'));
    workProgress(body, 'user'); showWorkErrors(workStates.user);
  }
  function ratingSummary() {
    const { ratings } = userStore(); return `已保存 ${ratings.contests.length} 场比赛、${ratings.records.length} 条 Rating 记录。`;
  }
  function ratedCommandTitle(title) { return String(title || '').replace(/[,\r\n]/g, ' ').slice(0, 250); }
  function ratedCommand(id, title, weight = 1, version = 2) {
    return `version:${version}\ncontest:${id},${ratedCommandTitle(title)},${weight}\nrating:${id}`;
  }
  async function rateCurrentContest() {
    if (!['contest_detail', 'contest_scoreboard'].includes(pageName())) throw workError('请在比赛详情或榜单页操作');
    const context = contestContext(), id = `${context.domain}/${context.id}`; ratedContestPath(id);
    const doc = current('tdoc'), sameDoc = String(doc?.docId || doc?._id || '') === context.id;
    if (sameDoc && new Date(doc.endAt).getTime() > Date.now()) throw workError('比赛尚未结束，请结束后再结算');
    const { ratings } = userStore();
    if (ratings.contests.some(row => row[0] === id)) { openUserRated(); notify('这场比赛已结算，已保留原记录'); return; }
    let text = ratings.commands.trim(), plan = text && !text.split(/\r?\n/).every(line => !line.trim() || line.trim().startsWith('#')) ? parseRatedCommands(text, true) : { contests: [], groups: [] };
    const index = plan.contests.findIndex(row => row.id === id);
    if (index < 0) text += `${text ? '\n' : ''}${ratedCommand(id, sameDoc ? doc.title : context.id)}`;
    else if (!plan.groups.some(group => group.includes(index))) text += `\nrating:${id}`;
    openUserRated(); $('#exhloj-user-commands').value = text;
    await calculateUserRatings(text);
  }
  let ratingTimeline;
  function localDateInput(date) { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; }
  function openRatingTimeline() {
    ratingTimeline = undefined;
    const body = userToolBody('时间轴结算'), form = el('form', { id: 'exhloj-rating-timeline-form' }), today = new Date(), from = new Date(today); from.setDate(from.getDate() - 30);
    body.append(el('p', {}, ratingSummary()), el('p', {}, '按比赛开始日期筛选已结束的比赛，日期包含首尾两天，使用当前浏览器时区。勾选后按开始时间从早到晚结算，每场独立更新一次。'),
      el('p', {}, '从 1800 重新开始；全部成功后，用所选比赛替换当前全部 Rating 历史。未勾选的比赛不保留。失败或取消时保留原数据。'));
    for (const [name, title, type, value] of [['domain', '域 ID', 'text', domainId()], ['from', '开始日期', 'date', localDateInput(from)], ['to', '结束日期', 'date', localDateInput(today)]]) {
      const label = el('label', {}, title + ' '); label.append(el('input', { name, type, value, required: true })); form.append(label);
    }
    const weight = el('label', {}, '比赛权重 '); weight.append(el('input', { type: 'number', name: 'weight', min: 0, max: 10, step: 0.1, value: 1 })); form.append(weight);
    const label = el('label', {}, '参赛选手 '), version = el('select', { name: 'version' }); version.append(el('option', { value: '2' }, '有提交且有名次'), el('option', { value: '1' }, '有正分成绩')); label.append(version); form.append(label);
    body.append(form, button('读取时间范围内的比赛', 'user-timeline-scan'),
      el('div', { id: 'exhloj-rating-timeline-results', class: 'exhloj-work-results' }),
      button('全选', 'user-timeline-select', { 'data-checked': 'true' }), button('全不选', 'user-timeline-select', { 'data-checked': 'false' }),
      button('从 1800 重新结算所选比赛', 'user-timeline-calculate', { disabled: '' }), button('导出当前用户数据', 'user-export'));
    workProgress(body, 'user');
  }
  function ratingTimelineRange() {
    const form = $('#exhloj-rating-timeline-form'); if (!form) throw workError('请重新打开时间轴');
    const domains = domainList(form.elements.domain.value);
    if (domains.length !== 1) throw workError('请填写一个域 ID');
    const from = form.elements.from.value, to = form.elements.to.value;
    const start = new Date(`${from}T00:00:00`), end = new Date(`${to}T00:00:00`); end.setDate(end.getDate() + 1);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || !Number.isFinite(+start) || !Number.isFinite(+end) || +start >= +end) throw workError('请选择有效的起止日期，结束日期不能早于开始日期');
    return { domain: domains[0], from, to, start: +start, end: +end };
  }
  async function scanRatingTimeline() {
    const range = ratingTimelineRange(), form = $('#exhloj-rating-timeline-form'), box = $('#exhloj-rating-timeline-results');
    ratingTimeline = undefined; box.replaceChildren(); $('[data-exh-action="user-timeline-calculate"]').disabled = true;
    await runWork('user', async (job, state) => {
      const docs = await listPages(job, `/d/${seg(range.domain)}/contest`, 'tdocs'), rows = [], seen = new Set();
      for (let doc of docs) {
        const id = `${range.domain}/${doc.docId || doc._id || ''}`; ratedContestPath(id); if (seen.has(id)) continue; seen.add(id);
        let begin = Date.parse(doc.beginAt), end = Date.parse(doc.endAt);
        if (Number.isFinite(begin) && (begin < range.start || begin >= range.end)) continue;
        if (!Number.isFinite(begin) || !Number.isFinite(end)) {
          doc = (await jobJSON(job, ratedContestPath(id))).tdoc;
          begin = Date.parse(doc?.beginAt); end = Date.parse(doc?.endAt);
        }
        if (!Number.isFinite(begin) || !Number.isFinite(end) || end < begin) throw workError(`无法读取 ${id} 的比赛时间，请稍后重试`);
        if (begin < range.start || begin >= range.end || end > Date.now()) continue;
        rows.push({ id, title: localText(doc.title, 250) || id, begin, end });
      }
      checkJob(job);
      if (!form.isConnected || JSON.stringify(ratingTimelineRange()) !== JSON.stringify(range)) throw workError('时间范围已变化，请重新读取');
      rows.sort((a, b) => a.begin - b.begin || a.id.localeCompare(b.id));
      ratingTimeline = { range, rows, owner: job.owner, epoch: job.epoch, address: job.address, pageName: job.pageName, baseline: JSON.stringify(userStore().ratings) };
      const table = el('table'), head = el('tr'); for (const text of ['选择', '开始时间', '比赛', '状态']) head.append(el('th', {}, text)); table.append(head);
      const saved = new Set(userStore().ratings.contests.map(row => row[0]));
      for (const row of rows) {
        const tr = el('tr'), cell = el('td'), input = el('input', { type: 'checkbox', 'data-rating-id': row.id, 'aria-label': row.title }); input.checked = true; cell.append(input);
        const title = el('td'); title.append(el('a', { href: ratedContestPath(row.id), target: '_blank', rel: 'noopener noreferrer' }, row.title));
        tr.append(cell, el('td', {}, new Date(row.begin).toLocaleString()), title, el('td', {}, saved.has(row.id) ? '已结算，将重算' : '未结算')); table.append(tr);
      }
      box.replaceChildren(el('p', {}, `共 ${rows.length} 场已结束比赛；一次最多选择 200 场。`), table);
      $('[data-exh-action="user-timeline-calculate"]').disabled = !rows.length;
      state.message = `已读取 ${rows.length} 场比赛，请勾选后结算`;
    });
  }
  function selectedRatingTimeline() {
    const scan = ratingTimeline;
    if (!scan || scan.owner !== +user()._id || scan.epoch !== routeEpoch || scan.address !== location.href || scan.pageName !== pageName() || JSON.stringify(scan.range) !== JSON.stringify(ratingTimelineRange())) throw workError('比赛列表已过期，请重新读取时间范围');
    if (scan.baseline !== JSON.stringify(userStore().ratings)) throw workError('本地 Rating 数据或命令草稿已变化，请重新读取后核对');
    const selected = new Set($$('[data-rating-id]:checked').map(input => input.dataset.ratingId)), rows = scan.rows.filter(row => selected.has(row.id));
    if (!rows.length || rows.length > 200) throw workError('请选择 1–200 场比赛');
    const form = $('#exhloj-rating-timeline-form'), weight = localNumber(form.elements.weight.value, 'Rating 权重', 0, 10), version = +form.elements.version.value;
    if (![1, 2].includes(version)) throw workError('参赛选手筛选方式无效');
    return rows.map(row => ratedCommand(row.id, row.title, weight, version)).join('\n');
  }
  async function calculateRatingTimeline() {
    const text = selectedRatingTimeline();
    await calculateUserRatings(text, { restart: true, verify: () => {
      if (selectedRatingTimeline() !== text) throw workError('所选比赛或参数已变化，请重新结算');
    } });
    if (!workStates.user.errors?.length) ratingTimeline = undefined;
  }
  function parseRatedCommands(text, allowDraft = false) {
    const contests = [], groups = [], ids = new Map(); let version = 1;
    for (const [offset, raw] of String(text).split(/\r?\n/).entries()) {
      const line = raw.trim(); if (!line || line.startsWith('#')) continue;
      const split = line.indexOf(':'), op = line.slice(0, split), rest = line.slice(split + 1).trim();
      try {
        if (op === 'version') { if (!['1', '2'].includes(rest)) throw workError('仅支持 version:1 或 version:2'); version = +rest; }
        else if (op === 'contest') {
          const match = rest.match(/^([^,]+),([^,]*),([^,]+)(?:,(.*))?$/); if (!match) throw workError('比赛行格式不正确');
          const [, rawId, title, weight, participants] = match, id = rawId.trim(); ratedContestPath(id);
          if (ids.has(id)) throw workError('比赛不能重复定义');
          let users = null; if (participants?.trim()) { try { users = JSON.parse(participants); } catch { users = JSON.parse(participants.replace(/-/g, ',')); } users = validateRatedUsers(users); }
          ids.set(id, contests.length); contests.push({ id, title: title.trim(), weight: localNumber(weight, 'Rating 权重', 0, 10), users, version });
        } else if (op === 'rating') {
          const group = rest.split(',').map(id => id.trim()); if (!group.length || new Set(group).size !== group.length || group.some(id => !ids.has(id))) throw workError('结算引用了未定义或重复的比赛'); groups.push(group.map(id => ids.get(id)));
        } else throw workError('未知命令');
      } catch (error) { throw workError(`第 ${offset + 1} 行：${error.message}`); }
    }
    if (!allowDraft && (!contests.length || !groups.length)) throw workError('请至少定义一场比赛及一条 rating 结算命令');
    if (contests.length > 200) throw workError('一次至多结算 200 场比赛');
    const used = groups.flat(); if (new Set(used).size !== used.length) throw workError('同一比赛不能重复结算'); return { contests, groups };
  }
  function validateRatedUsers(rows) {
    if (!Array.isArray(rows) || !rows.length || rows.length > 1000) throw workError('每场比赛需要 1–1000 名选手');
    const seen = new Set(); return rows.map(row => {
      if (!Array.isArray(row) || row.length < 2) throw workError('名次格式应为 [[UID,排名],...]'); const uid = localUid(row[0]), rank = Number(row[1]);
      if (!Number.isInteger(rank) || rank < 1 || rank > rows.length || seen.has(uid)) throw workError('名次无效或用户重复'); seen.add(uid); return [uid, rank];
    });
  }
  function ratedUsersFromBoard(body, version) {
    if (!Array.isArray(body.rows)) throw workError('榜单未返回 rows，可能无查看权限');
    const result = [];
    for (const row of body.rows) {
      if (!Array.isArray(row)) continue; const uid = +row.find(cell => cell?.type === 'user')?.raw, rank = Number(textOnly(row.find(cell => cell?.type === 'rank')?.value));
      if (!(uid > 0) || !(rank > 0)) continue;
      const records = row.filter(cell => ['record', 'records'].includes(cell?.type)).flatMap(cell => cell.type === 'records' && Array.isArray(cell.raw) ? cell.raw.slice(0, 1) : [cell]);
      const submitted = records.some(cell => !!objectId(cell.raw)), scored = records.some(cell => cell.score !== undefined ? +cell.score > 0 : parseFloat(textOnly(cell.value)) > 0 || boardAccepts(cell, body.tdoc?.rule, 100).length);
      if (version === 1 ? scored : submitted) result.push([uid, rank]);
    }
    return validateRatedUsers(result);
  }
  async function calculateUserRatings(text, { restart = false, verify = () => {} } = {}) {
    if (!settings.userModule) throw workError('请先启用 user 模块');
    const plan = parseRatedCommands(text), original = userStore().ratings, baseline = JSON.stringify(original);
    if (userLoadError) throw workError(`本地数据格式异常，请先修复：${userLoadError}`);
    const saved = new Set(restart ? [] : original.contests.map(row => row[0])), allGroups = plan.groups.length;
    plan.groups = plan.groups.filter(group => {
      const count = group.filter(index => saved.has(plan.contests[index].id)).length;
      if (count && count !== group.length) throw workError('同一并行结算组含有已结算和未结算的比赛，请分开结算或使用时间轴重算');
      return !count;
    });
    const active = new Set(plan.groups.flat()), area = $('#exhloj-user-commands'), draft = area?.value;
    verify();
    return runWork('user', async (job, state) => {
      if (!plan.groups.length) { state.message = '命令中的比赛均已结算，保留原分数和历史；未重复读取榜单'; notify('没有需要新增结算的比赛'); return; }
      for (const index of active) {
        const contest = plan.contests[index]; if (contest.users) continue;
        const body = await jobJSON(job, ratedContestPath(contest.id) + '/scoreboard'); contest.users = ratedUsersFromBoard(body, contest.version);
      }
      const contests = restart ? [] : clone(original.contests), records = restart ? [] : clone(original.records), indices = new Map();
      const oldCount = records.length, currentRatings = new Map(records.map(row => [row[0], row[3]])), sum = values => values.reduce((a, b) => a + b, 0);
      for (const index of active) { const row = plan.contests[index]; indices.set(index, contests.length); contests.push([row.id, row.title, row.weight]); }
      const expected = (rows, uid, rating) => sum(rows.map(other => other.uid === uid ? 1 : 1 / (1 + 10 ** ((rating - other.old) / 400))));
      const search = (rows, uid, target, left, right) => { while (right - left > 0.1) { const mid = (left + right) / 2; if (expected(rows, uid, mid) > target) left = mid; else right = mid; } return (left + right) / 2; };
      for (const [groupIndex, group] of plan.groups.entries()) {
        checkJob(job); const chosen = new Map();
        for (const index of group) {
          const contest = plan.contests[index], rows = contest.users.map(([uid, rank]) => ({ uid, rank, old: currentRatings.get(uid) ?? USER_INITIAL_RATING }));
          const low = Math.min(...rows.map(row => row.old)) - 400, high = Math.max(...rows.map(row => row.old)) + 400;
          for (const [i, row] of rows.entries()) {
            if (i % 8 === 0) { state.message = `结算 ${groupIndex + 1}/${plan.groups.length} 组 · ${contest.title || contest.id} · ${i}/${rows.length}`; updateWorkProgress('user'); await pauseWork(0, job.controller.signal); checkJob(job); }
            const target = Math.sqrt(expected(rows, row.uid, row.old) * row.rank), diff = (search(rows, row.uid, target, -5000, 10000) - row.old) / 2,
              performance = Math.round(search(rows, row.uid, row.rank, low, high)), candidate = { ...row, index, diff, performance, weight: contest.weight }, prior = chosen.get(row.uid);
            if (!prior || prior.diff * prior.weight < diff * contest.weight) chosen.set(row.uid, candidate);
          }
        }
        const values = [...chosen.values()], correction = 1 - sum(values.map(row => row.diff)) / values.length;
        for (const row of values) { const rating = row.old + Math.round((row.diff + correction) * row.weight); currentRatings.set(row.uid, rating); records.push([row.uid, indices.get(row.index), row.rank, rating, row.performance]); }
      }
      checkJob(job); const store = userStore();
      if (JSON.stringify(store.ratings) !== baseline) throw workError('本地 Rating 数据或命令草稿已变化，未覆盖新数据；请核对后重新结算');
      if (area?.isConnected && area.value !== draft) throw workError('命令草稿已变化，未保存本次结果；请核对后重新结算');
      verify();
      writeUserStore(store.users, { contests, records, commands: text });
      const summary = $('#exhloj-rating-summary'); if (summary) summary.textContent = ratingSummary();
      state.message = `已${restart ? '从 1800 重新' : '追加'}结算 ${active.size} 场比赛、${records.length - oldCount} 条记录${allGroups > plan.groups.length ? `；跳过 ${allGroups - plan.groups.length} 个已结算组` : ''}。${ratingSummary()}`; notify('Rating 已在本机保存');
    }, true);
  }
  function importPracticeToUsers() {
    const result = workStates.juan.result; if (!result?.complete) throw workError('请先在卷王监视器完成一次完整统计');
    const { users, ratings } = userStore(), next = clone(users); for (const row of result.rows) next.practice[row.uid] = row.total;
    writeUserStore(next, ratings); notify(`已更新 ${result.rows.length} 人的本地题目分`);
  }
  const localUserAPI = Object.freeze({ getData: () => clone(userExportData()), getRating: userRating, open: openUserTools,
    edit: openUserEditor, history: openUserHistory, ranking: mode => clone(userRanking(mode)), calculate: calculateUserRatings });


  // 下面的权限位与描述取自原 Extend HLOJ 1.16.1，不改变站点权限。
  const PERMISSIONS = [
  {
    "name": "PERM_VIEW",
    "bit": 0,
    "description": "View this domain"
  },
  {
    "name": "PERM_VIEW_DISPLAYNAME",
    "bit": 67,
    "description": "View domain user displayname"
  },
  {
    "name": "PERM_EDIT_DOMAIN",
    "bit": 1,
    "description": "Edit domain settings"
  },
  {
    "name": "PERM_MOD_BADGE",
    "bit": 2,
    "description": "Show MOD badge"
  },
  {
    "name": "PERM_CREATE_PROBLEM",
    "bit": 4,
    "description": "Create problems"
  },
  {
    "name": "PERM_EDIT_PROBLEM",
    "bit": 5,
    "description": "Edit problems"
  },
  {
    "name": "PERM_EDIT_PROBLEM_SELF",
    "bit": 6,
    "description": "Edit own problems"
  },
  {
    "name": "PERM_VIEW_PROBLEM",
    "bit": 7,
    "description": "View problems"
  },
  {
    "name": "PERM_VIEW_PROBLEM_HIDDEN",
    "bit": 8,
    "description": "View hidden problems"
  },
  {
    "name": "PERM_SUBMIT_PROBLEM",
    "bit": 9,
    "description": "Submit problem"
  },
  {
    "name": "PERM_READ_PROBLEM_DATA",
    "bit": 10,
    "description": "Read data of problem"
  },
  {
    "name": "PERM_VIEW_RECORD",
    "bit": 70,
    "description": "View other's records"
  },
  {
    "name": "PERM_READ_RECORD_CODE",
    "bit": 12,
    "description": "Read all record codes"
  },
  {
    "name": "PERM_READ_RECORD_CODE_ACCEPT",
    "bit": 66,
    "description": "Read record codes after accept"
  },
  {
    "name": "PERM_REJUDGE_PROBLEM",
    "bit": 13,
    "description": "Rejudge problems"
  },
  {
    "name": "PERM_REJUDGE",
    "bit": 14,
    "description": "Rejudge records"
  },
  {
    "name": "PERM_VIEW_PROBLEM_SOLUTION",
    "bit": 15,
    "description": "View problem solutions"
  },
  {
    "name": "PERM_VIEW_PROBLEM_SOLUTION_ACCEPT",
    "bit": 65,
    "description": "View problem solutions after accept"
  },
  {
    "name": "PERM_CREATE_PROBLEM_SOLUTION",
    "bit": 16,
    "description": "Create problem solutions"
  },
  {
    "name": "PERM_VOTE_PROBLEM_SOLUTION",
    "bit": 17,
    "description": "Vote problem solutions"
  },
  {
    "name": "PERM_EDIT_PROBLEM_SOLUTION",
    "bit": 18,
    "description": "Edit problem solutions"
  },
  {
    "name": "PERM_EDIT_PROBLEM_SOLUTION_SELF",
    "bit": 19,
    "description": "Edit own problem solutions"
  },
  {
    "name": "PERM_DELETE_PROBLEM_SOLUTION",
    "bit": 20,
    "description": "Delete problem solutions"
  },
  {
    "name": "PERM_DELETE_PROBLEM_SOLUTION_SELF",
    "bit": 21,
    "description": "Delete own problem solutions"
  },
  {
    "name": "PERM_REPLY_PROBLEM_SOLUTION",
    "bit": 22,
    "description": "Reply problem solutions"
  },
  {
    "name": "PERM_EDIT_PROBLEM_SOLUTION_REPLY_SELF",
    "bit": 24,
    "description": "Edit own problem solution replies"
  },
  {
    "name": "PERM_DELETE_PROBLEM_SOLUTION_REPLY",
    "bit": 25,
    "description": "Delete problem solution replies"
  },
  {
    "name": "PERM_DELETE_PROBLEM_SOLUTION_REPLY_SELF",
    "bit": 26,
    "description": "Delete own problem solution replies"
  },
  {
    "name": "PERM_VIEW_DISCUSSION",
    "bit": 27,
    "description": "View discussions"
  },
  {
    "name": "PERM_CREATE_DISCUSSION",
    "bit": 28,
    "description": "Create discussions"
  },
  {
    "name": "PERM_HIGHLIGHT_DISCUSSION",
    "bit": 29,
    "description": "Highlight discussions"
  },
  {
    "name": "PERM_PIN_DISCUSSION",
    "bit": 61,
    "description": "Pin discussions"
  },
  {
    "name": "PERM_EDIT_DISCUSSION",
    "bit": 30,
    "description": "Edit discussions"
  },
  {
    "name": "PERM_EDIT_DISCUSSION_SELF",
    "bit": 31,
    "description": "Edit own discussions"
  },
  {
    "name": "PERM_LOCK_DISCUSSION",
    "bit": 64,
    "description": "Lock discussions"
  },
  {
    "name": "PERM_DELETE_DISCUSSION",
    "bit": 32,
    "description": "Delete discussions"
  },
  {
    "name": "PERM_DELETE_DISCUSSION_SELF",
    "bit": 33,
    "description": "Delete own discussions"
  },
  {
    "name": "PERM_REPLY_DISCUSSION",
    "bit": 34,
    "description": "Reply discussions"
  },
  {
    "name": "PERM_ADD_REACTION",
    "bit": 62,
    "description": "React to discussion"
  },
  {
    "name": "PERM_EDIT_DISCUSSION_REPLY_SELF",
    "bit": 36,
    "description": "Edit own discussion replies"
  },
  {
    "name": "PERM_DELETE_DISCUSSION_REPLY",
    "bit": 38,
    "description": "Delete discussion replies"
  },
  {
    "name": "PERM_DELETE_DISCUSSION_REPLY_SELF",
    "bit": 39,
    "description": "Delete own discussion replies"
  },
  {
    "name": "PERM_DELETE_DISCUSSION_REPLY_SELF_DISCUSSION",
    "bit": 40,
    "description": "Delete discussion replies of own discussion"
  },
  {
    "name": "PERM_VIEW_CONTEST",
    "bit": 41,
    "description": "View contests"
  },
  {
    "name": "PERM_VIEW_CONTEST_SCOREBOARD",
    "bit": 42,
    "description": "View contest scoreboard"
  },
  {
    "name": "PERM_VIEW_CONTEST_HIDDEN_SCOREBOARD",
    "bit": 43,
    "description": "View hidden contest submission status and scoreboard"
  },
  {
    "name": "PERM_CREATE_CONTEST",
    "bit": 44,
    "description": "Create contests"
  },
  {
    "name": "PERM_ATTEND_CONTEST",
    "bit": 45,
    "description": "Attend contests"
  },
  {
    "name": "PERM_EDIT_CONTEST",
    "bit": 50,
    "description": "Edit any contests"
  },
  {
    "name": "PERM_EDIT_CONTEST_SELF",
    "bit": 51,
    "description": "Edit own contests"
  },
  {
    "name": "PERM_VIEW_HIDDEN_CONTEST",
    "bit": 68,
    "description": "View all contests"
  },
  {
    "name": "PERM_VIEW_HOMEWORK",
    "bit": 52,
    "description": "View homework"
  },
  {
    "name": "PERM_VIEW_HOMEWORK_SCOREBOARD",
    "bit": 53,
    "description": "View homework scoreboard"
  },
  {
    "name": "PERM_VIEW_HOMEWORK_HIDDEN_SCOREBOARD",
    "bit": 54,
    "description": "View hidden homework submission status and scoreboard"
  },
  {
    "name": "PERM_CREATE_HOMEWORK",
    "bit": 55,
    "description": "Create homework"
  },
  {
    "name": "PERM_ATTEND_HOMEWORK",
    "bit": 56,
    "description": "Claim homework"
  },
  {
    "name": "PERM_EDIT_HOMEWORK",
    "bit": 57,
    "description": "Edit any homework"
  },
  {
    "name": "PERM_EDIT_HOMEWORK_SELF",
    "bit": 58,
    "description": "Edit own homework"
  },
  {
    "name": "PERM_VIEW_HIDDEN_HOMEWORK",
    "bit": 69,
    "description": "View all homework"
  },
  {
    "name": "PERM_VIEW_TRAINING",
    "bit": 46,
    "description": "View training plans"
  },
  {
    "name": "PERM_CREATE_TRAINING",
    "bit": 47,
    "description": "Create training plans"
  },
  {
    "name": "PERM_EDIT_TRAINING",
    "bit": 48,
    "description": "Edit training plans"
  },
  {
    "name": "PERM_PIN_TRAINING",
    "bit": 63,
    "description": "Pin training plans"
  },
  {
    "name": "PERM_EDIT_TRAINING_SELF",
    "bit": 49,
    "description": "Edit own training plans"
  },
  {
    "name": "PERM_VIEW_RANKING",
    "bit": 59,
    "description": "View ranking"
  }
];
  function permissionValue(doc) {
    const value = doc?.perm;
    if (typeof value === 'number' && !Number.isSafeInteger(value)) return null;
    if (!['number', 'bigint', 'string'].includes(typeof value)) return null;
    const text = String(value).replace(/^BigInt::/, '').trim();
    if (!text) return null;
    try { return BigInt(text); } catch { return null; }
  }
  function renderProfilePermissions(view, doc, bits, expanded) {
    const box = el('details', { id: 'exhloj-profile-permissions' }); box.open = expanded;
    const has = p => (bits & (1n << BigInt(p.bit))) !== 0n;
    const count = bits === null ? null : PERMISSIONS.filter(has).length;
    box.append(el('summary', {}, '拥有权限' + (count === null ? '（未知）' : '（' + count + '）')));
    view.append(box);
    if (doc?.role) box.append(el('p', {}, '当前域角色：' + doc.role));
    if (bits === null) { box.append(el('p', {}, '原站未提供此用户完整的当前域权限，无法判断。')); return; }
    const table = el('table'), head = el('tr'); head.append(el('th', {}, '权限'), el('th', {}, '状态')); table.append(head);
    for (const p of [...PERMISSIONS.filter(has), ...PERMISSIONS.filter(p => !has(p))]) {
      const row = el('tr'); row.append(el('td', { title: p.name }, translate(p.description)), el('td', {}, has(p) ? '✓' : '—')); table.append(row);
    }
    box.append(table);
  }

  const busyActions = new Set();
  document.addEventListener('click', event => {
    const control = event.target.closest?.('[data-exh-action]');
    if (!control) return;
    event.preventDefault();
    const action = control.dataset.exhAction;
    const profileView = control.closest('#exhloj-profile-view');
    if (profileView) {
      syncPageContext();
      if (!profileView.closest('dialog[open]') || +profileView.dataset.uid !== userProfileId() || pageName() !== 'user_detail') return;
    }
    if (titlePopup?.contains(control) || control.closest('#exhloj-local-remote')) {
      const epoch = routeEpoch; syncPageContext();
      if (epoch !== routeEpoch && action !== 'problem-copy') { schedule(); return; }
      if (titlePopup?.contains(control)) closeTitleMenu(true);
    }
    if (busyActions.has(action)) return;
    busyActions.add(action);
    task(async () => {
      switch (action) {
        case 'settings': openHome(); break;
        case 'panel-tab': openPanelSection(control.dataset.panelTab); break;
        case 'panel-settings': openSettings(); break;
        case 'panel-data': openDataTools(); break;
        case 'panel-remote': openRemoteTools(); break;
        case 'panel-attend': openSettings('attendance'); break;
        case 'editor-settings': openSettings('editors'); break;
        case 'close': $('#exhloj-local-dialog')?.close(); break;
        case 'reload': location.reload(); break;
        case 'save-settings': {
          const form = $('#exhloj-local-settings');
          if (!form.reportValidity()) return;
          const value = { ...settings, ui: form.elements.ui.checked, options: { ...settings.options } };
          for (const key of ['cphPort', 'editorPort']) if (!form.elements[key].disabled) value[key] = +form.elements[key].value;
          for (const key of ['captcha', 'remote', 'captchaHide', 'captchaRemember', 'remoteAuto', 'contestHelper', 'homeworkPlanner', 'juanMonitor', 'autoAttend', 'userModule']) value[key] = form.elements[key].checked;
          for (const key of ['helperDelay', 'helperPageLimit', 'helperRequestLimit', 'autoAttendInterval']) value[key] = +form.elements[key].value;
          for (const key of ['autoAttendTargets', 'autoAttendTitle', 'autoAttendRules']) value[key] = form.elements[key].value;
          value.remoteContest = form.elements.remoteContest.value; value.remoteColor = form.elements.remoteColor.value;
          for (const key of Object.keys(OPTIONS)) if (!Object.hasOwn(RANKING_OPTIONS, key)) value.options[key] = form.elements[key].checked;
          const next = normalizeSettings(value); save(SETTINGS_KEY, next); settings = next;
          refresh();
          notify('设置已保存，刷新页面后完整生效'); break;
        }
        case 'export': download('exhloj-backup.json', JSON.stringify(exportData(), null, 2)); break;
        case 'import': importData($('#exhloj-local-import').value); notify('导入成功，刷新页面后完整生效'); break;
        case 'legacy': {
          const value = {};
          for (const key of LEGACY_KEYS) { const data = stored(key, null); if (data !== null) value[key] = data; }
          if (!Object.keys(value).length) throw new Error('此脚本的存储中没有旧版缓存；请从旧脚本导出 JSON 后导入');
          save(CACHE_KEY, { ...validateCache(stored(CACHE_KEY, {})), ...value }); notify('已保留旧版缓存'); break;
        }
        case 'view-cache': { const body = modal('备份内容', 'data'); body.append(el('pre', {}, JSON.stringify(exportData(), null, 2))); break; }
        case 'problem-copy': await copyText(markdownContent((await problemDocument()).content)); break;
        case 'solution-copy': await copySolution(control); break;
        case 'cph': case 'editor': {
          if (!enabled(action)) break;
          const payload = await cphPayload();
          if (!enabled(action)) break;
          await sendLocal(action === 'cph' ? settings.cphPort : settings.editorPort, payload);
          notify(`已发送到 ${action === 'cph' ? 'CPH' : 'CP Editor'}（${payload.tests.length} 组样例）`); break;
        }
        case 'avatar-save': await saveAvatar(); break;
        case 'profile-info': openProfileInfo(control); break;
        case 'user-open': openUserTools(); break;
        case 'user-edit': openUserEditor(control.dataset.uid || $('#exhloj-user-id')?.value); break;
        case 'user-history': openUserHistory(control.dataset.uid || $('#exhloj-user-id')?.value); break;
        case 'user-ranking': openUserRanking(control.dataset.mode || 'current'); break;
        case 'user-rate-current': await rateCurrentContest(); break;
        case 'user-timeline': openRatingTimeline(); break;
        case 'user-timeline-scan': await scanRatingTimeline(); break;
        case 'user-timeline-calculate': await calculateRatingTimeline(); break;
        case 'user-timeline-select': for (const input of $$('[data-rating-id]')) input.checked = control.dataset.checked === 'true'; break;
        case 'user-save': saveUserEditor(); break;
        case 'user-oier-quick-open': openQuickOIerImport(); break;
        case 'user-oier-quick-scan': await scanQuickOIerImport(); break;
        case 'user-oier-quick-apply': applyQuickOIerImport(control.dataset.uid ? localUid(control.dataset.uid) : undefined); break;
        case 'user-oier-quick-select': case 'user-oier-quick-remove': case 'user-oier-quick-page': changeQuickOIerQueue(action, control); break;
        case 'user-oier-import': await fillUserFromOIerLink($('#exhloj-user-editor')); break;
        case 'user-oier-refresh': await refreshOIerUsers(localUid(control.dataset.uid), control); break;
        case 'user-oier-refresh-all': await refreshOIerUsers(undefined, control); break;
        case 'user-clear': saveUserEditor(true); break;
        case 'user-fetch-name': {
          const form = $('#exhloj-user-editor'), uid = localUid(form.dataset.uid), data = await requestJSON(`/user/${uid}`);
          if (!data.udoc?.uname) throw workError('OJ 没有返回用户名');
          if (form.isConnected) form.elements.uname.value = data.udoc.uname; notify('已读取用户名，点击保存后写入本地'); break;
        }
        case 'user-options-save': {
          const form = $('#exhloj-user-options'), next = normalizeSettings({ ...settings, userDisplay: form.elements.display.value, userCCF: form.elements.ccf.checked });
          save(SETTINGS_KEY, next); settings = next; refreshUserNames(); notify('名字显示设置已保存'); break;
        }
        case 'user-json': openUserJSON(); break;
        case 'user-json-save': importUserJSON($('#exhloj-user-json').value); break;
        case 'user-export': download('exhloj-user-data.json', JSON.stringify(userExportData(), null, 2)); break;
        case 'user-rated': openUserRated(); break;
        case 'user-commands-save': {
          const { users, ratings } = userStore(); writeUserStore(users, { ...ratings, commands: $('#exhloj-user-commands').value }); notify('结算命令草稿已保存'); break;
        }
        case 'user-calculate': await calculateUserRatings($('#exhloj-user-commands').value); break;
        case 'user-practice': importPracticeToUsers(); break;
        case 'captcha-history': showCaptchaHistory(); break;
        case 'captcha-clear': save(CAPTCHA_KEY, []); showCaptchaHistory(); break;
        case 'captcha-retry': runCaptcha(true); break;
        case 'captcha-toggle': {
          const state = [...$$('input[name="captcha"]')].map(input => captchaStates.get(input)).find(state => state?.tools === control.closest('.exhloj-captcha-tools'));
          if (state) captchaVisible(state, state.collapsed); break;
        }
        case 'remote-meta': {
          const state = stateFor(control); await loadRemoteMeta(state, true);
          if (state.local && state === remoteState) notify(state.messages.join('；'), state.metaError);
          break;
        }
        case 'remote-config': configureOrigin(); break;
        case 'remote-search': openSemanticSearch(); break;
        case 'remote-search-run': await runSemanticSearch(); break;
        case 'remote-search-cancel': semanticPanel?.controller?.abort(); break;
        case 'remote-search-copy': assertSearchPanel(semanticPanel); await copyText($('#exhloj-search-query').value); break;
        case 'remote-search-fill': await fillSearchStatement(true); break;
        case 'remote-search-select': selectSearchCandidate(control); break;
        case 'remote-save-origin': saveOrigin(); break;
        case 'remote-reset-origin': saveOrigin(true); break;
        case 'luogu-tool': openLuoguTool($('#exhloj-luogu-id').value); break;
        case 'remote-statement': {
          const state = stateFor(control);
          if (!state.problem) state.problem = await luoguProblem(state.origin.luoguId);
          state.showStatement = !state.showStatement; renderRemote(state); break;
        }
        case 'remote-solutions': {
          const state = stateFor(control);
          if (!state.solutionPage) await loadRemoteSolutions(state);
          else { state.showSolutions = !state.showSolutions; renderRemote(state); } break;
        }
        case 'remote-more': await loadRemoteSolutions(stateFor(control)); break;
        case 'remote-export': await exportRemote(stateFor(control)); break;
        case 'remote-copy-statement': await copyText(stateFor(control).problem?.statement); break;
        case 'remote-copy-solution': await copyText(stateFor(control).solutions[+control.dataset.index]?.content); break;
        case 'remote-code': await loadSubmissionCode(control); break;
        case 'contest-helper': openContestHelper(); break;
        case 'homework-plan-open': if (pageName() === 'homework_main' && settings.homeworkPlanner) openHomeworkPlanner(); break;
        case 'contest-statements': await exportContestStatements(contestInput()); break;
        case 'contest-records-csv': await exportContestRecords(contestInput(), 'csv'); break;
        case 'contest-records-json': await exportContestRecords(contestInput(), 'json'); break;
        case 'contest-ghost': await exportContestRecords(contestInput(), 'ghost'); break;
        case 'work-cancel': workJobs.get(control.dataset.kind)?.controller.abort(); break;
        case 'attend-preview': await checkAttendance(); break;
        case 'attend-one': {
          const candidate = workStates.auto.candidates?.[+control.dataset.index]; if (!candidate) throw workError('报名列表已变化，请重新检查');
          await runWork('auto', async (job, state) => { await attendOne(job, candidate); state.candidates = state.candidates.filter(x => x.key !== candidate.key); state.message = `已报名 ${candidate.title}`; renderAttendCandidates(); }); break;
        }
        case 'juan-open': openJuanMonitor(); break;
        case 'juan-start': await scanJuan(monitorFormSettings()); break;
        case 'juan-domains': {
          const result = await requestJSON('/home/domain'); if (!Array.isArray(result.ddocs)) throw workError('接口未返回可访问域');
          const selected = new Set(domainList($('#exhloj-juan-form').elements.domains.value)); const box = $('#exhloj-juan-domains'); box.replaceChildren();
          for (const doc of result.ddocs) { const label = el('label'), input = el('input', { type: 'checkbox', 'data-juan-domain': doc._id }); input.checked = selected.has(doc._id); label.append(input, `${doc.name || doc._id} (${doc._id})`); box.append(label); } break;
        }
        case 'juan-csv': { const result = juanResult(); download('exhloj-practice.csv', csvContent(['uid', 'name', 'totalAC', 'periodAC', 'newSinceSnapshot'], result.rows.map(row => [row.uid, row.name, row.total, row.recent, row.added])), 'text/csv;charset=utf-8'); break; }
        case 'juan-json': download('exhloj-practice.json', JSON.stringify(juanResult(), null, 2)); break;
        case 'juan-copy': { const result = juanResult(); await copyText(`卷王榜（${result.complete ? '完整扫描' : '部分数据'}，${result.period} 天内 AC）\n` + result.rows.slice(0, 100).map((row, i) => `${i + 1}. ${row.name}：区间 ${row.recent}，累计 ${row.total}${row.added === null ? '' : `，新增 ${row.added}`}`).join('\n')); break; }
      }
    }).finally(() => busyActions.delete(action));
  });
  document.addEventListener('change', event => {
    if (event.target.matches?.('[data-juan-domain]')) {
      const form = $('#exhloj-juan-form'); if (form) form.elements.domains.value = $$('[data-juan-domain]:checked').map(input => input.dataset.juanDomain).join('\n'); return;
    }
    if (event.target.id !== 'exhloj-local-import-file') return;
    const file = event.target.files[0]; if (!file) return;
    task(async () => {
      if (file.size > LIMIT) throw new Error('导入文件超过 2 MiB');
      $('#exhloj-local-import').value = await file.text(); notify('文件已读取，点击“导入 JSON”应用');
    });
  });
  document.addEventListener('keydown', event => {
    if (settings.remote && settings.remoteContest === 'shortcut' && pageName() === 'contest_detail_problem' && event.ctrlKey && event.key.toLowerCase() === 'q' && !event.target.closest?.('input,textarea,[contenteditable]')) {
      event.preventDefault(); contestRevealed = !contestRevealed;
      clearLocalRemote(); remoteProblem(); syncTitleTools();
    }
  });

  /* @EXHLOJ_HOMEWORK_PLAN@ */

  function abandonPlannerView() {
    workJobs.get('planner')?.controller.abort();
    workStates.planner = {};
    const dialog = $('dialog[data-exh-homework-plan]');
    if (dialog) { dialog.close(); dialog.remove(); }
  }
  function syncPageContext() {
    const owner = String(user()._id || 0), name = pageName(), domain = domainId();
    if (location.href !== route || owner !== routeOwner || name !== routeName || domain !== routeDomain) {
      const accountChanged = owner !== routeOwner;
      route = location.href; routeOwner = owner; routeName = name; routeDomain = domain;
      routeEpoch++; contextBody = {}; pageRequest = undefined;
      abandonPlannerView();
      if ($('#exhloj-contest-files, #exhloj-profile-view')) $('#exhloj-local-dialog')?.close();
      semanticPanel?.controller?.abort();
      semanticPanel?.pdfController?.abort();
      if (semanticPanel?.body.isConnected && !semanticPanel.pdfControls?.area.hidden) {
        semanticPanel.dialog.close(); semanticPanel.dialog.remove();
      }
      else if (semanticPanel?.body.isConnected) renderSearchResults(semanticPanel);
      if (accountChanged) semanticPdfCache.clear();
      if (accountChanged) for (const job of workJobs.values()) job.controller.abort();
      workJobs.get('user')?.controller.abort(); ratingTimeline = undefined;
      if (workJobs.get('oier')?.quick) workJobs.get('oier').controller.abort();
      oierQuickQueue = undefined;
      lastPageError = ''; homeworkStarted = recordStarted = solutionStarted = false;
      clearLocalRemote(); removeTitleTools(); remotePending = false; contestRevealed = false;
      lastEvents.delete('homework_detail.prepare'); lastEvents.delete('record_detail.prepare');
      for (const id of ['exhloj-local-avatar', 'exhloj-local-origin-code', 'exhloj-profile-entry']) $(`#${id}`)?.remove();
    }
  }
  function refresh() {
    syncPageContext();
    if (!settings.homeworkPlanner && (workJobs.has('planner') || $('dialog[data-exh-homework-plan]'))) abandonPlannerView();
    document.documentElement.classList.toggle('exhloj-local-rounded', enabled('rounded'));
    document.documentElement.classList.toggle('exhloj-local-ui', settings.ui);
    installMenu(); syncMenuVisibility(); syncRankingLayout();
    try {
      if (page.UiContext) {
        if (!page.UiContext.exhloj) page.UiContext.exhloj = {};
        page.UiContext.exhloj.core = core;
        page.UiContext.exhloj.getTimeByObjectId = core.getTimeByObjectId;
        if (settings.userModule) page.UiContext.exhloj.user = localUserAPI;
        else delete page.UiContext.exhloj.user;
      }
    } catch { /* 部分站点可能将上下文设为只读。 */ }
    const name = pageName();
    if (enabled('homework') && name === 'homework_detail') homework();
    if (enabled('scoreboard') && name.endsWith('scoreboard')) scoreboard();
    if (enabled('markdown') && name === 'problem_solution') solutionTools();
    if (enabled('avatar') && name === 'home_account') avatarTools();
    if (settings.captcha) runCaptcha();
    if (isProblemPage(name)) remoteProblem();
    if (settings.remote && name === 'record_detail') remoteSubmissionTools();
    syncTitleTools(); syncNativeFileSections(); configureAutoAttend(); refreshUserModule();
    if (settings.ui && name === 'record_detail' && !recordStarted && current('rdoc')) {
      recordStarted = true; broadcast('record_detail.prepare', current('rdoc'));
    }
  }
  let refreshTimer;
  function schedule() { clearTimeout(refreshTimer); refreshTimer = setTimeout(() => task(refresh), 120); }
  const menuAttributes = ['class', 'href', 'title', 'aria-label', 'aria-disabled', 'disabled', 'data-count', 'data-can-access', 'data-can-view-similarity', 'data-permission-status'];
  const observer = new MutationObserver(records => {
    let menuChanged = false;
    if (records.some(record => {
      const target = record.target.nodeType === Node.ELEMENT_NODE ? record.target : record.target.parentElement;
      if (target?.closest('#exhloj-local-dialog, #exhloj-local-toast, #exhloj-title-popup')) return false;
      if (record.type === 'attributes' && menuAttributes.includes(record.attributeName)) {
        menuChanged ||= !!target?.closest(mainNav + ',' + sideMenus + ',[data-exh-menu-hidden]');
        return false;
      }
      // 仅监听 DOM 内容、页面名称和上下文脚本变化，避免自身样式修改形成循环。
      return true;
    })) schedule();
    else if (menuChanged) syncMenuVisibility();
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['src', ...menuAttributes] });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-page'] });
  for (const event of ['pjax:end', 'vjContentNew', 'popstate', 'pageshow']) window.addEventListener(event, schedule);
  // Hydro 的部分版本通过 jQuery 触发 vjContentNew，原生监听器无法接收。
  try { (page.jQuery || page.$)?.(document).on('vjContentNew.exhlojLocal pjax:end.exhlojLocal', schedule); } catch {}
  if (typeof GM_registerMenuCommand === 'function') GM_registerMenuCommand('Extend HLOJ', openHome);
  refresh();
  // 为晚于 userscript 初始化的 UiContext 提供有界重试，不产生网络轮询。
  for (const delay of [300, 1000, 3000, 8000]) setTimeout(schedule, delay);
})();


/* @EXHLOJ_THIRD_PARTY_LICENSES@ */
