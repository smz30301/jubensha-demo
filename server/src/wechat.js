import { HttpError } from './errors.js';

const MESSAGES = {
  40029: '登录凭证无效，请重新进入小程序',
  40163: '登录凭证已使用，请重新进入小程序',
  45011: '登录太频繁，请稍后再试',
  '-1': '微信登录服务暂时不可用，请稍后再试',
};

export async function exchangeCode({ code, appid, secret, url, fetchImpl = fetch }) {
  if (!appid || !secret) {
    throw new HttpError(503, '服务端尚未配置小程序 AppID 和 AppSecret');
  }
  const target = new URL(url);
  target.searchParams.set('appid', appid);
  target.searchParams.set('secret', secret);
  target.searchParams.set('js_code', code);
  target.searchParams.set('grant_type', 'authorization_code');

  let response;
  try {
    response = await fetchImpl(target, {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new HttpError(502, '无法连接微信登录服务，请稍后再试');
  }
  const raw = await response.text();
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new HttpError(502, '微信登录服务返回了无效响应');
  }
  if (!response.ok) throw new HttpError(502, '微信登录服务暂时不可用');
  if (data.errcode) {
    throw new HttpError(401, MESSAGES[data.errcode] || `微信登录失败（${data.errcode}）`);
  }
  if (!data.openid) throw new HttpError(502, '微信登录未返回 openid');
  return { openid: data.openid, unionid: data.unionid || null, sessionKey: data.session_key || null };
}
