# Changelog

## 2.0.2 (2026-12-23)

- **交互**：Redmine 问题编号/标题、本周工时中的 issue 链接及 Redmine 新动态通知不再跳转外部，改为打开站内工单详情弹窗；详情展示字段、描述、关联、子任务、附件、自定义字段、检查清单与最近评论，并可直接进入「编辑工单」。
- **保留**：详情弹窗内保留「在 Redmine 打开」外链；GitLab MR、待办等非 Redmine 外链保持原样。
- **测试**：客户端静态检查覆盖站内详情弹窗、详情内编辑入口、周工时与通知入口。

## 2.0.1 (2026-12-23)

- **修复**：工时编辑时锁定实例，避免把工时记录改到其他 Redmine 实例；新增工时时切换实例会清空已带入的工单/项目与 lookup，防止跨实例 ID 误用。
- **修复**：工单编辑校验优先级必填，并兼容当前优先级不在全局列表中的情况；Wiki 编辑在已加载页面后更改标题会清空旧正文，避免把旧页面内容写到新标题。
- **文档**：同步 `cordis.patch.yml` 的 bundle 注释到 Redmine 受控读写策略（v2.0.0 起），修正历史只读说明。

## 2.0.0 (2026-12-23)

对齐 RedDesk v0.3.19 的写操作能力，同时保留其他平台强制只读策略：

- **Redmine 写能力**：新增 `issue_create` / `issue_update` / `issue_comment`、`time_entry_create` / `time_entry_update` / `time_entry_delete`、`wiki_update`、`attachment_upload`、`relation_create`、`checklist_toggle`，以及写入元数据读取 `write_options`；工单编辑支持乐观锁冲突检测（`expected_updated_on`）与字段清空。
- **办公看板写入口**：Redmine 页签提供「新建工单」「Wiki 编辑」「关联/清单」工具栏；问题卡片支持评论、编辑与子任务；本周工时支持登记、编辑与二次确认删除；工单/评论/Wiki 支持附件上传（Host 原始二进制上传路由，单文件上限 50 MiB）。
- **读完补齐**：`issue` 支持 `full=true` 返回完整描述、关联、附件、允许状态与检查清单；`wiki` 支持 `full=true` 返回完整正文；本周工时条目带上 `activity_id`，便于直接编辑。
- **策略调整**：仅 Redmine 开放受控写 action；传输层仅放行声明 `platform='redmine'` 且命中 Redmine 写端点白名单的 POST/PUT/DELETE。License / MeterSphere / OpenStack / GitLab 仍强制只读，其他写请求继续在发出前失败关闭；不提供删除工单/评论/附件、Wiki 删除或项目/用户管理等超出 RedDesk 范围的写操作。
- **测试**：新增 `test/redmine-write.test.mjs`（mock Redmine 覆盖创建/更新/冲突/删除/上传/关联/清单）、`test/upload-route.test.mjs`（原始上传路由与 health 策略）；客户端静态检查、只读策略、在线升级测试同步更新。

## 1.8.0 (2026-12-22)

参考 RedDesk v0.3.19 的「本周工时」发布内容，同时保持本插件强制只读：

- 新增只读「本周工时」：Redmine 页签顶部显示本周（周一至周日）总工时与 7 天概览；点击某天展开明细（工时、活动、项目、issue 标题与链接、备注），支持刷新、空日/空周、错误与只读提示；数据由卡片独立请求，不阻塞 overview 首屏与 GitLab 数据。
- 新增 `office_redmine` 只读 action `weekly_time`：默认本周一至周日，可传 `from`/`to`（最多 31 天）与 `instance=all`；分页拉取工时并批量补全 issue 标题与链接；单实例最多 500 条；部分实例失败时保留其余实例数据。
- `/office-info/api/overview` 不请求工时；本周工时通过 `POST /office-info/api/redmine`（`weekly_time`）独立加载，失败只在卡片内降级，不影响 GitLab 与问题数据。
- RedDesk v0.3.19 的工时编辑/删除未实现：插件保持强制只读，界面明确提示到 Redmine 中编辑；传输层只读拦截不变。
- 新增离线测试：`test/weekly-time.test.mjs`（11 项）、`test/weekly-route.test.mjs`（3 项）；其余旧测试通过。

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
