#!/usr/bin/env node
/**
 * 更新仓库根目录的 DSH 插件索引 index.json（用于 DSH Plugins → Discover 安装与升级）。
 *
 * 用法：node scripts/update-index.mjs
 * 读取 packages/office-info-tools/package.json 的版本，以及 GITHUB_SHA / GITHUB_REF_NAME
 * （本地运行时退回 git HEAD 与 v<version>）。重复运行同一版本是幂等的。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageDir = path.join(root, 'packages', 'office-info-tools');
const packageJson = JSON.parse(readFileSync(path.join(packageDir, 'package.json'), 'utf8'));
const version = String(packageJson.version);
const repoUrl = String(packageJson.repository?.url ?? 'https://github.com/feiyan07/dsh-plugins.git').replace(/\.git$/, '').replace(/\/+$/, '');
const packagePath = packageJson.repository?.directory ?? 'packages/office-info-tools';
const indexPath = path.join(root, 'index.json');

function git(args) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch {
    return '';
  }
}

const rawCommit = String(process.env.GITHUB_SHA ?? '').trim() || git(['rev-parse', 'HEAD']);
const commit = rawCommit === '' ? '' : (git(['rev-parse', `${rawCommit}^{commit}`]) || rawCommit);
if (!/^[0-9a-f]{40}$/i.test(commit)) {
  console.error('[index] 需要 40 位 commit SHA（设置 GITHUB_SHA 或运行于 Git 仓库中）');
  process.exit(1);
}
const tag = String(process.env.GITHUB_REF_NAME ?? '').trim() || `v${version}`;
const commitSeconds = Number(git(['show', '-s', '--format=%ct', commit]));
const publishTimestamp = Number.isFinite(commitSeconds) && commitSeconds > 0 ? commitSeconds : Math.floor(Date.now() / 1000);

const localeEn = JSON.parse(readFileSync(path.join(packageDir, 'locale', 'en.json'), 'utf8'));
const localeZh = JSON.parse(readFileSync(path.join(packageDir, 'locale', 'zh.json'), 'utf8'));
const title = { en: localeEn?.meta?.title || packageJson.name, zh: localeZh?.meta?.title || packageJson.name };
const description = { en: localeEn?.meta?.description || packageJson.description || '', zh: localeZh?.meta?.description || packageJson.description || '' };

let index = null;
if (existsSync(indexPath)) {
  try {
    index = JSON.parse(readFileSync(indexPath, 'utf8'));
  } catch (error) {
    console.error(`[index] 无法解析现有 index.json：${error?.message ?? error}`);
    process.exit(1);
  }
}
if (index === null || typeof index !== 'object' || Array.isArray(index)) {
  index = {
    format: 1,
    title: { en: 'feiyan07 DSH plugins', zh: 'feiyan07 的 DSH 插件' },
    description: {
      en: 'DSH plugins maintained by feiyan07. The first plugin is Office Info Tools (Office Inbox workbench).',
      zh: 'feiyan07 维护的 DeepSeek Harness 插件；当前包含办公看板（Office Info Tools）。',
    },
    plugins: [],
  };
}
if (!Array.isArray(index.plugins)) index.plugins = [];

const newVersion = {
  version,
  publishTimestamp,
  source: { type: 'git', url: repoUrl, commit: commit.toLowerCase(), path: packagePath },
};

const { compareSemver } = await import(pathToFileURL(path.join(packageDir, 'src', 'lib', 'update.js')).href);
const existing = index.plugins.find((plugin) => plugin?.name === packageJson.name);
const basePlugin = existing && typeof existing === 'object'
  ? existing
  : {
    name: packageJson.name,
    title,
    description,
    icon: 'icons/office-info-tools.svg',
    author: 'feiyan07',
    homepage: `${repoUrl}/tree/main/${packagePath}#readme`,
    repository: { url: repoUrl, directory: packagePath },
    versions: [],
  };
basePlugin.title = title;
basePlugin.description = description;
basePlugin.icon = basePlugin.icon || 'icons/office-info-tools.svg';
basePlugin.author = basePlugin.author || 'feiyan07';
basePlugin.homepage = basePlugin.homepage || `${repoUrl}/tree/main/${packagePath}#readme`;
basePlugin.repository = { url: repoUrl, directory: packagePath };
basePlugin.versions = Array.isArray(basePlugin.versions) ? basePlugin.versions.filter((item) => item?.version !== version) : [];
basePlugin.versions.push(newVersion);
basePlugin.versions.sort((a, b) => {
  const result = compareSemver(a?.version, b?.version);
  return result === null ? 0 : -result;
});

if (existing) {
  index.plugins[index.plugins.indexOf(existing)] = basePlugin;
} else {
  index.plugins.push(basePlugin);
}
writeFileSync(indexPath, JSON.stringify(index, null, 2) + '\n');
console.log(`[index] ${packageJson.name}@${version} → ${path.relative(root, indexPath)}（commit=${commit.slice(0, 12)}…, tag=${tag}）`);
