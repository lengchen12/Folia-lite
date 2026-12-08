// dev/dedicatus/credentialWriters.mjs
// D604 的登记表：账号凭据（代表“谁登录着”的 token、userid、cookie）只能在这里登记过的函数里写，
// 每个函数还限定它能写哪几个键。规则在 dev/dedicatus/eslint/plugin.mjs 的 credential-write-sites。
//
// 为什么要登记：#1104 的会话被“公开歌单创建者的 userid”盖掉，就是因为处理每一个响应的函数都能写账号字段。
// 登记表让“谁能改登录账号”变成几个小而专一的入口；新加一处写入要改这张表，审查时一眼能看到。
// 登记的函数要满足其一，并在说明里写清楚是哪一种：只在确认的登录（或同一会话的续期）之后被调用；
// 或者函数自己挡掉账号项，只写别的。
//
// 检查范围：渲染进程经 providerStorage 写的会话值，和酷狗桥接层的会话 cookie 对象（含整个重新赋值）。
// 其他平台主进程里的会话仓库（spotify、ytm、qishui、bodian、fnmusic、QQ 包内部）还没纳入。

/** 算作账号凭据的键。设备 id（dfid）、匿名会话（anonymous_cookie）不算。 */
export const CREDENTIAL_KEYS = ['token', 'userid', 'user_id', 'cookie'];

/** 写凭据的函数：`writeProviderSessionValue(平台, 键, 值)`（改名导入也认）。 */
export const CREDENTIAL_WRITE_CALLS = ['writeProviderSessionValue'];
/** 直接写 localStorage 时拼会话键的函数：`localStorage.setItem(getProviderSessionKey(平台, 键), 值)` 也算写凭据。 */
export const CREDENTIAL_STORAGE_KEY_CALLS = ['getProviderSessionKey'];
/**
// 离线版没有任何登录：凭据写入点全在已删除的平台层（providerStorage 与各平台 Transport）。
// 三张表留空，规则本身（credential-write-sites）照旧生效——将来若再出现写凭据的地方，
// 必须先把它登记回来，否则 lint 会拦下。

/** 文件 → 会话 cookie 对象的名称。 */
export const CREDENTIAL_OBJECTS = {};

/** 文件 → 返回 cookie 对象的工厂名。 */
export const CREDENTIAL_OBJECT_FACTORIES = {};

/**
 * 文件 → 函数 → 允许写的键。
 * @type {Record<string, Record<string, string[]>>}
 */
export const CREDENTIAL_WRITERS = {};
