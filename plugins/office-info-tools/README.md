# 办公看板插件（Office Info Tools）v1.8.0

DSH Host + Client 插件：在右侧栏提供「办公看板」，聚合 GitLab 与 Redmine 的个人视图（我的 MR / 待办 / 我的 Redmine 问题 / 我关注 / 我报告的问题 / 最近更新），提供 Redmine 只读「本周工时」、状态与目标版本筛选、自动刷新与新动态提醒；同时向模型注册 Redmine / License / MeterSphere / OpenStack / GitLab 五个**只读**查询工具。v1.7.0 起支持在线检查并升级插件本身；v1.7.1 起仓库改为多插件结构（所有插件位于 `plugins/<plugin-id>/`）；v1.8.0 参考 RedDesk v0.3.19 新增只读本周工时视图（不提供工时编辑/删除）。

> **本包不包含任何登录信息。** 包内只有运行代码、站点默认地址、图标与文案；API Key、密码、Token、用户名等一律由使用者在首次打开办公看板时，在「初始化登录信息」界面键入，并保存在本机 DSH 凭据存储中。

## 仓库与发布

本仓库是 DSH 多插件项目，所有插件位于 `plugins/<plugin-id>/`；本插件是其中之一。

- 本插件目录：`plugins/office-info-tools`
- 项目仓库：<https://github.com/feiyan07/dsh-plugins>
- 发布页：<https://github.com/feiyan07/dsh-plugins/releases>
- 插件索引（DSH Discover）：<https://raw.githubusercontent.com/feiyan07/dsh-plugins/main/index.json>
- 本插件在线升级清单：<https://raw.githubusercontent.com/feiyan07/dsh-plugins/main/updates/office-info-tools.json>
- 本插件发布 tag：`office-info-tools-vX.Y.Z`（每个插件独立发布、独立更新）

## 包内容

```text
office-info-tools-1.8.0/
├── package.json
├── index.js              # Host 入口：工具注册 + /office-info/api 路由 + 初始化/凭据存储 + 在线升级
├── client.js             # 办公看板侧边栏 UI（含首次初始化与检查更新）
├── src/                  # 五个平台的只读工具、只读策略与升级逻辑
├── cordis.patch.yml      # bundle patch（config 为空，不含凭据）
├── locale/               # 中英文名称与描述
├── icon.svg
└── README.md             # 本文件
```

## 环境要求

- DSH，profile 已启用 `credentials` 服务（默认 profile 通过 `@deepseek-ai/dsh-credentials-local` 提供；凭据保存在 `<DSH_HOME>/.credentials.yaml`）。
- 在线升级要求 profile 提供 `pluginManager` 服务（默认 profile 已提供），且插件通过 **GitHub（固定到完整 commit）** 安装。
- 无需 Node 依赖安装，无构建步骤，无原生模块。
- 插件内不做任何公司平台的写操作；初始化仅写入本机 DSH 凭据存储；在线升级只通过 DSH 官方 `pluginManager` 更新本插件。

## 安装

以下方式任选其一。需要**插件内在线升级**时，请使用方式一或方式二（Git 固定 commit 安装）。

### 方式一：通过插件索引安装（推荐，安装/更新最省事）

1. 在 DSH 中打开 **插件（Plugins）**，在实验性插件中启用 **Custom plugin indexes（自定义插件索引）**（若尚未启用；启用后会出现 **发现（Discover）** 标签页）。
2. 进入 **发现（Discover）** → **Add index source（添加索引源）**，填写：
   ```text
   https://raw.githubusercontent.com/feiyan07/dsh-plugins/main/index.json
   ```
3. 搜索 **Office Site Info Tools / 办公网站信息工具**，选择版本并安装（确认框会显示 Git 仓库与 commit）。
4. 安装完成后刷新页面，打开右侧栏的「办公看板」入口。

通过索引安装的是 Git 固定 commit 版本；以后既可在 **发现（Discover）** 中安装新版本，也可使用看板内的「检查更新」。

### 方式二：通过 GitHub commit 安装

在 DSH 会话中调用（需要能操作 `plugin_manager` 的权限）：

```text
plugin_manager(
  action: "install_bundle",
  target: "git+https://github.com/feiyan07/dsh-plugins.git#<40位commit>&path:/plugins/office-info-tools"
)
```

或在 **插件 → 添加插件** 中输入同一 Git 地址。`<40位commit>` 必须是完整的 40 位 commit SHA；可在 [Releases](https://github.com/feiyan07/dsh-plugins/releases) 的版本说明或 `update.json` 中找到。

> 只有**完整 commit**（不是分支、tag 或短 SHA）的 Git 安装，DSH 才会标记为可在线升级；否则只能手动重装。

### 方式三：本地目录/发布包安装（不启用内在线升级）

从 [Releases](https://github.com/feiyan07/dsh-plugins/releases) 下载 `office-info-tools-1.8.0.tar.gz` 或 `.zip`，解压后通过 **插件 → 添加插件 → 选择本地目录** 安装；也可直接 `install_bundle` 指向解压目录。

这种方式使用本地 `link:`/`path:` 来源，看板仍可「检查更新」看到新版本信息，但不能在插件内一键替换；需要升级时请重新下载发布包，或改用方式一/二。

### 安装后

1. 确认插件行已启用（enabled）；刷新页面。
2. 打开右侧栏/标题栏的「办公看板」入口（`office-info:launcher`）。首次打开会直接显示初始化向导。

## 首次初始化（登录信息键入）

首次打开看板时，`/office-info/api/health` 返回 `setup.required = true`，界面显示「初始化登录信息」，而不是空的看板。

| 平台 | 需要填写的登录字段 | 说明 |
|---|---|---|
| Redmine | API Key | 站点地址默认 `https://redmine.scutech.com/redmine`；API Key 在 Redmine「个人设置 → API 访问密钥」获取 |
| GitLab | Personal Access Token | 站点地址默认 `https://gitlab.scutech.com`；Token 在 GitLab「个人设置 → Access Tokens」创建，勾选 `read_api` |
| License | API Key | 站点地址默认 `https://license.scutech.com` |
| MeterSphere | Access Key、Secret Key | 站点地址默认 `https://metersphere.scutech.com`；两项必须同时填写 |
| OpenStack | 用户名、密码、项目名（Project） | 认证地址默认 `http://openstack.scutech.com:5000/v3` |

- **至少填写一个平台**即可保存；留空的平台不会启用，可稍后在「凭据设置」中补充。
- 看板主要使用 GitLab 与 Redmine；只用看板时建议至少填写这两个平台。
- 点击「保存并开始」后，插件会重新解析配置并立即生效（无需重启）；看板随即加载数据。
- 密钥输入框为密码框，保存后**不会回显**；接口响应、错误提示与日志均不包含密钥值。
- 若界面提示「当前 profile 未提供 DSH 凭据存储，无法保存凭据」，说明该 profile 未加载 `credentials` 服务；请启用凭据服务后重试（或改用环境变量/config 提供凭据，见下文）。

## 更新、补充与清除凭据

看板正常打开时，标题栏右侧有「凭据设置」按钮：

- **更新**：留空的密钥字段会保留已保存的值；可修改站点地址。要更换某个密钥，直接输入新值。
- **清除平台**：只有由初始化记录提供的平台才显示「清除此平台凭据」；勾选并保存会删除该平台的凭据记录。
- **环境变量/config 提供的平台**：徽标会显示「由环境变量/config 配置」，没有清除选项；留空保存会沿用环境变量/config。
  要停用这类平台，请修改对应环境变量或插件 config。
- **全部清除**：清除所有由初始化记录提供的平台并保存后，若没有环境变量/config 兜底，看板回到未初始化状态；
  下次打开会重新显示初始化向导。
- OpenStack 的用户名/项目名属于非密钥字段：重新输入才会覆盖；如需清空整个平台，请使用「清除此平台凭据」。

## 在线升级

看板工具栏新增 **检查更新** 按钮（v1.7.0+）。点击后：

1. Host 读取本插件在 main 分支的更新清单 `updates/office-info-tools.json`（默认地址：`https://raw.githubusercontent.com/feiyan07/dsh-plugins/main/updates/office-info-tools.json`）。
2. 界面显示当前版本、最新版本、更新说明与发布页链接；若无更新则提示「已是最新版本」。
3. 有新版本且当前是 Git 固定 commit 安装时，出现 **立即升级**：
   - Host 调用 DSH `pluginManager.updateBundle`，目标 spec 固定到新版本的 40 位 commit 与 `plugins/office-info-tools` 目录；
   - DSH 会移除旧版本并安装新版本；失败时保留/恢复旧版本，并返回失败原因；
   - 升级成功后看板会重新读取 `/health` 的插件版本确认，然后自动刷新页面。
4. 若 profile 不支持热更新（HMR），升级结果可能要求重启 DSH；界面会提示。

**前置条件**

- 插件必须通过 GitHub **固定完整 commit** 安装（方式一或方式二）；本地 `link:`、`path:`、tarball 安装不能由插件内自动替换。
- 当前 profile 提供 `pluginManager` 服务；默认 profile 已提供。
- DSH 进程能访问 GitHub（Release 资产与 Git 仓库）。
- 当前插件 profile 单独使用；升级会短暂卸载当前插件。

**配置覆盖（可选，面向 fork/测试）**

```yaml
update:
  enabled: true
  manifestUrl: 'https://raw.githubusercontent.com/feiyan07/dsh-plugins/main/updates/office-info-tools.json'
  repositoryUrl: 'https://github.com/feiyan07/dsh-plugins'
  packagePath: 'plugins/office-info-tools'
```

也可用环境变量：`OFFICE_UPDATE_MANIFEST_URL`、`OFFICE_UPDATE_REPOSITORY_URL`、`OFFICE_UPDATE_PACKAGE_PATH`；设置 `OFFICE_UPDATE_DISABLED=1` 或在 config 中设 `update.enabled: false` 可关闭在线升级。

**安全说明**

- 更新清单只通过 GET 读取；校验 schema、包名、版本 SemVer、40 位 commit、包路径必须与配置一致。
- 升级目标仓库/路径由本地配置决定；DSH `pluginManager.updateBundle` 还会核对安装来源、目标版本与安装结果。
- 在线升级不读取、不发送任何公司平台登录凭据；仓库为公开仓库时无需 GitHub Token。
- 在线升级会安装并执行仓库代码；只应使用你信任的仓库与发布资产。

## 凭据保存位置与优先级

初始化保存为 DSH 凭据存储中的 grant records：

```text
office-info-tools/redmine
office-info-tools/gitlab
office-info-tools/license
office-info-tools/metersphere
office-info-tools/openstack
```

实际保存位置由 DSH 配置的 credentials provider 决定；默认本地存储为 `<DSH_HOME>/.credentials.yaml`（权限 600，仅当前 OS 用户可读）。凭据**不会**写入插件目录、插件 `config`、浏览器 `localStorage`，也不会进入本插件包。

解析优先级（从高到低）：

1. 初始化界面保存的凭据记录；
2. 环境变量 `OFFICE_*`；
3. 插件 `config`（profile 的 `cordis.patch.yml` 中本插件行的 `config`）；
4. 内置站点地址默认值（不含任何密钥）。

因此，未使用初始化界面时，也可继续用环境变量或 `config` 提供凭据；一旦某个平台保存了初始化记录，该记录会覆盖该平台的环境变量/config（Redmine 记录为单实例，会覆盖 `config.redmine.instances`）。

### 高级：环境变量与多实例

支持的环境变量（完整列表见插件 `index.js` 的 `ENV_KEYS`）：

```text
OFFICE_REDMINE_BASE_URL / OFFICE_REDMINE_API_KEY / OFFICE_REDMINE_INSTANCES
OFFICE_LICENSE_BASE_URL / OFFICE_LICENSE_API_KEY
OFFICE_METERSPHERE_BASE_URL / OFFICE_METERSPHERE_ACCESS_KEY / OFFICE_METERSPHERE_SECRET_KEY
OFFICE_OPENSTACK_AUTH_URL / OFFICE_OPENSTACK_USERNAME / OFFICE_OPENSTACK_PASSWORD /
OFFICE_OPENSTACK_PROJECT_NAME / OFFICE_OPENSTACK_USER_DOMAIN / OFFICE_OPENSTACK_PROJECT_DOMAIN / OFFICE_OPENSTACK_REGION
OFFICE_GITLAB_BASE_URL / OFFICE_GITLAB_TOKEN / OFFICE_GITLAB_TOKEN_FILE
```

Redmine 多实例仅通过 `config.redmine.instances` 或 `OFFICE_REDMINE_INSTANCES`（JSON 数组）配置；初始化向导只录入单实例。若要使用多实例，请不要为 Redmine 保存初始化记录（或先在看板「凭据设置」中勾选清除 Redmine），再通过 config/环境变量提供 `instances`；其他平台仍可使用初始化向导。

GitLab 也仍支持 `config.gitlab.tokenFile` 或 `OFFICE_GITLAB_TOKEN_FILE` 指向一行 token 文件；`config.gitlab.token` / `OFFICE_GITLAB_TOKEN` 优先于 token 文件。

## 使用

- 右侧栏「办公看板」：GitLab / Redmine 两个页签；Redmine 支持角色（全部 / 指派给我 / 我关注 / 我报告的问题）、状态、目标版本筛选，以及 24 小时 / 7 天更新范围。
- Redmine 页签顶部「本周工时」（v1.8.0，只读）：默认统计本周一～周日，显示总工时与 7 天概览；点击某天展开当天明细（工时、活动、项目、issue 标题与链接、备注）。工时编辑/删除请到 Redmine 操作，本插件不提供写操作。
- Redmine 问题编号（如 `#157945`）是可点击链接，点击后在新标签页打开对应 Redmine 问题页；MR、待办卡片同样可点击打开来源页面。
- 自动刷新：默认关闭，可设 1 / 5 / 10 / 15 分钟；开启后可启用桌面通知（页面打开期间生效）。
- 在线升级：工具栏「检查更新」→ 有新版本且已从 GitHub 固定 commit 安装时可「立即升级」。
- 工具：`office_redmine`、`office_license`、`office_metersphere`、`office_openstack`、`office_gitlab`；全部强制只读（无写 action，传输层拦截 PUT/PATCH/DELETE 及非白名单 POST）。
- 初始化接口 `POST /office-info/api/setup` 只写本机 DSH 凭据存储，不向任何公司平台发起写请求；`POST /office-info/api/update` 只读取 Release 元数据并通过 DSH pluginManager 更新本插件。

## 常见问题

| 现象 | 处理 |
|---|---|
| 打开看板没有出现初始化界面 | 确认加载的是 v1.6.0+（当前 v1.8.0）；确认插件已启用；硬刷新页面（`Ctrl+Shift+R`）；若仍无数据，查看「凭据设置」是否显示已配置 |
| 提示「当前 profile 未提供 DSH 凭据存储」 | 该 profile 未加载 `credentials` 服务；启用后重试，或用环境变量/config 临时提供凭据 |
| 工具报「尚未配置登录凭据」 | 在看板「凭据设置」中填写对应平台并保存；或设置对应 `OFFICE_*` 环境变量/插件 config |
| 修改凭据后仍像旧账号 | 确认点击「保存并开始」且无错误提示；刷新一次看板；初始化记录优先于环境变量/config |
| 想重新开始初始化 | 在「凭据设置」中清除所有平台并保存，重新打开看板即回到初始化向导 |
| 「检查更新」提示当前不是从 GitHub 安装 | 当前是本地 link/path/tarball 安装；按「安装」方式一或二重新安装为 Git 固定 commit 版本后可内在线升级 |
| 「检查更新」提示 pluginManager 不可用 | 当前 profile 未提供 DSH `pluginManager` 服务；使用默认 DSH profile，或升级 DSH |
| 检查更新失败 / 无法获取更新清单 | 检查 DSH 进程到 GitHub 的网络/代理；在浏览器或终端访问 Release 资产 `update.json` 确认可读取；稍后重试 |
| 升级失败或无法确认新版本 | 查看界面错误详情；确认未同时进行其他 Profile 插件操作；重试「检查更新」；必要时重启 DSH 后在插件页确认版本与来源 |
| DSH 插件页没有 Discover 标签 | 先在插件页启用实验性的 **Custom plugin indexes**；索引源 URL 见上 |
| 「已是最新版本」但仍想重装当前版本 | 在插件页移除后重新安装，或 `plugin_manager` 指定同一 commit 重装；本插件不提供降级 |
| 从 v1.7.0 旧结构升级报错或找不到更新 | v1.7.1 起插件迁至 `plugins/office-info-tools` 并使用独立更新清单；v1.7.0 的旧路径（`packages/office-info-tools`）不能自动跨目录升级。请先移除旧插件，再按本文方式一/二安装 v1.7.1+ |
| 为什么不能像 RedDesk 一样编辑/删除工时 | 本插件对所有公司平台强制只读，因此只提供本周工时的查看与展开；编辑/删除请在 Redmine（或 RedDesk 等写客户端）中操作 |
| GitLab 只有公开数据 | 检查 Token 是否有效、是否勾选 `read_api`，以及账号是否有对应项目权限 |
| 多实例 Redmine 没生效 | 检查是否保存了 Redmine 初始化记录（会覆盖 instances）；清除后改用 `config.redmine.instances` 或 `OFFICE_REDMINE_INSTANCES` |

## 安全说明

- 本包不包含任何登录凭据；打包/发布流程会检查默认配置与 config 为空，并扫描疑似凭据模式。
- 凭据保存在 DSH 凭据存储中；DSH 文档明确说明同一 OS 用户下的 agent 进程可读取该存储，因此它用于避免凭据进入插件包/配置/同步文件，而不是隔离同一用户的进程。
- 看板与工具接口不会返回密钥；`/health` 只返回各平台是否已配置、站点地址与插件版本。
- 所有公司平台请求仍受只读策略约束：仅 GET/HEAD/OPTIONS，POST 仅用于 Keystone 换票与 MeterSphere 只读查询白名单。
- 在线升级只从配置的 GitHub 仓库读取 `update.json` 并通过 DSH `pluginManager.updateBundle` 安装同仓库、同目录、固定 commit 的新版本；不会读取或发送公司平台凭据。仓库公开时无需 Token。
- 如果仓库改为私有，在线升级与 Git 安装还需要 DSH/pnpm 环境具备该仓库的 Git 读取凭据；本插件不存储 GitHub Token。

## 版本

- v1.8.0：参考 RedDesk v0.3.19 新增只读「本周工时」：本周总工时、7 天概览、按天展开明细、issue 标题与链接、项目/活动/备注；新增 `weekly_time` 只读 action，客户端独立取数不阻塞 overview；工时编辑/删除因强制只读未实现。
- v1.7.1：仓库改为多插件结构（`plugins/<plugin-id>/`），每个插件独立 tag/Release/更新清单（`<plugin-id>-v<version>`、`updates/<plugin-id>.json`）；在线升级默认清单改为读取 main 分支更新清单；当前插件目录迁至 `plugins/office-info-tools`。v1.7.0 旧路径安装需手动移除后重装，无法跨目录自动升级。
- v1.7.0：新增在线升级（看板「检查更新」+ DSH `pluginManager.updateBundle`）；新增插件索引与 GitHub Release 工作流；同时包含 Redmine 问题可点击链接（v1.6.1）与初始登录信息录入（v1.6.0）。
- v1.6.1：Redmine 问题编号改为可点击链接（新标签页打开问题页），与 MR / 待办链接行为一致；问题工具结果新增 `web_url` 字段。
- v1.6.0：打包版去除内置登录信息；新增首次初始化向导与 DSH 凭据存储；初始化后即时生效；支持更新/清除凭据。
- v1.5.0 及更早：Redmine 个人视图（指派/关注/我报告的问题）、状态与目标版本筛选、自动刷新/提醒等。
