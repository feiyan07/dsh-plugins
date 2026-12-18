# DSH Plugins（feiyan07）

我的 DeepSeek Harness（DSH）插件项目。当前包含：

| 插件 | 目录 | 说明 |
|---|---|---|
| **办公看板 / Office Info Tools** (`@local/office-info-tools`) | [`packages/office-info-tools`](packages/office-info-tools) | 办公看板侧边栏 + 五个公司平台只读查询工具；支持首次初始化登录信息、GitHub Release 在线升级 |

- 插件详细文档：[packages/office-info-tools/README.md](packages/office-info-tools/README.md)
- 发布页：[GitHub Releases](https://github.com/feiyan07/dsh-plugins/releases)
- 插件索引（DSH Discover）：<https://raw.githubusercontent.com/feiyan07/dsh-plugins/main/index.json>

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
  target: "git+https://github.com/feiyan07/dsh-plugins.git#<40位commit>&path:/packages/office-info-tools"
)
```

`<40位commit>` 必须是完整 40 位 SHA。只有固定到完整 commit 的 Git 安装，才能在插件内使用一键在线升级。

### 在线升级

看板工具栏提供「检查更新」。对 Git 固定 commit 安装的插件，检查到新版本后可直接 **立即升级**：

- 读取最新 Release 资产 [`update.json`](https://github.com/feiyan07/dsh-plugins/releases/latest/download/update.json)；
- 校验版本、commit 与包目录；
- 调用 DSH `pluginManager.updateBundle`，以同一仓库、同一目录的新 commit 更新，失败时由 DSH 保留/恢复旧版本；
- 更新成功后重新确认 `/health` 版本并刷新页面。

本地目录 `link:`、`path:` 或 tarball 安装仍可检查更新，但不能在插件内自动替换；请改用上述 GitHub 安装方式。详细说明见 [插件 README](packages/office-info-tools/README.md)。

## 仓库结构

```text
.
├── .github/workflows/release.yml   # 推送 v* tag 时：离线测试 → 构建 → Release → 更新插件索引
├── CHANGELOG.md                    # 版本记录（在线升级说明来源）
├── index.json                      # DSH 插件索引（Discover 使用）
├── icons/office-info-tools.svg     # 索引图标
├── packages/office-info-tools/     # 插件源码、README 与离线测试
├── scripts/release.mjs             # 构建 tar.gz/zip/manifest/SHA256SUMS/update.json
└── scripts/update-index.mjs        # 更新 index.json
```

## 发布新版本

1. 更新 `packages/office-info-tools/package.json` 的 `version` 与根目录 `CHANGELOG.md`。
2. 运行离线测试（见下）。
3. 提交并推送：

   ```bash
   git add -A
   git commit -m "release: vX.Y.Z"
   git tag vX.Y.Z
   git push origin main
   git push origin vX.Y.Z
   ```

4. GitHub Actions 会运行离线测试、构建发布产物、创建 Release（含 `update.json`），并把新版本写入 `main` 的 `index.json`。
5. Release 完成后，已安装的 Git 版本即可在看板「检查更新」中升级。

> 请确保 `version` 与 tag 完全一致（`version: "1.7.0"` ↔ `v1.7.0`）；`scripts/release.mjs` 会拒绝不一致的 tag。首次发布/未启用 Actions 时，可在本地运行 `node scripts/release.mjs` 与 `node scripts/update-index.mjs`，再通过 `gh release create` 或 GitHub 页面上传 `dist/` 资产。

## 开发与离线测试

仓库不包含任何登录凭据。`packages/office-info-tools/test` 仅附带不访问真实平台的离线测试：

```bash
cd packages/office-info-tools
node test/readonly.test.mjs       # 只读策略
node test/client-i18n.test.mjs    # 中英文文案与初始化/更新 UI 静态检查
node test/update.test.mjs         # 在线升级路由、清单校验、失败回滚/鉴权（本地 mock）
```

平台真实联调测试（Redmine / GitLab / License / MeterSphere / OpenStack）需要维护者本机凭据，放在本地私有环境运行，不进入仓库与发布包；插件本身通过首次初始化界面录入凭据。

## 安全与限制

- 仓库与发布包不含凭据；所有凭据由使用者在运行时录入 DSH 凭据存储。
- 公司平台工具全部强制只读；在线升级只操作本机 DSH profile 中的本插件包，不触碰公司平台数据。
- 在线升级从公开仓库读取元数据并安装固定 commit 代码；如改为私有仓库，需要 DSH/pnpm 环境具备仓库读取凭据，本插件不保存 GitHub Token。
- DSH 插件更新依赖其 `pluginManager` 服务与热更新能力；无 HMR 的 profile 可能要求重启 DSH。
