// electron/appOrigin.cjs
// 渲染层的 origin 只在这里定义一次：开发版和打包版都是 http://localhost:3000。
//
// 为什么不能两个 origin（2026-12-05）：
//   打包版原先走 file://（loadFile），开发版走 http://localhost:3000。Chromium 的
//   localStorage / IndexedDB / CacheStorage 全按 origin 分区，于是同一个用户在开发版里
//   的曲库、评级、歌词草稿，换到打包版就「消失」了——数据还在，只是落在另一个目录键下，
//   没有任何 UI 能找到它。更糟的是覆盖升级会同时出现两套（file:// 一份、http 一份）。
//
// 另一个坑：Chromium 把 http://localhost 与 http://127.0.0.1 当成两个不同的 origin。
// 所以服务**绑** 127.0.0.1（不回显到局域网），URL 里**写** localhost，两者都要钉死。
//
// 禁止在别处拼 origin：见 docs/plans/release-contract.md 的 R2，门禁 tools/check-release-layout.mjs 会拦。

const APP_HOST = 'localhost';
const APP_BIND_HOST = '127.0.0.1';
const APP_PORT = 3000;

const APP_ORIGIN = `http://${APP_HOST}:${APP_PORT}`;

/** 带查询参数的入口地址，`loadAppEntry` 与冒烟探针共用。 */
function appEntryUrl(query = {}) {
    const url = new URL(APP_ORIGIN);
    for (const [key, value] of Object.entries(query)) {
        if (value === undefined || value === null) continue;
        url.searchParams.set(key, String(value));
    }
    return url.toString();
}

module.exports = {
    APP_HOST,
    APP_BIND_HOST,
    APP_PORT,
    APP_ORIGIN,
    appEntryUrl,
};
