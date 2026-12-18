#!/usr/bin/env node
/**
 * 为一个插件构建 GitHub Release 产物（支持多插件 monorepo）。
 *
 * 用法：
 *   node scripts/release.mjs --plugin <plugin-id>
 *
 * 约定：
 * - 插件目录：plugins/<plugin-id>/
 * - 发布 tag：<plugin-id>-v<version>（GITHUB_REF_NAME）
 * - 产物目录：dist/<plugin-id>/
 * - 在线升级清单：updates/<plugin-id>.json（由 release workflow 提交到 main）
 *
 * 脚本只读取/打包，不创建 GitHub Release，也不修改凭据。
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function fail(message) {
  console.error(`\n[release] 失败：${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  let pluginId = '';
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--plugin') { pluginId = String(argv[i + 1] ?? '').trim(); i += 1; }
    else if (argv[i] === '--help' || argv[i] === '-h') {
      console.log('用法：node scripts/release.mjs --plugin <plugin-id>');
      process.exit(0);
    }
  }
  return { pluginId };
}

const { pluginId } = parseArgs(process.argv.slice(2));
if (!/^[a-z0-9][a-z0-9._-]*$/.test(pluginId)) {
  fail('请通过 --plugin 指定合法插件目录名（小写字母/数字/.-_），例如 --plugin office-info-tools');
}

const packageDir = path.join(root, 'plugins', pluginId);
const packageJsonPath = path.join(packageDir, 'package.json');
if (!existsSync(packageJsonPath)) fail(`找不到插件包：${path.relative(root, packageJsonPath)}`);
const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
const version = String(packageJson.version ?? '');
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) fail(`package.json 的 version 不合法：${version}`);
const packagePath = `plugins/${pluginId}`;
if (packageJson.repository?.directory !== packagePath) {
  fail(`package.json repository.directory 应为 ${packagePath}（当前 ${String(packageJson.repository?.directory)}）`);
}
const repositoryUrl = String(packageJson.repository?.url ?? '').replace(/\.git$/, '').replace(/\/+$/, '');
if (!/^https:\/\/[^/]+\/[^/]+\/[^/]+$/.test(repositoryUrl)) fail(`package.json repository.url 不合法：${repositoryUrl}`);

function runGit(args) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch {
    return '';
  }
}

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

/* 1. 标签与版本一致性 */
const refName = String(process.env.GITHUB_REF_NAME ?? '').trim();
const expectedTag = `${pluginId}-v${version}`;
if (refName !== '' && refName !== expectedTag) {
  fail(`tag ${refName} 与 package.json 版本不一致（应为 ${expectedTag}）`);
}
const tag = refName !== '' ? refName : expectedTag;

/* 2. 校验默认配置、patch、README、CHANGELOG */
const packageReadme = path.join(packageDir, 'README.md');
if (!existsSync(packageReadme)) fail(`缺少 ${path.relative(root, packageReadme)}`);
const patchFile = path.join(packageDir, 'cordis.patch.yml');
if (!existsSync(patchFile)) fail(`缺少 ${path.relative(root, patchFile)}`);
const patchText = readFileSync(patchFile, 'utf8');
if (!/config:\s*\{\s*\}/.test(patchText)) fail('cordis.patch.yml 的 config 应为空对象 {}（凭据/配置由用户运行时提供）');
if (/^\s*(apiKey|password|token|accessKey|secretKey)\s*:\s*['"]?[^'"#\s]/m.test(patchText.replace(/^\s*#.*$/gm, ''))) {
  fail('cordis.patch.yml 非注释部分疑似包含凭据字段');
}

const indexEntry = await import(pathToFileURL(path.join(packageDir, 'index.js')).href);
const defaults = indexEntry.DEFAULT_CONFIG;
if (defaults !== null && typeof defaults === 'object') {
  const sensitiveKey = /^(?:api[_-]?key|access[_-]?key|secret[_-]?key|password|passwd|token|token[_-]?file|username|project[_-]?name|secret)$/i;
  const walk = (value, prefix) => {
    if (value === null || value === undefined) return;
    if (Array.isArray(value)) { value.forEach((item, i) => walk(item, `${prefix}[${i}]`)); return; }
    if (typeof value !== 'object') return;
    for (const [key, item] of Object.entries(value)) {
      if (sensitiveKey.test(key) && typeof item === 'string' && item.trim() !== '') {
        fail(`DEFAULT_CONFIG.${prefix}${prefix === '' ? '' : '.'}${key} 不应包含非空值`);
      }
      walk(item, prefix === '' ? key : `${prefix}.${key}`);
    }
  };
  walk(defaults, '');
}

const changelogFile = path.join(packageDir, 'CHANGELOG.md');
let changelog = '';
try { changelog = readFileSync(changelogFile, 'utf8'); } catch { /* optional */ }
function changelogSection(text, wanted) {
  const lines = String(text).split(/\r?\n/);
  let start = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const match = /^##\s+\[?v?([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?)\]?/.exec(lines[i]);
    if (match !== null && match[1] === wanted) { start = i + 1; break; }
  }
  if (start === -1) return '';
  const body = [];
  for (let i = start; i < lines.length; i += 1) {
    if (/^##\s+/.test(lines[i])) break;
    body.push(lines[i]);
  }
  return body.join('\n').trim();
}

/* 3. 复制运行时文件（排除测试、内部脚本/文档、缓存等） */
const pluginDistRoot = path.join(root, 'dist', pluginId);
const artifactBase = pluginId;
const folderName = `${artifactBase}-${version}`;
const pkgDir = path.join(pluginDistRoot, folderName);
const tarPath = path.join(pluginDistRoot, `${artifactBase}-${version}.tar.gz`);
const zipPath = path.join(pluginDistRoot, `${artifactBase}-${version}.zip`);
const manifestPath = path.join(pluginDistRoot, `${artifactBase}-${version}.manifest.json`);
const updatePath = path.join(pluginDistRoot, 'update.json');
const sumsPath = path.join(pluginDistRoot, 'SHA256SUMS');

const EXCLUDED_NAMES = new Set([
  '.git', '.github', 'node_modules', 'test', 'tests', 'scripts', 'docs', 'dist', 'coverage',
  '.changeset', '.DS_Store', 'Thumbs.db', 'CHANGELOG.md', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock',
]);
const EXCLUDED_PATTERNS = [/^\.env(?:\.|$)/i, /^credentials?\./i, /\.local\./i, /^\.npmrc$/i];
function excluded(name) {
  return EXCLUDED_NAMES.has(name) || EXCLUDED_PATTERNS.some((pattern) => pattern.test(name)) || name.startsWith('.');
}

function copyRuntime(srcDir, destDir) {
  mkdirSync(destDir, { recursive: true });
  for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
    if (excluded(entry.name)) continue;
    const src = path.join(srcDir, entry.name);
    const dest = path.join(destDir, entry.name);
    if (entry.isDirectory()) copyRuntime(src, dest);
    else if (entry.isFile()) cpSync(src, dest);
  }
}

rmSync(pluginDistRoot, { recursive: true, force: true });
mkdirSync(pluginDistRoot, { recursive: true });
copyRuntime(packageDir, pkgDir);

function listFiles(dir, base = '') {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = base === '' ? entry.name : `${base}/${entry.name}`;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(abs, rel));
    else if (entry.isFile()) out.push({ rel, abs });
  }
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}
const packedFiles = listFiles(pkgDir);
const relPaths = packedFiles.map((file) => file.rel);
for (const required of ['README.md', 'index.js', 'package.json', 'cordis.patch.yml']) {
  if (!relPaths.includes(required)) fail(`包内缺少 ${required}`);
}
if (!packageJson.dsh?.bundle) fail('package.json 缺少 dsh.bundle 声明');

const textExt = new Set(['.js', '.mjs', '.cjs', '.json', '.yml', '.yaml', '.md', '.svg', '.txt', '.html', '.css']);
const secretPatterns = [/github_pat_[A-Za-z0-9_]+/g, /ghp_[A-Za-z0-9]{20,}/g, /-----BEGIN [A-Z ]*PRIVATE KEY-----/g];
for (const file of packedFiles) {
  if (!textExt.has(path.extname(file.rel))) continue;
  const text = readFileSync(file.abs, 'utf8');
  for (const pattern of secretPatterns) {
    if (pattern.test(text)) fail(`包内 ${file.rel} 命中疑似凭据模式`);
  }
}

/* 4. 归档与清单 */
const manifestFiles = packedFiles.map((file) => {
  const stat = statSync(file.abs);
  return { path: file.rel, bytes: stat.size, sha256: sha256(file.abs) };
});
execFileSync('tar', ['-czf', tarPath, '-C', pluginDistRoot, folderName]);
execFileSync('zip', ['-qr', zipPath, folderName], { cwd: pluginDistRoot });
const archives = [tarPath, zipPath].map((file) => {
  const stat = statSync(file);
  return { file: path.basename(file), bytes: stat.size, sha256: sha256(file) };
});
const manifest = {
  name: packageJson.name,
  version,
  generatedAt: new Date().toISOString(),
  packageDir: folderName,
  files: manifestFiles,
  archives,
};
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

/* 5. 在线升级清单 update.json */
const rawCommit = String(process.env.GITHUB_SHA ?? '').trim() || runGit(['rev-parse', 'HEAD']);
const commit = rawCommit === '' ? '' : (runGit(['rev-parse', `${rawCommit}^{commit}`]) || rawCommit);
if (!/^[0-9a-f]{40}$/i.test(commit)) fail('无法确定 40 位 Git commit SHA（设置 GITHUB_SHA 或运行于 Git 仓库中）');
const notes = (String(process.env.RELEASE_NOTES ?? '').trim() || changelogSection(changelog, version)).slice(0, 4000);
const update = {
  schema: 1,
  name: packageJson.name,
  version,
  tag,
  commit: commit.toLowerCase(),
  path: packagePath,
  repository: repositoryUrl,
  publishedAt: new Date().toISOString(),
  notes,
};
writeFileSync(updatePath, JSON.stringify(update, null, 2) + '\n');

const sums = [
  ...archives.map((item) => `${item.sha256}  ${item.file}`),
  `${sha256(manifestPath)}  ${path.basename(manifestPath)}`,
  `${sha256(updatePath)}  ${path.basename(updatePath)}`,
].join('\n') + '\n';
writeFileSync(sumsPath, sums);

console.log(`[release] ${pluginId} / ${packageJson.name}@${version}`);
console.log(`[release] tag：${tag}`);
console.log(`[release] 目录：${path.relative(root, pkgDir)}（${packedFiles.length} 个文件）`);
for (const item of archives) {
  console.log(`[release] 归档：${item.file}（${item.bytes} bytes） sha256=${item.sha256}`);
}
console.log(`[release] 更新清单：${path.relative(root, updatePath)}（commit=${update.commit.slice(0, 12)}…, path=${packagePath}）`);
console.log('[release] 凭据扫描：通过');
