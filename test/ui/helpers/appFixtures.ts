import { type Page } from '@playwright/test';
import { APP_VERSION, GUIDE_VERSION_STORAGE_KEY, waitForAppMounted } from '../../helpers/appState';
import { MOTION_SURFACE_IDS } from '../../../src/stores/useMotionSettingsStore';

// test/ui/helpers/appFixtures.ts
// 本地播放器的启动语料：一份能导入的文件夹、一份最小的 Electron 桥、统一的打开流程。
// 离线版只剩本地曲库，不再有 Netease / Navidrome 的桩，也不再种在线页签。

export const svgDataUrl = (label: string, background: string, foreground = '#ffffff') =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600">
      <rect width="600" height="600" fill="${background}" rx="48"/>
      <text x="50%" y="50%" fill="${foreground}" font-size="56" font-family="Arial, sans-serif" text-anchor="middle" dominant-baseline="middle">${label}</text>
    </svg>`
  )}`;

export const localImportFixture = {
  rootName: 'Fixture Library',
  entries: [
    {
      kind: 'file',
      name: 'Test Artist - Midnight Train.mp3',
      type: 'audio/mpeg',
      content: 'fake-audio-data',
      lastModified: 1710000000000,
    },
    {
      kind: 'file',
      name: 'Test Artist - Midnight Train.lrc',
      type: 'text/plain',
      content: '[00:00.00]Midnight Train\n[00:12.00]Leaves the station',
      lastModified: 1710000000000,
    },
    {
      kind: 'file',
      name: 'cover.jpg',
      type: 'image/jpeg',
      content: 'fixture-cover',
      lastModified: 1710000000000,
    },
  ],
};

export async function installBaseState(
  page: Page,
  options: {
    localImportFixture?: typeof localImportFixture;
    preserveNativeMediaQueries?: boolean;
  } = {},
) {
  await page.addInitScript((payload: {
    localImportFixture?: typeof localImportFixture;
    appVersion: string;
    guideVersionStorageKey: string;
    motionSurfaces: string[];
    preserveNativeMediaQueries: boolean;
  }) => {
    const createMatchMediaResult = (query: string) => ({
      matches: query.includes('light'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    });

    if (!payload.preserveNativeMediaQueries) {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        value: (query: string) => createMatchMediaResult(query),
      });
    }

    Object.defineProperty(navigator, 'language', {
      configurable: true,
      value: 'en-US',
    });
    Object.defineProperty(navigator, 'languages', {
      configurable: true,
      value: ['en-US', 'en'],
    });

    localStorage.clear();
    localStorage.setItem('folia_app_language', 'en');
    localStorage.setItem('default_theme_daylight', 'true');
    localStorage.setItem('static_mode', 'true');
    // 动效不再跟随系统偏好（issue #370），所以 emulateMedia({ reducedMotion: 'reduce' }) 自己
    // 已经冻结不了任何东西了。截图基线要的是静止画面，得把每个动效面显式降级 —— 清单直接取自
    // MOTION_SURFACE_IDS，新增一面（例如歌单展开转场）不必再回来改这里。
    for (const surface of payload.motionSurfaces) {
      localStorage.setItem(`reduce_motion_${surface}`, 'true');
    }
    localStorage.setItem('last_app_view', 'home');
    localStorage.setItem('last_home_view_tab', 'local');
    // 必须写当前版本：写死旧版本会让用户指引弹窗自动弹出并盖住整页，后续点击全部被拦截
    localStorage.setItem(payload.guideVersionStorageKey, payload.appVersion);
    // 「资料库界面」那一页每个安装都要问一次、不看版本（2026-10-10），不种就会在每条用例开头弹出来。
    localStorage.setItem('library_suite_prompt_seen', 'true');

    Object.defineProperty(window, 'electron', {
      configurable: true,
      value: {
        getAudioCacheUsage: async () => 0,
        clearAudioCache: async () => {},
        getAudioCacheStats: async () => ({ size: 0, count: 0 }),
        isWindowMaximized: async () => false,
        // WindowControls 一挂载就订阅全屏变化并查询一次；桩里缺了它们，整个应用在首屏就抛错。
        isWindowFullscreen: async () => false,
        onWindowFullscreenChanged: () => () => {},
        // AppShell 一挂载就问窗口带不带系统红绿灯。
        hasNativeTrafficLights: async () => false,
        // useElectronWindowChrome 一挂载就把解锁热区的位置与视口宽度报给主进程（titlebarSide 那条 effect），
        // 这个调用没有 ?. 保护，桩里缺了它整个 App 会在首屏抛错、React 根被卸载（页面只剩空 #root）。
        setMainWindowClickThroughUnlockHover: () => {},
        setMainWindowClickThroughEnabled: () => {},
        // AppShell 的另一条挂载期副作用，同样没有 ?. 保护方法本身。
        setTrafficLightsVisible: () => {},
        // SettingsModal 一打开就把这两条塞进 Promise.allSettled([...])：参数先求值，桩里缺任何一个
        // 都会在 effect 里同步抛错、把整棵 React 树卸载（设置窗打不开，页面只剩空 #root）。
        getSettings: async () => ({}),
        getCacheDirectory: async () => ({ path: '', isDefault: true }),
      },
    });

    window.alert = () => {};

    if (!payload.localImportFixture) {
      return;
    }

    // 这段函数由 Playwright 的 Babel 编译后原样送进浏览器。`#private` 字段会被改写成调用
    // `_classPrivateFieldInitSpec` 等辅助函数，而浏览器里没有它们，构造时直接 ReferenceError。
    // 所以这里只能用 TS 的 `private`（编译期擦除）。
    class MockAudio extends EventTarget {
      duration = 126;
      private srcValue = '';

      set src(value: string) {
        this.srcValue = value;
        void this.srcValue;
        setTimeout(() => {
          this.dispatchEvent(new Event('loadedmetadata'));
        }, 0);
      }

      get src() {
        return this.srcValue;
      }
    }

    const OriginalWorker = window.Worker;
    class MockWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: ((event: Event) => void) | null = null;
      private readonly url: string;

      constructor(url: string | URL) {
        this.url = String(url);

        if (!this.url.includes('metadataParser.worker')) {
          return new OriginalWorker(url as string, { type: 'module' }) as unknown as MockWorker;
        }
      }

      postMessage(message: { type: string; requestId: string; file?: File; cover?: Blob; }) {
        if (!this.url.includes('metadataParser.worker')) {
          return;
        }

        if (message.type === 'hash-cover' && message.cover) {
          setTimeout(() => {
            this.onmessage?.({
              data: {
                type: 'result',
                requestId: message.requestId,
                data: {
                  cover: message.cover,
                  coverAssetId: `sha256:${'f'.repeat(64)}`,
                },
              },
            } as MessageEvent);
          }, 0);
          return;
        }

        if (message.type !== 'parse-metadata' || !message.file) {
          return;
        }

        const baseName = message.file.name.replace(/\.[^.]+$/, '');
        const [artist = 'Fixture Artist', title = baseName] = baseName.split(' - ');
        const response = {
          type: 'result',
          requestId: message.requestId,
          data: {
            title,
            artist,
            album: 'Fixture Album',
            duration: 126000,
          },
        };

        setTimeout(() => {
          this.onmessage?.({ data: response } as MessageEvent);
        }, 0);
      }

      terminate() {}

      addEventListener() {}

      removeEventListener() {}
    }

    Object.defineProperty(window, 'Worker', {
      configurable: true,
      value: MockWorker,
    });
    Object.defineProperty(window, 'Audio', {
      configurable: true,
      value: MockAudio,
    });

    // 句柄要能被 IndexedDB 的结构化克隆存下来（产品导入成功后会 saveDirHandles），
    // 所以这两个假句柄必须是「自有属性只有可克隆数据」的类实例：方法挂在原型上（克隆时不序列化），
    // 文件内容放进 WeakMap（克隆出来的副本用不到内容，扫描用的是内存里这一个）。
    // 写成对象字面量 + 方法会抛 DataCloneError，并在开发构建里触发渲染层诊断浮层。
    type FixtureEntry = typeof localImportFixture.entries[number];
    const entryOfFile = new WeakMap<object, FixtureEntry>();

    class FixtureFileHandle {
      kind = 'file' as const;
      name: string;

      constructor(entry: FixtureEntry) {
        this.name = entry.name;
        entryOfFile.set(this, entry);
      }

      async getFile() {
        const entry = entryOfFile.get(this);
        if (!entry) throw new DOMException('Unknown fixture file', 'NotFoundError');
        return new File([entry.content], entry.name, {
          type: entry.type,
          lastModified: entry.lastModified,
        });
      }
    }

    class FixtureDirectoryHandle {
      kind = 'directory' as const;
      name: string;
      files: FixtureFileHandle[];

      constructor(fixture: typeof localImportFixture) {
        this.name = fixture.rootName;
        this.files = fixture.entries.map(entry => new FixtureFileHandle(entry));
      }

      async *values() {
        for (const handle of this.files) {
          yield handle;
        }
      }

      async getFileHandle(name: string) {
        const handle = this.files.find(item => item.name === name);
        if (!handle) {
          throw new DOMException(`Missing file: ${name}`, 'NotFoundError');
        }
        return handle;
      }

      async getDirectoryHandle() {
        throw new DOMException('Nested directories are not defined in this fixture', 'NotFoundError');
      }

      async queryPermission() {
        return 'granted';
      }

      async requestPermission() {
        return 'granted';
      }
    }

    Object.defineProperty(window, 'showDirectoryPicker', {
      configurable: true,
      value: async () => new FixtureDirectoryHandle(payload.localImportFixture!),
    });
  }, {
    localImportFixture: options.localImportFixture,
    appVersion: APP_VERSION,
    guideVersionStorageKey: GUIDE_VERSION_STORAGE_KEY,
    motionSurfaces: [...MOTION_SURFACE_IDS],
    preserveNativeMediaQueries: options.preserveNativeMediaQueries ?? false,
  });
}

/**
 * 从 Bravais 首页信息条的「⋯」菜单里导入本地文件夹。
 * 2026-11-15 起这是唯一入口：旧信息条上的 `Folder` → `Import Folder` 两级按钮已随旧信息条删除，
 * 空墙上的提示文字也只指向“⋯”（见 bravaisEmptyWallHint.ts）。调用前要先 installBaseState(page, { localImportFixture })。
 *
 * 「⋯」按钮本身没有 data-* 标记，只能按可见形态取：信息条右侧图标组（设置、更多、收起）里的第二个。
 * 它打开的是 Bravais 缝的菜单，菜单项带 data-bravais-seam-action（导入文件夹是 home-import-folder）。
 */
export async function importLocalFolder(page: Page) {
  await page.locator('.mb-root .mb-c4__icons .mb-icon').nth(1).click();
  // 缝的工具栏按墙的左右两半各渲染一份，菜单项因此有两个同名节点；只有当前打开的菜单可见。
  await page
    .locator('[data-bravais-seam-action="home-import-folder"]')
    .filter({ visible: true })
    .first()
    .click();
}

export async function openApp(page: Page) {
  await page.goto('/');
  await waitForAppMounted(page);
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' });
  await page.addStyleTag({
    content: `
      *, *::before, *::after {
        caret-color: transparent !important;
      }
      /* 隐藏所有 canvas：shell 背景是 Paper shader（latent 模式），每次加载的相位不同，
         即使 static_mode 冻结了动画，跨加载依然渲染出不同纹理 —— 实测三次加载得到三个哈希。
         不中和它就录不出稳定基线。用 visibility 而非 display，保持布局不变。 */
      canvas {
        visibility: hidden !important;
      }
    `,
  });
}
