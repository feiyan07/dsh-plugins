# DSH Plugins（feiyan07）

我的 DeepSeek Harness（DSH）多插件项目。插件源码按目录隔离在 `plugins/<plugin-id>/`，共享发布脚本、插件索引和每个插件独立的在线升级清单。

当前包含：

| 插件 | 目录 | 说明 |
|---|---|---|
| **办公看板 / Office Info Tools** (`@local/office-info-tools`) | [`plugins/office-info-tools`](plugins/office-info-tools) | 办公看板侧边栏 + Redmine 受控读写与其他四平台只读查询工具；含本周工时（登记/编辑/删除）、工单/评论/Wiki/附件/关联/清单、首次初始化登录信息、GitHub 在线升级 |

- 插件说明：[plugins/office-info-tools/README.md](plugins/office-info-tools/README.md)
- 插件版本记录：[plugins/office-info-tools/CHANGELOG.md](plugins/office-info-tools/CHANGELOG.md)
- 发布页：[GitHub Releases](https://github.com/feiyan07/dsh-plugins/releases)
- 插件索引（DSH Discover）：<https://raw.githubusercontent.com/feiyan07/dsh-plugins/main/index.json>
- 本插件升级清单：<https://raw.githubusercontent.com/feiyan07/dsh-plugins/main/updates/office-info-tools.json>

## 目录结构

```text
.
├── .github/workflows/release.yml   # tag <plugin-id>-v<version> → 测试 → 构建 → Release → 更新索引/升级清单
├── CHANGELOG.md                    # 各插件版本记录入口
├── index.json                      # DSH 插件索引（可列多个插件）
├── icons/
│   └── <plugin-id>.svg             # 各插件索引图标
├── updates/
│   └── <plugin-id>.json            # 各插件独立的在线升级清单
├── plugins/
│   └── office-info-tools/                   # 第一个插件：办公看板（Office Info Tools）
│       ├── package.json
│       ├── README.md
│       ├── CHANGELOG.md
│       ├── index.js / client.js
│       ├── src/ / locale/
│       └── test/                   # 仅离线测试（不进入发布包）
└── scripts/
    ├── release.mjs                 # 为指定插件构建发布资产与 update.json
    └── update-index.mjs            # 更新指定插件在 index.json 中的版本
```

### 后续新增插件

1. 新建 `plugins/<plugin-id>/`，放入独立 `package.json`、`README.md`、`CHANGELOG.md`、`cordis.patch.yml` 与运行代码。
2. 如需索引图标，新增 `icons/<plugin-id>.svg`。
3. 在 `plugins/<plugin-id>/package.json` 中设置 `repository.directory: "plugins/<plugin-id>"`；保持 `cordis.patch.yml` 的 `config` 为空对象（凭据/敏感配置由用户运行时提供）。
4. 更新本 README 的插件表格，并提交到 `main`。
5. 按插件版本推送标签 `<plugin-id>-v<version>`，工作流会为该插件创建 Release、更新 `index.json` 与 `updates/<plugin-id>.json`；不同插件互不影响。

当前第一个插件 `office-info-tools` 的发布标签为 `office-info-tools-vX.Y.Z`（例如 `office-info-tools-v2.0.2`）。

## 安装与升级

### 通过 DSH 插件索引（推荐）

1. 在 DSH **插件**页启用实验性 **Custom plugin indexes**。
2. 打开 **发现（Discover）** → **Add index source**，填入：

   ```text
   https://raw.githubusercontent.com/feiyan07/dsh-plugins/main/index.json
   ```

3. 找到「办公网站信息工具 / Office Site Info Tools」并安装。之后可在 Discover 中安装新版本，也可使用插件内「检查更新」。

### 通过 GitHub commit 安装

```text
plugin_manager(
  action: "install_bundle",
  target: "git+https://github.com/feiyan07/dsh-plugins.git#<40位commit>&path:/plugins/office-info-tools"
)
```

`<40位commit>` 必须是完整 40 位 SHA。只有固定到完整 commit 的 Git 安装，才能在插件内使用一键在线升级。提交 SHA 可在该插件 Release 或 `update.json` 中查到。

### 在线升级

每个插件读取自己的 main 分支升级清单 `updates/<plugin-id>.json`；当前插件为 `updates/office-info-tools.json`。看板工具栏提供「检查更新」，对 Git 固定 commit 安装的版本可直接 **立即升级**：

- 校验版本、commit 与包目录；
- 调用 DSH `pluginManager.updateBundle`，以同一仓库、同一目录的新 commit 更新；失败时由 DSH 保留/恢复旧版本；
- 更新成功后重新确认 `/health` 版本并刷新页面。

本地目录 `link:`、`path:` 或 tarball 安装仍可检查更新，但不能在插件内自动替换；请改用上述 GitHub 安装方式。详细说明见 [插件 README](plugins/office-info-tools/README.md)。

> 历史说明：`v1.7.0` 是旧单插件结构（`packages/`）的首次发布；自 `v1.7.1` 起使用 `plugins/<plugin-id>/` 与 `<plugin-id>-v<version>` 标签。若安装过旧版，请移除后按本文方式重新安装。

## 发布新版本

以当前插件为例：

1. 更新 `plugins/office-info-tools/package.json` 的 `version` 与 `plugins/office-info-tools/CHANGELOG.md`（新版本条目）。
2. 运行该插件的离线测试：

   ```bash
   cd plugins/office-info-tools
   node test/readonly.test.mjs
   node test/client-i18n.test.mjs
   node test/update.test.mjs
   node test/weekly-time.test.mjs
   node test/weekly-route.test.mjs
   node test/redmine-write.test.mjs
   node test/upload-route.test.mjs
   ```

3. 提交并推送 `main`，创建并推送标签：

   ```bash
   git add -A
   git commit -m "release(office-info-tools): vX.Y.Z"
   git push origin main
   git tag office-info-tools-vX.Y.Z
   git push origin office-info-tools-vX.Y.Z
   ```

4. GitHub Actions 会按标签解析插件与版本，运行该插件的离线测试、构建产物、创建 Release，并把新版本信息写入 `index.json` 与 `updates/office-info-tools.json`。
5. Release 完成后，已安装的 Git 版本可在看板「检查更新」中升级；Discover 也会显示新版本。

> 请确保插件 `package.json` 的 `version` 与标签中的版本完全一致；`scripts/release.mjs` 与 `scripts/update-index.mjs` 会拒绝不一致。首次发布/未启用 Actions 时，可在本地运行 `node scripts/release.mjs --plugin <plugin-id>` 与 `node scripts/update-index.mjs --plugin <plugin-id>`，再通过 `gh release create` 或 GitHub 页面上传 `dist/<plugin-id>/` 资产及 `updates/<plugin-id>.json`。

## 开发与离线测试

仓库不包含任何登录凭据。`plugins/office-info-tools/test` 仅附带不访问真实平台的离线测试：

```bash
cd plugins/office-info-tools
node test/readonly.test.mjs       # 写入策略：Redmine 白名单与四平台只读
node test/client-i18n.test.mjs    # 中英文文案与写表单/初始化/更新 UI 静态检查
node test/update.test.mjs         # 在线升级路由、清单校验、失败回滚/鉴权（本地 mock）
node test/weekly-time.test.mjs    # 本周工时：汇总、分页、多实例、标题补全
node test/weekly-route.test.mjs   # 周工时独立取数、overview 解耦与失败降级
node test/redmine-write.test.mjs  # Redmine 写 action：创建/更新/冲突/删除/上传/关联/清单（mock）
node test/upload-route.test.mjs   # 附件原始上传路由、鉴权与 health 策略（本地 mock）
```

平台真实联调测试（Redmine / GitLab / License / MeterSphere / OpenStack）需要维护者本机凭据，放在本地私有环境运行，不进入仓库与发布包；插件本身通过首次初始化界面录入凭据。

## 安全与限制

- 仓库与发布包不含凭据；所有凭据由使用者在运行时录入 DSH 凭据存储。
- 仅 Redmine 开放受控写操作（白名单 action 与写端点；其他平台与 Redmine 非白名单写请求仍在传输层失败关闭）；在线升级只操作本机 DSH profile 中的本插件包，不触碰公司平台数据。
- 在线升级只读取配置仓库的更新清单；目标 commit 必须由配置仓库的更新清单指定，且安装来源必须在同一仓库、同一目录。公开仓库无需 Token；如改为私有仓库，需要 DSH/pnpm 环境具备仓库读取凭据，本插件不保存 GitHub Token。
- DSH 插件更新依赖其 `pluginManager` 服务与热更新能力；无 HMR 的 profile 可能要求重启 DSH。
- DSH 0.2.3 的 Git 插件更新要求 40 位 SHA-1 commit；仓库需使用 SHA-1 历史（GitHub 仓库设置中的哈希算法）。
