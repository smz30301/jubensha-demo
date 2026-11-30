const TRUE = /^(1|true|yes|on)$/i;
const DEV_JWT_SECRET = 'dev-insecure-secret-change-me';
const PLACEHOLDER_SECRET = /(change[-_ ]?me|insecure|placeholder|example|sample|your[-_ ]?secret|test[-_ ]?secret)/i;

function flag(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  return TRUE.test(String(value));
}

function integer(value, fallback, name, min, max) {
  if (value === undefined || value === null || value === '') return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new Error(`${name} 必须是 ${min} 到 ${max} 之间的整数`);
  }
  return number;
}

function origin(value) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('CORS_ORIGIN 必须是完整地址，例如 https://admin.example.com');
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.origin !== value.replace(/\/$/, '')) {
    throw new Error('CORS_ORIGIN 必须是完整地址，例如 https://admin.example.com');
  }
  return parsed.origin;
}

/**
 * 读取并校验服务端配置。
 *
 * 生产环境使用危险配置时直接抛错，让进程启动失败，而不是带着后门或错误数据库继续运行：
 * 缺 DATABASE_URL、JWT_SECRET 为空/过短/占位值、ALLOW_DEV_LOGIN=1、SEED_DEMO=1、
 * CORS_ORIGIN=* 都会拒绝启动。
 */
export function loadConfig(env = process.env) {
  const production = String(env.NODE_ENV || '').toLowerCase() === 'production';
  const databaseUrl = String(env.DATABASE_URL || '').trim();
  const providedSecret = String(env.JWT_SECRET || '').trim();
  // 本地开发默认密钥只用于 PGlite 演示；接入真实数据库或生产环境时下面的长度校验会拒绝它。
  const jwtSecret = providedSecret || (production ? '' : DEV_JWT_SECRET);
  const allowDevLogin = flag(env.ALLOW_DEV_LOGIN, false);
  const seedDemo = flag(env.SEED_DEMO, false);
  const trustProxy = flag(env.TRUST_PROXY, false);
  const corsOrigin = String(env.CORS_ORIGIN || '*').trim();

  if ((production || databaseUrl) && jwtSecret.length < 32) {
    throw new Error('连接真实数据库或生产环境时，JWT_SECRET 必须是至少 32 位的随机字符串');
  }
  if (production && (jwtSecret === DEV_JWT_SECRET || PLACEHOLDER_SECRET.test(jwtSecret) || new Set(jwtSecret).size < 8)) {
    throw new Error('生产环境的 JWT_SECRET 不能使用示例值、占位值或重复字符，请改用至少 32 位随机字符串');
  }
  if (production && !databaseUrl) {
    throw new Error('生产环境必须设置 DATABASE_URL，不能回退到本机 PGlite 文件库');
  }
  if (production && allowDevLogin) {
    throw new Error('生产环境必须关闭 ALLOW_DEV_LOGIN（当前为 1），演示登录不能上线');
  }
  if (production && seedDemo) {
    throw new Error('生产环境必须关闭 SEED_DEMO（当前为 1），不能写入演示数据');
  }
  if (production && corsOrigin === '*') {
    throw new Error('生产环境必须把 CORS_ORIGIN 设为网页后台的具体地址，不能使用 *');
  }
  const resolvedCorsOrigin = corsOrigin === '*' ? '*' : origin(corsOrigin);

  const warnings = [];
  if (production && !trustProxy) {
    warnings.push('生产环境未设置 TRUST_PROXY=1，经 Nginx 反代后登录限流会把所有访客算成同一个 IP');
  }
  if (production && (!env.WECHAT_APPID || !env.WECHAT_SECRET)) {
    warnings.push('未配置 WECHAT_APPID / WECHAT_SECRET，小程序微信登录会返回 503');
  }

  return {
    production,
    host: env.HOST || '127.0.0.1',
    port: integer(env.PORT, 8787, 'PORT', 1, 65535),
    databaseUrl,
    pgliteDir: env.PGLITE_DIR || '.pglite',
    seedDemo,
    jwtSecret,
    jwtTtlSeconds: integer(env.JWT_TTL_SECONDS, 7 * 24 * 3600, 'JWT_TTL_SECONDS', 60, 365 * 24 * 3600),
    wechatAppId: env.WECHAT_APPID || '',
    wechatSecret: env.WECHAT_SECRET || '',
    code2sessionUrl: env.WECHAT_CODE2SESSION_URL || 'https://api.weixin.qq.com/sns/jscode2session',
    allowDevLogin,
    trustProxy,
    corsOrigin: resolvedCorsOrigin,
    warnings,
  };
}
