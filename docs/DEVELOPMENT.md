# 开发说明

## 目录

| 路径 | 内容 |
| --- | --- |
| `src/exhloj.template.js` | 功能源码与统一控制面板 |
| `src/homework-plan-*.js` | 作业补题计划的接口缓存、榜单筛选与界面 |
| `dist/exhloj.user.js` | 可安装脚本，包含所需依赖 |
| `vendor/` | Markdown、公式、拼音与 PDF 文字提取库 |
| `scripts/` | 构建、打包与发布说明生成 |
| `tests/` | 模拟页面、真实 Cookie 会话及打包检查 |
| `docs/` | 使用说明、算法说明与当前面板截图 |
| `release/` | 本地生成的离线安装包，不纳入版本控制 |
| `artifacts/` | CI 使用的安装与源码产物，不纳入版本控制 |

## 构建与检查

使用 Node.js 24、Python 3 和 Chromium：

```bash
npm ci --ignore-scripts
npx playwright install chromium
npm run build
npm run package
npm run check
npm run package:check
npm test
npm run package:source
npm run package:source:check
```

`build` 将模板与依赖合并到 `dist`。版本需同步到 `package.json`、锁文件项目字段、脚本头部、初始化标记、`VERSION` 常量及安装说明首行。

安装包在构建时生成，使用固定时间戳和权限，可重复生成。`package` 只保留当前安装包；`package:check` 为只读检查，会检查 ZIP 内的版本、脚本和文档，拒绝过期产物或多余的旧包。

完整源码包包含构建所需目录、工作流与测试，不包含 Git 元数据、依赖安装目录、测试输出或生成的安装包。缺少必需文件、内容过期或产物被修改时，检查会失败。

测试输出位于 `tests/output/`，不纳入版本控制。支持 `EXHLOJ_TEST_FILTER` 按场景名筛选，或使用 `EXHLOJ_CHROME` 指定 Chromium 路径；完整检查不设置过滤器。Cookie 会话测试使用本地 HTTP 服务，不使用真实 OJ 账号。站点对照步骤见 [SESSION.zh-CN.md](SESSION.zh-CN.md)。

README 截图取自桌面测试的 `tests/output/panel-desktop.png` 和 `tests/output/title-menu-desktop.png`，界面变化时更新 `docs/images/` 中的对应图片。控制面板示意图不显示版本行，版本以最新发布页为准。

## 控制面板

用户名菜单和油猴菜单命令调用 `openHome`。`modal` 提供统一页头和导航，`openPanelSection` 切换首页、比赛、卷王、用户、排名页、题源、设置和数据；子工具沿用所在分类。禁用功能的页面提供设置入口。

题目、比赛和作业的标题栏使用 `syncTitleTools` 挂载一个入口。选项复用既有操作，按模块设置和当前页生成；只有展开时才把浮层放入页面。原站标题和操作保持原 DOM，题源标签与按需展开的题面、题解分别挂载。个人主页的“用户信息”按钮挂在头像操作栏，只在点击后填充同一控制面板；当前域权限只取被查看 UID 对应的原站数据。菜单精简只标记指定的导航和侧栏节点，只使用页面自带的权限信息判断作业和比赛查重，权限未知时取对应的独立开关，不发请求探测。不要在用户名菜单末尾追加工具条目；`installMenu` 会移除旧版自有标记的分散条目，保留站点原生菜单。

## 功能位置

- `DEFAULTS` / `normalizeSettings` / `openSettings`：设置和模块开关。
- `remoteProblem` / `loadRemoteMeta`：题源与原站资料。`qojTitleOrigin` 仅识别当前题名中的独立 QOJ 编号。
- `openSemanticSearch` / `semanticRequest` / `parseSearchResults`：原题机 POST JSON 与 CPRet GET JSON（其中候选 HTML 仅在惰性模板内解析）。输入明确提交后才请求，不附带凭据；按站点显示排名，默认不改写查询或调用重排。两个接口为上游网站自身使用的接口，变更或失败时保留打开原站的入口。
- `src/semantic-pdf-*.js`：识别原题面中的 PDF 引用；只从当前题目的附加文件或当前比赛/作业的公开附件入口取文件，保留竞赛上下文。用内嵌 PDF.js 及中文 CMap 提取文本，不使用远程代码、第三方解析、OCR 或 PDF 渲染。成功结果按站点、账号、题目和附件在本页缓存 10 分钟。预算上限为 20 MiB、自动读取前 60 页；过大或文字层缺失时保留人工入口。换页、换账号、关面板均可终止读取。更新 PDF.js 后运行 `npm run build:pdf` 并核对许可证；`npm run test:pdf` 用真实合成 PDF 验证中文文字层。
- `selectSearchCandidate` / `configureOrigin`：候选进入可编辑的确认配置，保存前检查题目、账号与原有映射，防止旧结果覆盖新页面。搜索缓存仅在内存中保留最近八组查询。
- `LUOGU_DIFFICULTIES`：新版洛谷难度 0–8。`difficultyScale` 区分缓存和手动配置版本，旧手动设置按原颜色转换。
- `runWork` / `workRequest` / `listPages`：串行请求、取消与请求限额。
- 补题计划先读作业榜单。题库不可见时使用原站带 `tid` 的作业题目路由，只缓存当前账号的核实结果。Hydro 在此路由隐藏普通题库状态，核实使用本人作业记录和榜单。不自动打开可能启动计时的作业详情。
- `exportContestStatements` / `collectContestRecords`：比赛导出。
- `scanJuan`：练习统计与快照。
- `userStore` / `writeUserStore`：本地资料和 Rating；兼容存储键 `exhloj.coreui.*` 保持不变。
- `calculateUserRatings`：普通结算恢复现有分数并追加记录；时间轴成功后整体替换。算法见 [RATING.zh-CN.md](RATING.zh-CN.md)。
- `loadOIerDatabase` / `readOIerProfiles`：OIerDb 版本化数据读取。快捷导入使用本地拼音索引和人工确认队列。

资料与 Rating 分别校验；普通写入保留格式异常的原文，只有显式 JSON 修复可以替换异常部分。异步任务保存前比较相关快照，合并独立修改；账号、页面、表单或时间轴选择变化时停止相关保存。这些检查不构成跨标签页事务锁。

## 发布流程

`release.yml` 是唯一的工作流。PR 和推送到 `main` 都运行一次完整测试。只有这次推送前后 `package.json` 的版本号发生变化，测试通过后才会发布。测试时生成安装包。发布直接取同一次运行的文件，逐字节核对脚本和 ZIP 内容，再生成下载校验值；已有 Release 不覆盖。

需要补发时，在 Actions → **Test and release** → **Run workflow** 选择 `main`，勾选「补发 main 的当前版本」。不勾选只做检查。发布会自动创建版本标签，单独推标签不触发另一轮测试。

`release-notes.py` 从当前 CHANGELOG 条目生成安装指引和更新说明。发布页仅附安装脚本、离线安装包和校验值；开发者可使用 GitHub 的版本源码下载。源码包仍作为 CI 产物保留。

脚本更新地址固定为本仓库 `main/dist/exhloj.user.js`。更新保持脚本名称、命名空间和存储键一致。
