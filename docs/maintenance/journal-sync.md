# Journal 推送同步（已暂停）

2026-12-17 起采用六篇固定选集，保留独立博客。历史快照与归档页面只留在源码仓库。下文记录原同步流程，恢复前需重新确认发布范围。

Sakura Design Journal 的 `main` 分支推送负责生成公开导出包，并通过 SSH 把确定性结果
提交到本站 `main`。本站永远不持有 Journal 仓库凭据，也不在构建阶段访问私有仓库。

## 发布边界

- `game-designs/catalog.v1.json`：公开标题、摘要、标签、稳定 ID、更新时间和目录哈希；
- `diary/`：只公开执行摘要、总体结论或审计结论；包含私密模式时改用通用摘要；
- `blogs/publication.v1.json`：登记允许进入站点安全导出的完整 Markdown；
- 未提交文件、未登记博客、Godot 笔记、审计全文和设计正文不会进入导出。

Journal 端先固定触发提交并生成 `journal-source.json` 与 `blogs/*.md`。本站导入器随后重新
校验目录与博客 SHA、数量、博客正文哈希和敏感内容。因为只有 `blogs/publication.v1.json` 已登记文章才会进入
该公开包，Journal 登记同时构成个人站发布授权。

站点侧的 `config/blog-publication.json` 是可重建但保留站点字段的出版投影。每次导入都会：

- 保留既有条目的 `status`、语义 `slug`、`publishedAt` 和未知站点扩展字段；
- 从 fixed export 刷新 `updatedAt`、标题、摘要、系列、标签和 `contentHash`；
- 为新的语义 source ID 追加 `published` 条目，默认 `slug=sourceId`、`publishedAt=updatedAt`；
- 保留仍被使用的 taxonomy 人工文案，并为新 ASCII tag 追加确定性标签入口。

导出包是当前公开内容的权威集合；已经从导出包移除的出版条目会在本次同步中从站点出版投影移除，
避免旧条目阻塞后续导入。

重复 ID、正文或元数据不一致、草稿标记、非语义 hash ID 和未知系列仍会失败关闭。新系列需要维护者
显式提供 slug 与说明，避免同步器猜测公开栏目名称。项目事实的
人工策展 hash 只覆盖项目文案、知识流和 featured notes，不包含自动收敛的 publication 列表。

## Runner 配置

在 Journal 的 Gitea 仓库中配置：

- `WEBSITE_GITHUB_SSH_KEY`：只对 `IrisSakura/irissakura.github.io` 具备写权限的 SSH
  私钥，推荐使用该仓库专用 deploy key；
- `WEBSITE_GITHUB_KNOWN_HOSTS`：预先审核的 `github.com` host key 行；
- 原有 Journal checkout 所需的 `GITEA_TOKEN`、`IRIS_GITEA_USERNAME` 和
  `SAKURA_DESIGN_JOURNAL_REPOSITORY_URL`。

工作流固定使用 `git@github.com:IrisSakura/irissakura.github.io.git`，不探测 HTTPS
或 GitHub CLI 身份。

## 写入与冲突策略

同步提交只能修改：

- `data/journal.json`、`data/journal-source.json`；
- `content/blogs/`；设计范式只更新 `data/journal-source.json` 中的公开摘要，不生成 `content/game-designs/` 正文；
- `config/blog-publication.json`、`data/blog-taxonomy.json`；
- 生成的 `data/search-index.json`、`data/site-search-index.json`、`data/content-graph.json`；
- `pages/blog.html`、正文/旧址/系列/标签页、`pages/journal.html`；
- Journal 正文页及对应博客/设计分享图；
- 因计数或链接变化而生成的 `index.html`、`pages/portfolio.html`、`rss.xml`、`sitemap.xml`。

`data/evidence-chains.json`、`config/journal-curation.json`、项目文案、生成器和样式仍是站点维护者
事实源，不属于自动同步可写范围。

导入先在 `content/.journal-import-*` 临时目录写好全部元数据与博客正文，再备份并替换当前快照。
安装期间发生文件系统错误时，会恢复已替换的文件和目录；旧设计正文的移除也纳入同一次回滚。
如果回滚本身失败，命令以失败退出并打印保留的恢复目录，维护者应先用其中的 `previous-*`
备份恢复对应路径，再重试导入。不要把残留恢复目录提交或发布。这一机制处理可捕获的写入与
重命名错误，不提供进程被强制终止、断电或多个导入同时运行时的事务保证。

`scripts/verify-journal-sync-scope.mjs` 会拒绝其他路径。工作流在提交前运行完整站点检查和
`git diff --cached --check`，只做普通 fast-forward push，绝不 force push。

如果本站 `main` 在同步期间发生变化，工作流会失败并保留远端内容。使用
`workflow_dispatch` 重新运行；不要扩大路径白名单或改成 force push 来绕过冲突。

## 本地复现

在 Journal：

```bash
node tools/docs/public-site-export.mjs generate --commit <journal-sha> --output /tmp/journal-public
```

在本站：

```bash
npm ci
npm run journal:import -- --input /tmp/journal-public
npm run journal:check -- --input /tmp/journal-public
npm run check
node scripts/verify-journal-sync-scope.mjs
```
