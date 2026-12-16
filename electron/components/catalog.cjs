'use strict';

const fs = require('fs');
const path = require('path');
const { checkFile, checkDirectory } = require('./verify.cjs');
const { readPackageVersion } = require('./sherpaShell.cjs');

// electron/components/catalog.cjs
// 组件目录：运行时该有哪些外部件、它们各自该在哪个目录、以及「在不在、对不对」。
//
// 清单只有一份：shared/modelManifest.json。构建期 modelFiles.mjs / fetchModels.mjs 读它，运行时
// 这里也读它——用户自备、应用下载、构建期打包三者核对的是同一组字节数与 sha256，不会出现
// 「下载器认为完好、加载器认为坏」这种各说各话。
//
// 读取顺序（2026-12-09 起）：<userData>/components/models → 开发期仓库 data/components/models。
// 打包版不再有 resources/models 这一层（本 fork 尚无用户，不必兼容老安装包）；开发期目录由
// main.cjs 的 getBundledModelsDirectory 折算成第二项。

/** 应用会用到、且可以用户自备的模型（manifest 的 name）。顺序即组件页顺序。 */
const COMPONENT_MODEL_NAMES = ['beat_this', 'htdemucs', 'align_en', 'align_zh', 'asr_sensevoice', 'asr_qwen3', 'sherpa_runtime'];

/** 开发期目录里的权重在状态里标 bundled（打包版没有随包权重，source 只可能是 components）。 */
const BUNDLED_MODEL_NAMES = ['beat_this', 'htdemucs'];

const MANIFEST_CANDIDATES = (appRoot, resourcesPath) => [
    path.join(resourcesPath || '', 'shared', 'modelManifest.json'),
    path.join(appRoot, 'shared', 'modelManifest.json'),
];

const readManifest = ({ appRoot, resourcesPath }) => {
    for (const candidate of MANIFEST_CANDIDATES(appRoot, resourcesPath)) {
        if (!candidate.startsWith(path.sep) && !/^[A-Za-z]:/.test(candidate)) continue;
        try {
            return { manifest: JSON.parse(fs.readFileSync(candidate, 'utf8')), file: candidate };
        } catch {
            // 下一处；打包漏了 shared/ 时上面的开发期路径也读不到，由调用方当成清单缺失。
        }
    }
    return { manifest: null, file: null };
};

const modelSpecByName = (manifest) => new Map((manifest?.models ?? []).map(model => [model.name, model]));

/** The shell that shipped with this app, whose version a runtime component's `requires` must match. */
const bundledShellVersion = () => {
    try {
        return readPackageVersion(path.dirname(require.resolve('sherpa-onnx-node/package.json')));
    } catch {
        return null;
    }
};

/** 这个模型该被放在哪个文件名 / 目录名下。 */
const placeOf = (spec) => (spec.kind === 'directory' ? spec.dir : spec.file);

/** 总字节数：单文件是 bytes，目录形是逐文件之和。 */
const totalBytes = (spec) => (spec.kind === 'directory'
    ? (spec.files ?? []).reduce((sum, file) => sum + (file.bytes ?? 0), 0)
    : spec.bytes ?? 0);

const componentFromSpec = (spec) => ({
    id: spec.name,
    kind: spec.kind === 'directory' ? 'directory' : 'file',
    place: placeOf(spec),
    bytes: totalBytes(spec),
    license: spec.license ?? '',
    upstream: spec.upstream ?? '',
    enables: spec.enables ?? '',
    archive: spec.archive ?? spec.file ?? '',
    urls: spec.urls ?? [],
});

/**
 * Cheap status: file exists with the listed size. `verify: true` hashes the bytes (used after an
 * import or a download, when "it is there" is not the same question as "it is the right bytes").
 */
const inspectModel = async (spec, dirs, options = {}) => {
    const place = placeOf(spec);
    const wantsShell = spec.requires?.['sherpa-onnx-node'];
    if (wantsShell) {
        const actual = options.shellVersion !== undefined ? options.shellVersion : bundledShellVersion();
        if (actual !== wantsShell) {
            return { status: 'mismatch', source: null, path: null, detail: { ok: false, reason: 'requires', expected: wantsShell, actual } };
        }
    }
    const order = spec.place === 'node_modules'
        ? ['runtime']
        : ['components', 'bundled', 'dev'];
    let firstFailure = null;
    for (const source of order) {
        const root = dirs[source];
        if (!root) continue;
        const target = path.join(root, place);
        const result = spec.kind === 'directory'
            ? await checkDirectory(target, spec.files ?? [], options)
            : await checkFile(target, spec, options);
        if (result.ok) return { status: 'ready', source, path: target, bytes: totalBytes(spec) };
        // 记住了「这儿有但不完整」，比只说 missing 更能解释问题（比如上次复制到一半）。
        if (firstFailure === null && result.reason !== 'missing') firstFailure = { source, path: target, detail: result };
    }
    return firstFailure
        ? { status: 'invalid', ...firstFailure }
        : { status: 'missing' };
};

/**
 * The whole component list for the settings page. One entry per model, with its status. `verify`
 * defaults to false so opening the page costs a few stats, not 240 MB of hashing.
 */
const listComponents = async ({ appRoot, resourcesPath, dirs, verify = false, shellVersion }) => {
    const { manifest, file } = readManifest({ appRoot, resourcesPath });
    if (!manifest) return { manifestFile: null, entries: [], missingManifest: true };
    const byName = modelSpecByName(manifest);
    const entries = [];
    for (const name of COMPONENT_MODEL_NAMES) {
        const spec = byName.get(name);
        if (!spec) continue;
        entries.push({ ...componentFromSpec(spec), ...(await inspectModel(spec, dirs, { verify, shellVersion })) });
    }
    return { manifestFile: file, bundledNames: BUNDLED_MODEL_NAMES, entries };
};

/** Full verification of one component, wherever it is. */
const verifyComponent = async ({ appRoot, resourcesPath, dirs, id, shellVersion }) => {
    const { manifest } = readManifest({ appRoot, resourcesPath });
    const spec = modelSpecByName(manifest).get(id);
    if (!spec) return { ok: false, reason: 'unknown-component' };
    return inspectModel(spec, dirs, { verify: true, shellVersion });
};

module.exports = {
    COMPONENT_MODEL_NAMES,
    BUNDLED_MODEL_NAMES,
    readManifest,
    modelSpecByName,
    bundledShellVersion,
    componentFromSpec,
    inspectModel,
    listComponents,
    verifyComponent,
};
