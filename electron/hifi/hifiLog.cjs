'use strict';

// HiFi 各模块共用的日志出口：每条前面加一个毫秒时间戳。加它的理由只在排查时序——「这条 under-run
// 是 arm 之后第 2 秒还是第 40 秒」在原来那份日志里推不出来，因为整行没有任何时刻。它只影响输出文本，
// 不参与任何判定：arm 的时机、ao-reload 的调用点、音量在哪个域生效，都由各自的模块决定，跟这里无关。

const pad = (value, width) => String(value).padStart(width, '0');

/** 本地时区的 HH:MM:SS.mmm。跨零点的一夜会话里日期会重复，那是刻意的：日志是给人对着看的，不是给人排序的。 */
const formatHifiStamp = (at = new Date()) =>
    `${pad(at.getHours(), 2)}:${pad(at.getMinutes(), 2)}:${pad(at.getSeconds(), 2)}.${pad(at.getMilliseconds(), 3)}`;

/**
 * `write` / `warn` 默认在调用时才去拿 console 上的方法：测试里 vi.spyOn(console, 'info') 换掉的是
 * console.info 这个属性，如果在建 logger 时就把方法取出来，spy 之后的调用仍然会落到原来的实现上。
 */
const createHifiLogs = ({
    write = (...args) => console.info(...args),
    warn = (...args) => console.warn(...args),
    clock = () => new Date(),
} = {}) => {
    const stamp = () => `[${formatHifiStamp(clock())}]`;
    return {
        logInfo: (...args) => write(stamp(), ...args),
        logWarn: (...args) => warn(stamp(), ...args),
    };
};

module.exports = { createHifiLogs, formatHifiStamp };
