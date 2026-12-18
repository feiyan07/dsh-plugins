#!/usr/bin/env node
/**
 * 更新 DSH 插件索引 index.json（用于 Plugins → Discover 安装/升级）。
 * 支持多插件：每次只更新一个插件，其他插件条目保持不变。
 *
 * 用法：
 *   node scripts/update-index.mjs --plugin <plugin-id> [--version <x.y.z>] [--commit <sha>]
 *
 * 约定：
 * - 插件目录：plugins/<plugin-id>/
 * - 发布 tag：<plugin-id>-v<version>
 * - 版本源：Git 仓库 + 固定 commit + path
 * - 版本记录只保留当前插件目录（path）下的版本；目录变更后旧路径版本不再列出。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function fail(message) {
  console.error(`[index] 失败：${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--plugin' || arg === '--version' || arg === '--commit') {
      out[arg.slice(2)] = String(argv[i + 1] ?? '').trim();
      i += 1;
    } else if (arg === '--help' || arg === '-h') {
      console.log('用法：node scripts/update-index.mjs --plugin <plugin-id> [--version <x.y.z>] [--commit <sha>]');
      process.exit(0);
    }
  }
  return out;
}

function git(args) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch {
    return '';
  }
}

function compareVersions(a, b) {
  const parse = (value) => {
    const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(String(value ?? ''));
    if (match === null) return null;
    return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), pre: match[4] ?? '' };
  };
  const left = parse(a);
  const right = parse(b);
  if (left === null && right === null) return 0;
  if (left === null) return -1;
  if (right === null) return 1;
  for (const key of ['major', 'minor', 'patch']) {
    if (left[key] !== right[key]) return left[key] > right[key] ? 1 : -1;
  }
  if (left.pre === right.pre) return 0;
  if (left.pre === '') return 1;
  if (right.pre === '') return -1;
  return left.pre > right.pre ? 1 : -1;
}

const args = parseArgs(process.argv.slice(2));
const pluginId = args.plugin || '';
if (!/^[a-z0-9][a-z0-9._-]*$/.test(pluginId)) {
  fail('请通过 --plugin 指定合法插件目录名（小写字母/数字/.-_），例如 --plugin office-info-tools');
}
const packageDir = path.join(root, 'plugins', pluginId);
const packageJsonPath = path.join(packageDir, 'package.json');
if (!existsSync(packageJsonPath)) fail(`找不到插件包：${path.relative(root, packageJsonPath)}`);
const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
const version = args.version || String(process.env.RELEASE_VERSION ?? '').trim() || String(packageJson.version ?? '');
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) fail(`version 不合法：${version}`);
const packagePath = packageJson.repository?.directory ?? `plugins/${pluginId}`;
if (packagePath !== `plugins/${pluginId}`) fail(`package.json repository.directory 应为 plugins/${pluginId}（当前 ${packagePath}）`);
const repoUrl = String(packageJson.repository?.url ?? '').replace(/\.git$/, '').replace(/\/+$/, '');
if (!/^https:\/\/[^/]+\/[^/]+\/[^/]+$/.test(repoUrl)) fail(`repository.url 不合法：${repoUrl}`);

const expectedTag = `${pluginId}-v${version}`;
const tag = String(process.env.GITHUB_REF_NAME ?? '').trim() || expectedTag;
if (tag !== expectedTag) fail(`tag ${tag} 与 ${expectedTag} 不一致`);

const rawCommit = args.commit || String(process.env.GITHUB_SHA ?? '').trim() || git(['rev-parse', 'HEAD']);
const commit = rawCommit === '' ? '' : (git(['rev-parse', `${rawCommit}^{commit}`]) || rawCommit);
if (!/^[0-9a-f]{40}$/i.test(commit)) fail('需要 40 位 commit SHA（设置 GITHUB_SHA 或运行于 Git 仓库中）');
const commitSeconds = Number(git(['show', '-s', '--format=%ct', commit]));
const publishTimestamp = Number.isFinite(commitSeconds) && commitSeconds > 0 ? commitSeconds : Math.floor(Date.now() / 1000);

const indexPath = path.join(root, 'index.json');
const locale = (language) => {
  try { return JSON.parse(readFileSync(path.join(packageDir, 'locale', `${language}.json`), 'utf8')); }
  catch { return {}; }
};
const localeEn = locale('en');
const localeZh = locale('zh');
const title = {
  en: localeEn?.meta?.title || packageJson.name,
  zh: localeZh?.meta?.title || packageJson.name,
};
const description = {
  en: localeEn?.meta?.description || packageJson.description || '',
  zh: localeZh?.meta?.description || packageJson.description || '',
};
const owner = /^https:\/\/[^/]+\/([^/]+)\//.exec(`${repoUrl}/`)?.[1] ?? '';
const iconRel = `icons/${pluginId}.svg`;
const icon = existsSync(path.join(root, iconRel)) ? iconRel : undefined;
const repository = { url: repoUrl, directory: packagePath };
const homepage = `${repoUrl}/tree/main/${packagePath}#readme`;

let index;
if (existsSync(indexPath)) {
  try { index = JSON.parse(readFileSync(indexPath, 'utf8')); }
  catch (error) { fail(`无法解析现有 index.json：${error?.message ?? error}`); }
} else {
  index = null;
}
if (index === null || typeof index !== 'object' || Array.isArray(index)) {
  index = { format: 1, title: { en: 'DSH plugins', zh: 'DSH 插件' }, description: { en: '', zh: '' }, plugins: [] };
}
if (!Array.isArray(index.plugins)) index.plugins = [];

const newVersion = {
  version,
  publishTimestamp,
  source: { type: 'git', url: repoUrl, commit: commit.toLowerCase(), path: packagePath },
};
const existingIndex = index.plugins.findIndex((plugin) => plugin?.name === packageJson.name);
const previous = existingIndex === -1 ? null : index.plugins[existingIndex];
const pluginEntry = {
  name: packageJson.name,
  title,
  description,
  ...(icon === undefined ? {} : { icon }),
  ...(owner === '' ? {} : { author: owner }),
  homepage,
  repository,
  versions: [],
};
if (previous !== null) {
  if (previous.icon !== undefined && previous.icon !== '') pluginEntry.icon = previous.icon;
  if (previous.author !== undefined) pluginEntry.author = previous.author;
  if (Array.isArray(previous.versions)) {
    pluginEntry.versions = previous.versions.filter((item) => {
      if (!item || item.version === version) return false;
      // 只保留当前插件目录下的历史版本；目录迁移后旧版本不再进入索引。
      return item.source?.path === packagePath;
    });
  }
}
if (pluginEntry.icon === undefined) delete pluginEntry.icon;
if (pluginEntry.author === undefined) delete pluginEntry.author;
pluginEntry.versions.push(newVersion);
pluginEntry.versions.sort((a, b) => -compareVersions(a.version, b.version));
if (existingIndex === -1) index.plugins.push(pluginEntry);
else index.plugins[existingIndex] = pluginEntry;

writeFileSync(indexPath, JSON.stringify(index, null, 2) + '\n');
console.log(`[index] ${packageJson.name}@${version} → ${path.relative(root, indexPath)}（commit=${commit.slice(0, 12)}…, path=${packagePath}, tag=${tag}）`);
