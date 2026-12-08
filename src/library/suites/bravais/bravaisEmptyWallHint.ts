import type { TFunction } from 'i18next';
import type { BravaisWallHint } from './bravaisSeamModels';

// src/library/suites/bravais/bravaisEmptyWallHint.ts
// 首页空墙上的说明（BravaisWallHint 画的背景字）写什么：本地页签还没导入文件夹时说这面墙会铺什么、从缝里哪个按钮开始。
// 按钮名取它们自己的文案（「⋯」里的「导入文件夹」），按钮改名说明跟着变。别的空墙（空歌单、过滤没有匹配、读取中）
// 不给说明，只在缝的状态行说。离线版没有在线页签，所以没有「连接在线平台」的说明。

/** 本地曲库空着（没有歌、也没导入过文件夹）时的说明；canImport 是缝的「⋯」里有没有「导入文件夹」。 */
export const localWallHint = (canImport: boolean, t: TFunction): BravaisWallHint => ({
    title: t('libraryBravaisHome.wallHint.localTitle'),
    body: canImport ? t('libraryBravaisHome.wallHint.localBody', { action: t('localMusic.importFolder') }) : undefined,
});
