import React from 'react';
import ReactDOM from 'react-dom/client';
import './i18n/config';
import './index.css';
import './styles/searchBox.css';
import App from './App';
import { ErrorBoundary } from './components/system/ErrorBoundary';
import i18n from './i18n/config';
import AppSplashGate from './components/AppSplashGate';
import RemoteControlApp from './components/remote/RemoteControlApp';
import {
    deleteUnreferencedLocalCoverAssets,
    migrateLegacyLocalCoverAssetsInBackground,
} from './services/localCoverAssetService';
import { sweepOrphanArtifacts } from './services/artifactHousekeeping';
import { readLocalLibrary } from './services/db';
import { seedAffinityFromLibrary } from './services/taste/affinityStore';
import { ensureBuiltinPlaylists } from './services/builtinPlaylists';
import { normalizeSongRatings } from './services/songRating';
import { enqueueStartupIdleTask, startStartupIdleQueue } from './services/startupIdleQueue';
import { installLibrarySuiteChromeCommands } from './library/app/installLibrarySuiteChromeCommands';
import { installNativeDragGuard } from './utils/nativeDragGuard';
import { prewarmSavedVisualizer, prewarmVisualizersWhenIdle } from './components/visualizer/prewarmVisualizers';
import { isMainAppSurface, isRemoteControlSurface } from './utils/appSurface';
import { startupPageOf } from './stores/useStartupPageStore';
import { readStoredString, setStoredString } from './stores/storagePrimitives';
import { hideAppSplash } from './utils/appSplash';
// 副作用 import：store 在模块加载时就把 `<html data-reduce-motion>` 写好并保持同步。放在 bootstrap
// 而不是 App 里，是因为下面按 URL 挂的根不止 App —— 远程控制窗口的进度辉光也读这个属性。
import './stores/useMotionSettingsStore';

// C3：老封面迁移只完整跑一次，跑完记在 localStorage（登记在 dedicatus/storageKeys.mjs）。
const LEGACY_COVER_MIGRATION_DONE_KEY = 'folia_legacy_cover_migration_done_v1';
const legacyCoverMigrationDone = (): boolean => {
    return readStoredString(LEGACY_COVER_MIGRATION_DONE_KEY) === '1';
};
const markLegacyCoverMigrationDone = (): void => {
    // 存不下就算了：下次启动再查一遍，没老数据时空跑一趟。
    setStoredString(LEGACY_COVER_MIGRATION_DONE_KEY, '1');
};

// src/bootstrap.tsx
// Mounts the React app after index.tsx installs runtime-level browser shims.


// #394: with a selection on the page, native drag-and-drop would hijack slider gestures. Installed
// here, for every surface this bundle mounts, rather than inside App so the remote-control root is
// covered too and App.tsx does not grow. See utils/nativeDragGuard.ts.
installNativeDragGuard();

const rootElement = document.getElementById('root');
if (!rootElement) {
    throw new Error('Could not find root element to mount to');
}

const root = ReactDOM.createRoot(rootElement);
const isRemoteControl = isRemoteControlSurface;
const isMainApp = isMainAppSurface;

const FirstScreenMounted: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    React.useEffect(() => {
        prewarmVisualizersWhenIdle();
    }, []);
    return <>{children}</>;
};

// 最后一道保险：App 自己抛错时至少给一句人话和一个重新加载，而不是整片黑。
// 包在 <AppSplashGate> 外面，因为出错的来源可能就在 gate 里。
const AppCrashFallback: React.FC = () => {
    // 崩溃兜底也要把首屏遮罩拿掉，别让遮罩盖住错误页（gate 的 effect 此时不会运行）。
    React.useEffect(() => {
        hideAppSplash();
    }, []);
    return (
        <div
            style={{
                position: 'fixed', inset: 0, display: 'flex', flexDirection: 'column',
                alignItems: 'center', justifyContent: 'center', gap: 18, padding: 32,
                background: '#12101a', color: '#f2eefc', textAlign: 'center',
                fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
            }}
        >
            <p style={{ margin: 0, fontSize: 16, opacity: 0.86 }}>{i18n.t('crash.appCrashed')}</p>
            <button
                type="button"
                onClick={() => window.location.reload()}
                style={{
                    padding: '8px 18px', borderRadius: 999, border: '1px solid rgba(255,255,255,.28)',
                    background: 'rgba(255,255,255,.08)', color: 'inherit', fontSize: 14, cursor: 'pointer',
                }}
            >
                {i18n.t('crash.reload')}
            </button>
        </div>
    );
};

/** 内置播放列表 / 收藏改名的落点：首屏之后 3 s，新装用户不用盯着空书墙。 */
const BUILTIN_PLAYLISTS_DELAY_MS = 3_000;

const renderApp = () => root.render(
    // dev 下 StrictMode 会把整棵树双次渲染：换层那一跳在 dev 里约 350ms，production 只有 31ms，
    // 91% 是这个放大。生产构建里 StrictMode 本来就不产生任何运行时开销，所以这里去掉它只影响开发观感。
    <ErrorBoundary label="app" fallback={<AppCrashFallback />}>
        <AppSplashGate>
            {isRemoteControl
                ? <RemoteControlApp />
                : <FirstScreenMounted><App /></FirstScreenMounted>}
        </AppSplashGate>
    </ErrorBoundary>
);

// Library suites declare their chrome actions in their manifests; the palette cannot import the
// registry, so the commands are put into its list here, before anything renders (main window only,
// like the mod commands below). A clashing execute shortcut throws here, at startup.
if (isMainApp) installLibrarySuiteChromeCommands();

// 保存的歌词样式可以趁首屏加载遮罩还在时先准备（雾笺在后台编着色器，见 visualizer/prewarmVisualizers.ts）。
// 不等它，和下面的 mod 加载一起跑；别的启动慢的样式等首屏出来、页面空闲时再准备（FirstScreenMounted）。
if (isMainApp) prewarmSavedVisualizer();

// Covers written by older builds may still sit in IndexedDB as Blobs; move them into the Electron
// store in the background, as startup did through the removed Web cover runtime.
if (isMainApp) {
    // C3：迁移真的跑完一次就记标记，以后的启动不必再排这趟活。
    if (!legacyCoverMigrationDone()) {
        enqueueStartupIdleTask('legacy cover migration', async () => {
            const completed = await migrateLegacyLocalCoverAssetsInBackground();
            if (completed) markLegacyCoverMigrationDone();
        });
    }
}

// 没有歌再引用的封面（删歌、删目录、重扫换过的老封面）会一直躺在 `local-cover-assets/` 里。
// 这一趟要遍历整张 `local_music`：排进启动空闲队列，首屏和书墙首帧都不和它抢主线程。
if (isMainApp) {
    enqueueStartupIdleTask('orphan artifact sweep', async () => {
        // C3：引用集合直接用已读在内存里的曲库摘要行，不再为了这一趟重建整张 `local_music`。
        const library = await readLocalLibrary();
        try {
            const result = await sweepOrphanArtifacts(undefined, deleteUnreferencedLocalCoverAssets, library.ok ? library.songs : undefined);
            if (result.removed > 0) {
                console.log(`[Storage] swept ${result.removed} of ${result.orphans} orphan artifacts`);
            }
        } catch (error: unknown) {
            console.warn('[Storage] orphan sweep failed', error);
        }
    });
}

// 曲库里的播放次数在喜爱度引擎之前就积着，拿它们播一次种，免得升级后每首歌都从 50 分重新开始。
// 只跑一次（标记写在库里），总开关关着时直接返回；失败只留一行日志，绝不挡启动。
if (isMainApp) {
    enqueueStartupIdleTask('affinity seed', () => seedAffinityFromLibrary()
        .then(seeded => {
            if (seeded > 0) console.log(`[Taste] seeded ${seeded} affinity rows from the library`);
        })
        .catch((error: unknown) => console.warn('[Taste] seeding the affinity rows failed', error)));
}

// B1：启动页选了探索 / 队列墙时第一帧就进 Lattice，先发起 chunk 下载，别等渲染到 Suspense 才去取。
const startupPage = startupPageOf();
if (isMainApp && (startupPage === 'explore' || startupPage === 'queue')) {
    void import('./components/app/lattice/Lattice').catch(() => undefined);
}

renderApp();

// 内置播放列表很便宜，但新装的用户第一眼看到的是空书墙：不等 30 s 的空闲队列，首屏后 3 s 就布。
// 只跑一次（标记写在本地存储）：被删掉的分组不会在下次启动又长回来。
if (isMainApp) {
    window.setTimeout(() => {
        ensureBuiltinPlaylists(key => i18n.t(key))
            .then(() => normalizeSongRatings({ once: true }))
            .catch((error: unknown) => console.warn('[Playlists] seeding the built-in playlists failed', error));
    }, BUILTIN_PLAYLISTS_DELAY_MS);
    startStartupIdleQueue();
}
