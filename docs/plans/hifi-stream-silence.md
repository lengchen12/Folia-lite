# 曲内拖动不再拆 WASAPI 设备：`--audio-stream-silence=yes`

2026-11-25 · 分支 `feat/hifi-stream-silence` · 基线 `2c4905c1b`

## 目标

独占输出下拖进度条，今天会在 seek 落地 90 ms 后 `ao-reload`：WASAPI 设备被拆掉重开，听到 250–430 ms 的刺啦/断口。
本分支让 mpv 在 seek / 暂停期间保持输出运行、用静音填缝（`--audio-stream-silence=yes`），seek 直接落在活着的独占流上，
落地后**不再重建**。行为默认开启，可用设置项 `streamSilence` 回退到今天的重建行为。

## 四组对照（生产 session + 真机 mpv，未改产品）

| 组 | 做法 | 设备重开 | 掉共享 | under-run | 恢复 |
|---|---|---|---|---|---|
| A 现状 | seek 后 `ao-reload` | 1 次/seek（刺啦来源） | 0 | 0 | — |
| B 只去掉 reload | seek 直接打在独占流上 | 0 | **5/5** | 有 | 不可用 |
| C stream silence + 不 reload | 本分支 | **0** | **0** | **0** | 259 ms |
| D C 的暂停场景 | 暂停 5 s 再恢复 | 0 | **0**（原 3/5 掉） | 0 | — |

结论三行：

- 现状：每次 seek 设备重开 1 次，就是那声刺啦。
- 只去掉 reload：seek 直接打在独占流上会让流进入 under-run，5/5 掉共享（不可用）。
- 加 stream silence 且 seek 后不 reload：0 掉共享、0 under-run、设备 0 次重开、259 ms 恢复，全程 44100/s16 独占；暂停 5 秒恢复也不再掉共享。

## 改了什么

1. `electron/hifi/mpvArgs.cjs`：`buildMpvArgs` 收 `streamSilence`（默认 true），true 时加 `--audio-stream-silence=yes`；`BASE_ARGS` 不动。
2. `electron/hifi/mpvSession.cjs`：`DEFAULT_CONFIG` / `normalizeConfig` 带上 `streamSilence`（默认 true，缺省沿用上一份），拉起 mpv 时下发。
3. `electron/hifi/hifiIpc.cjs`：`validateEngineConfig` 白名单校验并透传 `streamSilence`（非 boolean 拒绝，缺省沿用）。
4. `src/types/hifi.ts` + `src/stores/useHifiSettingsStore.ts` + `src/components/hifi/useHifiPlaybackBridge.ts`：
   设置项默认 true、`selectHifiEngineConfig` 用必填 Pick 下发、桥接层写进配置子集与 effect 依赖；存储键登记在 `dev/dedicatus/storageKeys.mjs`。
5. seek 重建门禁（`rebuildExclusiveAfterSeek`）：`config.streamSilence === true` 且 seek 落地时仍是独占（`outputMode === 'exclusive'`，
   或 `applied.exclusive === true` 且没有 `exclusiveFallback`）→ 跳过这次 `ao-reload`，打
   `[HiFi] the seek kept the output alive (stream silence)`；非独占 / 已 fallback / 开关关着时行为不变。

## 默认开启与回退

- 默认：`streamSilence = true`（存储键 `folia_hifi_stream_silence`，缺省即开）。
- 回退：设置里把 `streamSilence` 置 false → 不下发 `--audio-stream-silence=yes`，seek 后照旧 `ao-reload` 重建（今天的行为）。
- 注意：mpv 参数在拉起时固定，运行期改 `streamSilence` 要重启 mpv 才生效；门禁读的是当前 `config`（缺省即开，与参数一致）。

## 验收（人类做，不在本次改动范围内）

- 真机盲听：独占下连拖 50 次以上，确认刺啦/断口消失、无从头播放。
- 2 小时长播 + 随机拖动：徽标始终金标（真直连），0 掉共享、0 under-run。
- 暂停 5 秒恢复、切歌、换采样率各若干次，确认无新问题。

## 没做的事

- 不加设置行 UI（后续再做）；不改 `arm audio-exclusive` 时机、音量域、DoP / `audio-spdif`、`--wasapi-exclusive-buffer`。
