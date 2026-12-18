# Changelog

## 1.7.1 (2026-12-18)

- 仓库改为多插件结构：本插件迁移至 `plugins/office-info-tools/`，共享发布脚本支持 `--plugin <plugin-id>`。
- 发布改为每个插件独立 tag/Release：`office-info-tools-vX.Y.Z`；在线升级清单迁至 `updates/office-info-tools.json`，不再使用“latest Release 的 update.json”。
- 插件默认升级清单地址改为 `https://raw.githubusercontent.com/feiyan07/dsh-plugins/main/updates/office-info-tools.json`，默认包目录改为 `plugins/office-info-tools`。
- `v1.7.0` 旧路径安装（`packages/office-info-tools`）与新的 `plugins/office-info-tools` 路径不同，DSH 无法跨目录自动升级；需移除旧插件后重新安装 v1.7.1+。

## 1.7.0 (2026-12-18)

- 新增看板内在线升级：工具栏「检查更新」，读取 GitHub Release 中的 `update.json`，展示当前/最新版本与更新说明；对 Git 固定 commit 安装的版本可通过 DSH `pluginManager.updateBundle` 一键升级。
- 删除/恢复与安装由 DSH `pluginManager` 处理；升级后通过 `/health` 中的 `plugin.version` 确认新版本生效，随后刷新页面。
- 新增 `POST /office-info/api/update` 端点（`action: check | apply`）；`/health` 新增 `plugin` 版本信息；更新清单校验包名、SemVer、40 位 commit 与包目录。
- 新增 GitHub 项目仓库、插件索引、GitHub Release 工作流，以及 `update.json` 升级清单。
- 本地 `link:`/`path:`/tarball 安装可检查更新但不可插件内自动替换，界面会说明原因。
- 继续包含 v1.6.1 的 Redmine 问题可点击链接与 v1.6.0 的首次初始化登录信息 / 凭据存储功能。

## 1.6.1 (2026-12-18)

- Redmine 问题编号改为可点击链接（新标签页打开问题页，与 MR / 待办一致）。
- `office_redmine` 的 `issues`、`issue`、`my_issues`、`my_updates` 结果项新增 `web_url`。

## 1.6.0

- 移除内置登录信息；新增首次打开时的初始化向导与 DSH 凭据存储；保存后立即生效；支持更新/清除凭据与打包。

## 1.5.0 及之前

- Redmine 个人视图（指派给我 / 我关注 / 我报告的问题）、状态与目标版本筛选、最近更新、讨论统计、多实例支持。
- GitLab 我的 MR / 待办未读、Pipeline / 未解决评论 / 冲突展示。
- 办公看板侧边栏、自动刷新与新动态/桌面通知提醒；五个平台强制只读工具。
