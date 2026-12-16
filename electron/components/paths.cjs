'use strict';

const path = require('path');

// electron/components/paths.cjs
// 用户自备组件放在哪儿。只算路径，不碰磁盘——探测与校验在 catalog.cjs，写盘在 import/download。
//
// 位置是 <userData>/components/（应用自己的数据目录），模型放它的 models/ 子目录。这样分工的
// 原因是：卸载/清缓存不会碰到用户音乐目录，而「移除组件」也只需要删这一个目录里我们写进去的
// 那一份，不必去猜 resources/ 里什么是我们的、什么是安装包的。

/** Where an installed-by-the-user copy of every component lives. */
const componentsRoot = (userData) => path.join(userData, 'components');

/** The models directory inside it, which is what modelPaths.cjs is asked to read first. */
const componentsModelsDir = (userData) => path.join(componentsRoot(userData), 'models');

/** Where the native half of the speech runtime (sherpa's platform package) installs. */
const componentsRuntimeDir = (userData) => path.join(componentsRoot(userData), 'sherpa', 'node_modules');

/** The install root a spec asks for: models/ by default, the sherpa node_modules for a runtime component. */
const installRootFor = (spec, userData) => (spec?.place === 'node_modules'
    ? componentsRuntimeDir(userData)
    : componentsModelsDir(userData));

/**
 * The directories the analysis side searches, in order: the user's components, then a dev
 * checkout's data/components/models. Nothing else - the installer no longer ships any models, and
 * there is no resources/models fallback to keep (2026-12-09).
 */
const modelsDirs = ({ userData, bundledModelsDir }) => [
    componentsModelsDir(userData),
    bundledModelsDir,
].filter(Boolean);

module.exports = { componentsRoot, componentsModelsDir, componentsRuntimeDir, installRootFor, modelsDirs };
