const fs = require('node:fs/promises');
const path = require('node:path');

// build/afterPack.cjs

// electron-builder 的 Arch 枚举，按序号展开。刻意不 require('builder-util')：那只是
// electron-builder 的传递依赖，能解析到纯属 npm 扁平提升的副作用，依赖树一变就会在打包
// 末期才炸。这五个值是 electron-builder 的公开契约，比提升可靠。
const ARCH_NAMES = ['ia32', 'x64', 'armv7l', 'arm64', 'universal'];

const MNN_LIBRARY_FILE = 'folia_mnn.dll';

/**
 * 包里必须有分析模型的运行库（resources/mnn，build/buildMnnRuntime.mjs 在 beforePack 里编出来）。
 * 缺了它 worker.cjs 每个请求都只会回 null、渲染层退回估算器——功能整块失效却没有任何报错，
 * 所以在打包时就失败，而不是发出去再靠人发现。
 */
async function verifyBundledMnn(context) {
  if (context.electronPlatformName !== 'win32') return;
  const file = path.join(context.packager.getResourcesDir(context.appOutDir), 'mnn', MNN_LIBRARY_FILE);
  try {
    await fs.access(file);
  } catch {
    throw new Error(`[afterPack] ${file} is missing - the analysis models would not run in this package`);
  }
}

async function pathExists(candidate) {
  try {
    await fs.access(candidate);
    return true;
  } catch {
    return false;
  }
}

/*
 * electron-builder 拿 electronLanguages 里的字符串去比对盘上的文件名，不在连字符和下划线之间换算。
 * Windows 的 Chromium 语言包叫 locales/zh-CN.pak，所以 build.electronLanguages 写连字符。写错了
 * 对应目录会被当成没人要的语言删掉，Chromium 的 app.getLocale() 落回英文，「跟随系统」也就成了
 * 英文，而应用里没有任何报错。
 */
const BUNDLED_LOCALES = ['en-US', 'zh-CN', 'zh-TW', 'id'];

async function verifyBundledLocales(context) {
  if (context.electronPlatformName !== 'win32') return;
  const files = BUNDLED_LOCALES.map(locale => path.join(context.appOutDir, 'locales', `${locale}.pak`));
  const missing = [];
  for (const file of files) {
    if (!(await pathExists(file))) missing.push(file);
  }
  if (missing.length > 0) {
    throw new Error(`[afterPack] locales were pruned: ${missing.join(', ')} - "follow system" would fall back to English; check electronLanguages`);
  }
}

exports.verifyBundledLocales = verifyBundledLocales;

const LIBRESPOT_PREBUILDS_RELATIVE_PATH = path.join(
  'app.asar.unpacked',
  'node_modules',
  '@lox-audioserver',
  'node-librespot',
  'prebuilds',
);

// The Spotify playback component ships one native build per system, each in a folder named
// `<platform>-<arch>` with an optional suffix (`win32-x64-msvc`). Only the target's is kept.
async function pruneLibrespotBinaries(context) {
  const prebuildsDir = path.join(context.packager.getResourcesDir(context.appOutDir), LIBRESPOT_PREBUILDS_RELATIVE_PATH);
  if (!(await pathExists(prebuildsDir))) return;
  const targetArch = ARCH_NAMES[context.arch];
  if (!targetArch) {
    console.warn(`[afterPack] unknown Arch ordinal ${context.arch}, keeping every node-librespot build`);
    return;
  }
  const kept = (targetArch === 'universal' ? ['x64', 'arm64'] : [targetArch]).map(arch => `${context.electronPlatformName}-${arch}`);
  let left = 0;
  for (const entry of await fs.readdir(prebuildsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (kept.some(name => entry.name === name || entry.name.startsWith(`${name}-`))) left += 1;
    else await fs.rm(path.join(prebuildsDir, entry.name), { recursive: true, force: true });
  }
  if (left < kept.length) {
    console.warn(`[afterPack] node-librespot ships no build for ${kept.join(', ')} - Spotify cannot be played in this package`);
  }
}

exports.default = async (context) => {
  await verifyBundledLocales(context);
  await verifyBundledMnn(context);
  await pruneLibrespotBinaries(context);
  if (context.electronPlatformName === 'win32') {
    const { verifyWindowsCompanion } = require('../electron/appleMusic/windows/prepareBundle.cjs');
    await verifyWindowsCompanion(context.packager.getResourcesDir(context.appOutDir));
  }
};
