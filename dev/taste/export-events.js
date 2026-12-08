// 把 Folia 的收听历史导成 S3 工装吃的 JSON。
//
// 用法：打开 Folia（开发版或正式版都行），按 Ctrl+Shift+I 打开 DevTools，
// 切到 Console，把下面整段粘进去回车。会下载一个 `taste-dump-*.json`，
// 然后在本仓库里跑：
//
//   node dev/taste/replay.mjs --dump "C:\Users\你\Downloads\taste-dump-20261122-1015.json"
//
// 只读：只开一个 readonly 事务把三张表读出来，不写、不改、不碰音频文件。
// 为什么不用仓库里的 Dexie 服务：那段代码要经过打包器才能用，而这里需要一个能
// 直接粘进控制台的东西，所以只用浏览器原生的 IndexedDB API。
//
// 三张表各自的用处：
//   play_events —— 回放的原料（每一条收听）；
//   play_daily  —— 只在事件被 3 年清理掉之后还留有日级曲线时兜底（本版先不用，随包带上）；
//   local_music —— 歌名、艺人、时长（报告里要按名字认人）。

(async () => {
    const DB_NAME = 'KineticPlayerDB';
    const openDb = () => new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    const readAll = (db, store) => new Promise((resolve, reject) => {
        const transaction = db.transaction(store, 'readonly');
        const request = transaction.objectStore(store).getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });

    const db = await openDb();
    const [events, daily, songs] = await Promise.all([
        readAll(db, 'play_events'),
        readAll(db, 'play_daily').catch(() => []),
        readAll(db, 'local_music').catch(() => []),
    ]);
    db.close();

    const artistOf = (song) => {
        const names = song?.importedMetadata?.artistNames;
        return Array.isArray(names) && names.length > 0 ? names.join(', ') : '';
    };

    const dump = {
        exportedAt: Date.now(),
        source: 'app',
        library: { version: 1, songs: songs.length },
        songs: songs.map((song) => ({
            id: song.id,
            name: song.title ?? song.fileName ?? song.id,
            artist: artistOf(song),
            durationMs: song.duration ?? 0,
        })),
        daily: daily.map((row) => ({ day: row.day, songId: row.songId, plays: row.plays, completed: row.completed })),
        events: events.map((event) => ({
            id: event.id,
            songId: event.songId,
            startedAt: event.startedAt,
            endedAt: event.endedAt,
            heardMs: event.heardMs,
            durationMs: event.durationMs,
            completed: event.completed,
            endReason: event.endReason,
            seekCount: event.seekCount,
            day: event.day,
        })),
    };

    const blob = new Blob([JSON.stringify(dump)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '');
    anchor.href = url;
    anchor.download = `taste-dump-${stamp}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);

    console.log(`[Taste] 导出 ${dump.events.length} 条事件 / ${dump.songs.length} 首歌`);
})();
