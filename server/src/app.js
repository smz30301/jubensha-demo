import { HttpError, assert } from './errors.js';
import { requireUser, signToken, verifyToken, bearerToken, verifyPassword } from './auth.js';
import { exchangeCode } from './wechat.js';
import { planImport, previewImport, commitImport, assertStoreAdmin, templateSheets } from './imports.js';
import { readWorkbook, buildWorkbook } from './spreadsheet.js';

const SESSION_SELECT = `
  select s.id, s.store_id, s.script_id, s.dm_id,
    b.name as script_name, b.type as script_type, b.cover,
    st.name as store_name, st.city,
    du.nickname as dm_name,
    to_char(s.date, 'YYYY-MM-DD') as date,
    to_char(s.time, 'HH24:MI') as time,
    s.expected, s.price, s.type, s.status, coalesce(s.note, '') as note,
    (select count(*) from public.session_participants p where p.session_id = s.id)::int as joined
  from public.sessions s
  join public.scripts b on b.id = s.script_id
  join public.stores st on st.id = s.store_id
  join public.users du on du.id = s.dm_id
`;

const LEADERBOARD_SELECT = `
  select p.user_id,
    coalesce(nullif(c.nickname_override, ''), u.nickname, '玩家') as nickname,
    count(*)::int as played
  from public.session_participants p
  join public.sessions s on s.id = p.session_id
  join public.users u on u.id = p.user_id
  left join public.store_customers c on c.store_id = s.store_id and c.user_id = p.user_id
  where s.store_id = $1 and s.status = 'completed'
  group by p.user_id, c.nickname_override, u.nickname
  order by played desc, nickname asc
  limit $2
`;

const COMMENTS_SELECT = `
  select c.id, c.post_id, p.title as post_title, p.type as post_type,
    coalesce(nullif(sc.nickname_override, ''), u.nickname, '玩家') as nickname,
    c.body, c.official,
    to_char(c.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as created_at
  from public.comments c
  join public.posts p on p.id = c.post_id
  join public.users u on u.id = c.user_id
  left join public.store_customers sc on sc.store_id = p.store_id and sc.user_id = c.user_id
  where p.store_id = $1 and not p.hidden
  order by c.created_at desc, c.id desc
  limit $2
`;

const toNumber = (value) => (value === null || value === undefined ? 0 : Number(value));

function mapSession(row) {
  return {
    ...row,
    expected: toNumber(row.expected),
    price: toNumber(row.price),
    joined: toNumber(row.joined),
    cover: toNumber(row.cover),
  };
}

function mapMoney(row, keys) {
  const result = { ...row };
  for (const key of keys) result[key] = toNumber(result[key]);
  return result;
}

function mapScriptRow(row) {
  return {
    ...row,
    players: toNumber(row.players),
    duration: toNumber(row.duration),
    price: toNumber(row.price),
    cover: toNumber(row.cover),
    tags: Array.isArray(row.tags) ? row.tags : [],
  };
}

function readLimit(url, fallback, max = 50) {
  const value = Number(url.searchParams.get('limit'));
  if (!Number.isFinite(value) || value < 1) return fallback;
  return Math.min(max, Math.floor(value));
}

async function requireStore(tx, url) {
  const storeId = text(url.searchParams.get('store_id'));
  assert(storeId, 400, '缺少门店参数 store_id');
  const found = await tx.query(
    `select id, name, city, address, hours, phone, intro, environment, rooms, activity
     from public.stores where id = $1`,
    [storeId],
  );
  if (!found.rows[0]) throw new HttpError(404, '门店不存在或已停用');
  return found.rows[0];
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1024 * 1024) {
        reject(new HttpError(413, '请求内容过大'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, '请求内容不是有效 JSON'));
      }
    });
    request.on('error', reject);
  });
}

function readUpload(request, limit = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new HttpError(413, `文件超过 ${Math.floor(limit / 1024 / 1024)} MB，请拆分后导入`));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

function uploadFileName(request) {
  const raw = String(request.headers?.['x-file-name'] || '');
  try {
    return decodeURIComponent(raw).slice(0, 200);
  } catch {
    return '';
  }
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function optionalUser(request, config) {
  return verifyToken(bearerToken(request), config)?.sub || null;
}

export function createApp({ db, config, fetchImpl = fetch }) {
  const attempts = new Map();

  function limiter(request, scope, limit, windowMs) {
    const forwarded = String(request.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
    const address = config.trustProxy && forwarded ? forwarded : request.socket?.remoteAddress || 'unknown';
    const key = `${scope}:${address}`;
    const now = Date.now();
    const entry = attempts.get(key);
    if (!entry || now >= entry.reset) {
      attempts.set(key, { count: 1, reset: now + windowMs });
      if (attempts.size > 5000) {
        for (const [name, value] of attempts) if (now >= value.reset) attempts.delete(name);
      }
      return;
    }
    entry.count += 1;
    if (entry.count > limit) throw new HttpError(429, '尝试次数过多，请稍后再试');
  }

  async function withUser(userId, fn) {
    return db.withUser(userId, fn);
  }

  async function publicQuery(fn) {
    return db.transaction(fn);
  }

  async function authWechat(request, response) {
    limiter(request, 'wechat', 120, 5 * 60 * 1000);
    const body = await readBody(request);
    const code = text(body.code);
    assert(code.length > 0, 400, '缺少登录 code');
    assert(code.length <= 128, 400, '登录 code 不合法');
    const identity = await exchangeCode({
      code,
      appid: config.wechatAppId,
      secret: config.wechatSecret,
      url: config.code2sessionUrl,
      fetchImpl,
    });
    const nickname = text(body.nickname).slice(0, 20) || '微信玩家';
    const city = text(body.city).slice(0, 20) || '青岛市';
    const user = await db.transaction(async (tx) => {
      const existing = await tx.query('select id, nickname, city from public.users where wx_openid = $1', [identity.openid]);
      if (existing.rows[0]) return existing.rows[0];
      const created = await tx.query(
        `insert into public.users (nickname, city, wx_openid, wx_unionid)
         values ($1, $2, $3, $4) on conflict do nothing
         returning id, nickname, city`,
        [nickname, city, identity.openid, identity.unionid],
      );
      if (created.rows[0]) return created.rows[0];
      const raced = await tx.query('select id, nickname, city from public.users where wx_openid = $1', [identity.openid]);
      return raced.rows[0];
    });
    send(response, 200, { token: signToken(user.id, config), user: { ...user, avatar: '' } });
  }

  async function authDev(request, response) {
    // 双保险：即使配置被误改成允许演示登录，生产进程也不暴露这个接口。
    if (config.production || !config.allowDevLogin) throw new HttpError(403, '本环境未开启演示登录');
    limiter(request, 'dev', 20, 5 * 60 * 1000);
    const body = await readBody(request);
    const userId = text(body.user_id);
    assert(userId, 400, '缺少 user_id');
    const result = await db.query('select id, nickname, city from public.users where id = $1', [userId]);
    const user = result.rows[0];
    assert(user, 404, '演示用户不存在');
    send(response, 200, { token: signToken(user.id, config), user: { ...user, avatar: '' } });
  }

  async function authPassword(request, response) {
    limiter(request, 'password', 10, 5 * 60 * 1000);
    const body = await readBody(request);
    const email = text(body.email).toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';
    assert(email && password, 400, '请输入账号和密码');
    const result = await db.query(
      'select id, nickname, city, password_hash from public.users where lower(email) = $1',
      [email],
    );
    const user = result.rows[0];
    if (!user?.password_hash || !verifyPassword(password, user.password_hash)) {
      throw new HttpError(401, '账号或密码不正确');
    }
    send(response, 200, {
      token: signToken(user.id, config),
      user: { id: user.id, nickname: user.nickname, city: user.city, avatar: '' },
    });
  }

  async function authMe(request, response) {
    const userId = requireUser(request, config);
    const result = await withUser(userId, (tx) =>
      tx.query(
        `select id, nickname, city, phone, wechat, bio, specialties, is_platform
         from public.users where id = $1`,
        [userId],
      ),
    );
    const user = result.rows[0];
    assert(user, 401, '登录已失效，请重新登录');
    const memberships = await withUser(userId, (tx) =>
      tx.query(
        `select m.role, m.store_id, st.name as store_name
         from public.store_members m join public.stores st on st.id = m.store_id
         where m.user_id = $1 and m.active order by m.role, st.name`,
        [userId],
      ),
    );
    const contexts = [{ role: 'player', store_id: null, store_name: null }];
    for (const row of memberships.rows) contexts.push(row);
    if (user.is_platform) contexts.push({ role: 'platform', store_id: null, store_name: null });
    send(response, 200, {
      user: {
        id: user.id,
        nickname: user.nickname,
        city: user.city,
        avatar: '',
        phone: user.phone,
        wechat: user.wechat,
        bio: user.bio,
        specialties: user.specialties,
      },
      roles: [...new Set(contexts.map((item) => item.role))],
      contexts,
    });
  }

  async function home(request, response, url) {
    const data = await publicQuery(async (tx) => {
      const store = await requireStore(tx, url);
      const sessions = await tx.query(
        `${SESSION_SELECT}
         where s.store_id = $1 and s.type = 'recruitment' and s.status = 'recruiting'
         order by s.date, s.time limit 6`,
        [store.id],
      );
      const offers = await tx.query(
        `select b.id, b.name, b.players, b.duration, b.type, b.difficulty, b.format, b.tags,
                b.publisher, b.intro, b.cover,
                ss.price, ss.is_new, ss.store_id, st.name as store_name, st.city
         from public.store_scripts ss
         join public.scripts b on b.id = ss.script_id
         join public.stores st on st.id = ss.store_id
         where ss.store_id = $1 and ss.visible and ss.is_new
         order by b.name limit 6`,
        [store.id],
      );
      const leaderboard = await tx.query(LEADERBOARD_SELECT, [store.id, 10]);
      const comments = await tx.query(COMMENTS_SELECT, [store.id, 5]);
      const dms = await tx.query(
        `select u.id, u.nickname, coalesce(u.bio, '') as bio,
                coalesce(u.specialties, '') as specialties
         from public.store_members m
         join public.users u on u.id = m.user_id
         where m.store_id = $1 and m.role = 'dm' and m.active
         order by u.nickname`,
        [store.id],
      );
      return { store, sessions, offers, leaderboard, comments, dms };
    });
    send(response, 200, {
      store: data.store,
      stores: [data.store],
      dms: data.dms.rows,
      images: [],
      recruitments: data.sessions.rows.map(mapSession),
      new_scripts: data.offers.rows.map(mapScriptRow),
      leaderboard: data.leaderboard.rows.map((row, index) => ({ ...row, rank: index + 1 })),
      comments: data.comments.rows,
      reviews: data.comments.rows,
    });
  }

  async function recruitments(request, response, url) {
    const result = await publicQuery(async (tx) => {
      const store = await requireStore(tx, url);
      return tx.query(
        `${SESSION_SELECT}
         where s.store_id = $1 and s.type = 'recruitment' and s.status = 'recruiting'
         order by s.date, s.time`,
        [store.id],
      );
    });
    send(response, 200, result.rows.map(mapSession));
  }

  async function recruitmentDetail(request, response, sessionId, url) {
    const userId = optionalUser(request, config);
    const storeId = text(url.searchParams.get('store_id'));
    const found = await db.query(`${SESSION_SELECT} where s.id = $1`, [sessionId]);
    const row = found.rows[0];
    if (!row || (storeId && row.store_id !== storeId)) throw new HttpError(404, '拼场不存在或已下架');
    const session = mapSession(row);
    let application = null;
    let favorite = false;
    if (userId) {
      const mine = await withUser(userId, (tx) =>
        tx.query(
          `select status, nickname from public.recruitment_applications
           where session_id = $1 and user_id = $2
           order by created_at desc, id desc limit 1`,
          [sessionId, userId],
        ),
      );
      application = mine.rows[0] || null;
      const fav = await withUser(userId, (tx) =>
        tx.query(
          "select 1 from public.favorites where user_id = $1 and target_type = 'script' and target_id = $2",
          [userId, session.script_id],
        ),
      );
      favorite = Boolean(fav.rows[0]);
    }
    send(response, 200, {
      ...session,
      my_application: application,
      can_apply:
        session.status === 'recruiting' && (!application || application.status === 'rejected') && session.joined < session.expected,
      favorite,
    });
  }

  async function apply(request, response, sessionId, url) {
    const userId = requireUser(request, config);
    const storeId = text(url.searchParams.get('store_id'));
    const body = await readBody(request);
    const nickname = text(body.nickname).slice(0, 40);
    const phone = text(body.phone).slice(0, 30);
    const wechat = text(body.wechat).slice(0, 60);
    const note = text(body.note).slice(0, 500);
    assert(nickname, 400, '请填写昵称');
    assert(phone || wechat, 400, '请填写电话或微信号，方便门店联系');
    const application = await withUser(userId, async (tx) => {
      const session = await tx.query(
        `select s.id, s.store_id, s.type, s.status, s.expected,
                (select count(*) from public.session_participants p where p.session_id = s.id)::int as joined
         from public.sessions s where s.id = $1 for update`,
        [sessionId],
      );
      const row = session.rows[0];
      if (!row || row.type !== 'recruitment' || (storeId && row.store_id !== storeId)) {
        throw new HttpError(404, '拼场不存在或已下架');
      }
      if (row.status !== 'recruiting') throw new HttpError(409, '该场次已停止报名');
      if (Number(row.joined) >= Number(row.expected)) throw new HttpError(409, '该场次已满员');
      const mine = await tx.query(
        `select id from public.recruitment_applications
         where session_id = $1 and user_id = $2 and status <> 'rejected'`,
        [sessionId, userId],
      );
      if (mine.rows[0]) throw new HttpError(409, '你已经报名过该场次');
      const seated = await tx.query(
        'select 1 from public.session_participants where session_id = $1 and user_id = $2',
        [sessionId, userId],
      );
      if (seated.rows[0]) throw new HttpError(409, '你已经在该场次中，无需重复报名');
      const inserted = await tx.query(
        `insert into public.recruitment_applications (session_id, user_id, nickname, phone, wechat, note)
         values ($1, $2, $3, $4, $5, $6) returning id`,
        [sessionId, userId, nickname, phone, wechat, note],
      );
      return inserted.rows[0];
    });
    send(response, 200, { ok: true, id: application.id });
  }

  async function scripts(request, response, url) {
    const result = await publicQuery(async (tx) => {
      const store = await requireStore(tx, url);
      return tx.query(
        `select b.id, b.name, b.players, b.duration, b.type, b.difficulty, b.format, b.tags,
                b.publisher, b.intro, b.cover,
                ss.price, ss.is_new, ss.store_id, st.name as store_name
         from public.store_scripts ss
         join public.scripts b on b.id = ss.script_id
         join public.stores st on st.id = ss.store_id
         where ss.store_id = $1 and ss.visible
         order by b.name`,
        [store.id],
      );
    });
    send(response, 200, result.rows.map(mapScriptRow));
  }

  async function scriptDetail(request, response, scriptId, url) {
    const userId = optionalUser(request, config);
    const store = await publicQuery((tx) => requireStore(tx, url));
    const found = await publicQuery((tx) =>
      tx.query(
        `select id, name, players, duration, type, difficulty, format, tags, publisher, intro, cover
         from public.scripts where id = $1`,
        [scriptId],
      ),
    );
    const script = found.rows[0];
    if (!script) throw new HttpError(404, '剧本不存在');
    const offers = await publicQuery((tx) =>
      tx.query(
        `select ss.store_id, st.name as store_name, st.city, ss.price, ss.is_new, b.format, b.tags
         from public.store_scripts ss
         join public.scripts b on b.id = ss.script_id
         join public.stores st on st.id = ss.store_id
         where ss.script_id = $1 and ss.store_id = $2 and ss.visible`,
        [scriptId, store.id],
      ),
    );
    if (!offers.rows[0]) throw new HttpError(404, '该剧本未在本店上架');
    let favorite = false;
    if (userId) {
      const fav = await withUser(userId, (tx) =>
        tx.query(
          "select 1 from public.favorites where user_id = $1 and target_type = 'script' and target_id = $2",
          [userId, scriptId],
        ),
      );
      favorite = Boolean(fav.rows[0]);
    }
    send(response, 200, {
      ...script,
      players: toNumber(script.players),
      duration: toNumber(script.duration),
      cover: toNumber(script.cover),
      tags: Array.isArray(script.tags) ? script.tags : [],
      price: toNumber(offers.rows[0].price),
      is_new: offers.rows[0].is_new,
      offers: offers.rows.map(mapScriptRow),
      favorite,
    });
  }

  async function favorite(request, response) {
    const userId = requireUser(request, config);
    const body = await readBody(request);
    const targetType = text(body.target_type);
    const targetId = text(body.target_id);
    assert(targetType === 'script', 400, '当前仅支持收藏剧本');
    assert(targetId, 400, '缺少收藏对象');
    const favoriteState = await withUser(userId, async (tx) => {
      const script = await tx.query('select 1 from public.scripts where id = $1', [targetId]);
      if (!script.rows[0]) throw new HttpError(404, '剧本不存在');
      const existing = await tx.query(
        "select id from public.favorites where user_id = $1 and target_type = 'script' and target_id = $2",
        [userId, targetId],
      );
      if (existing.rows[0]) {
        await tx.query('delete from public.favorites where id = $1', [existing.rows[0].id]);
        return { favorite: false };
      }
      await tx.query(
        `insert into public.favorites (user_id, target_type, target_id, script_id)
         values ($1, 'script', $2, $2)`,
        [userId, targetId],
      );
      return { favorite: true };
    });
    send(response, 200, favoriteState);
  }

  async function memberships(request, response, url) {
    const userId = requireUser(request, config);
    const storeId = text(url.searchParams.get('store_id'));
    const result = await withUser(userId, (tx) =>
      tx.query(
        `select c.store_id, st.name as store_name, st.city, c.is_member,
                to_char(c.expires_on, 'YYYY-MM-DD') as expires_on, c.balance
         from public.store_customers c join public.stores st on st.id = c.store_id
         where c.user_id = $1 ${storeId ? 'and c.store_id = $2' : ''} order by st.name`,
        storeId ? [userId, storeId] : [userId],
      ),
    );
    send(
      response,
      200,
      result.rows.map((row) => ({ ...row, balance: toNumber(row.balance) })),
    );
  }

  async function ledger(request, response, url) {
    const userId = requireUser(request, config);
    const storeId = text(url.searchParams.get('store_id'));
    const result = await withUser(userId, (tx) =>
      tx.query(
        `select id, store_id, session_id, delta, type, note, before_balance, after_balance,
                to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as created_at
         from public.balance_transactions
         where user_id = $1 ${storeId ? 'and store_id = $2' : ''}
         order by created_at desc limit 200`,
        storeId ? [userId, storeId] : [userId],
      ),
    );
    send(
      response,
      200,
      result.rows.map((row) => mapMoney(row, ['delta', 'before_balance', 'after_balance'])),
    );
  }

  async function myApplications(request, response, url) {
    const userId = requireUser(request, config);
    const storeId = text(url.searchParams.get('store_id'));
    const result = await withUser(userId, (tx) =>
      tx.query(
        `select a.id, a.session_id, b.name as script_name, st.name as store_name,
                to_char(s.date, 'YYYY-MM-DD') as date, to_char(s.time, 'HH24:MI') as time,
                a.status, a.nickname, coalesce(a.note, '') as note,
                to_char(a.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at
         from public.recruitment_applications a
         join public.sessions s on s.id = a.session_id
         join public.scripts b on b.id = s.script_id
         join public.stores st on st.id = s.store_id
         where a.user_id = $1 ${storeId ? 'and s.store_id = $2' : ''}
         order by s.date desc, s.time desc, a.created_at desc, a.id desc`,
        storeId ? [userId, storeId] : [userId],
      ),
    );
    send(response, 200, result.rows);
  }

  async function leaderboard(request, response, url) {
    const limit = readLimit(url, 20);
    const result = await publicQuery(async (tx) => {
      const store = await requireStore(tx, url);
      return tx.query(LEADERBOARD_SELECT, [store.id, limit]);
    });
    send(response, 200, result.rows.map((row, index) => ({ ...row, rank: index + 1 })));
  }

  async function comments(request, response, url) {
    const limit = readLimit(url, 20);
    const result = await publicQuery(async (tx) => {
      const store = await requireStore(tx, url);
      return tx.query(COMMENTS_SELECT, [store.id, limit]);
    });
    send(response, 200, result.rows);
  }

  async function activities(request, response, url) {
    const result = await publicQuery(async (tx) => {
      const store = await requireStore(tx, url);
      return tx.query(
        `select id, store_id, title, tag,
                to_char(starts_on, 'YYYY-MM-DD') as date,
                starts_time as time, summary
         from public.store_activities
         where store_id = $1 and published
         order by starts_on desc, starts_time desc, id`,
        [store.id],
      );
    });
    send(response, 200, result.rows);
  }

  async function rpcRead(request, response) {
    const userId = requireUser(request, config);
    const body = await readBody(request);
    const role = text(body.p_role) || 'player';
    const store = body.p_store == null ? null : String(body.p_store);
    assert(['player', 'dm', 'admin', 'platform'].includes(role), 400, '身份参数不合法');
    const result = await withUser(userId, (tx) =>
      tx.query('select public.demo_read($1, $2) as data', [role, store]),
    );
    send(response, 200, result.rows[0]?.data ?? null);
  }

  async function rpcCommand(request, response) {
    const userId = requireUser(request, config);
    const body = await readBody(request);
    const role = text(body.p_role) || 'player';
    const store = body.p_store == null ? null : String(body.p_store);
    const action = text(body.p_action);
    const payload = body.p_payload;
    assert(['player', 'dm', 'admin', 'platform'].includes(role), 400, '身份参数不合法');
    assert(action, 400, '缺少操作类型');
    assert(payload && typeof payload === 'object' && !Array.isArray(payload), 400, '操作内容不合法');
    await withUser(userId, (tx) =>
      tx.query('select public.demo_command($1, $2, $3, $4::jsonb)', [role, store, action, JSON.stringify(payload)]),
    );
    send(response, 200, { ok: true });
  }

  async function importUpload(request, response, url, storeId, kind) {
    const userId = requireUser(request, config);
    limiter(request, 'import', 60, 10 * 60 * 1000);
    assert(['scripts', 'sessions'].includes(kind), 400, '不支持的导入类型');
    const dryRun = url.searchParams.get('dry_run') !== '0';
    // 历史补录是安全默认：没有明确指定结算，就不生成收款、余额和提成。
    const mode = kind === 'sessions' ? text(url.searchParams.get('mode')) || 'history' : undefined;
    assert(!mode || ['history', 'settle'].includes(mode), 400, '导入模式只能是 history 或 settle');
    const fileName = uploadFileName(request);
    const buffer = await readUpload(request);
    let workbook;
    try {
      workbook = readWorkbook(buffer, fileName);
    } catch (error) {
      throw new HttpError(400, error.message || '无法读取该表格');
    }
    const result = await withUser(userId, async (tx) => {
      await assertStoreAdmin(tx, userId, storeId);
      const plan = await planImport({ tx, storeId, kind, workbook, mode });
      const preview = previewImport(plan, { fileName, format: workbook.format });
      if (dryRun) return preview;
      if (!plan.canCommit) {
        const failed = plan.rows.find((row) => row.errors.length);
        throw new HttpError(400, failed ? `第 ${failed.rowNumber} 行：${failed.errors[0]}` : '导入内容未通过校验');
      }
      const applied = await commitImport({ tx, storeId, userId, plan });
      return { ...preview, applied };
    });
    send(response, 200, result);
  }

  async function importTemplate(request, response, url) {
    requireUser(request, config);
    const kind = text(url.searchParams.get('kind')) || 'scripts';
    const sheets = templateSheets(kind);
    const buffer = buildWorkbook(sheets);
    const filename = kind === 'scripts' ? '本店剧本导入模板.xlsx' : '开本记录导入模板.xlsx';
    response.writeHead(200, {
      'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'content-length': buffer.length,
      'cache-control': 'no-store',
      ...corsHeaders(),
    });
    response.end(buffer);
  }

  function corsHeaders() {
    return {
      'access-control-allow-origin': config.corsOrigin,
      'access-control-allow-headers': 'content-type, authorization, x-file-name',
      'access-control-expose-headers': 'content-disposition',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      ...(config.corsOrigin !== '*' ? { vary: 'Origin' } : {}),
      'x-content-type-options': 'nosniff',
    };
  }

  function send(response, status, payload) {
    const body = JSON.stringify(payload);
    response.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(body),
      'cache-control': 'no-store',
      ...corsHeaders(),
    });
    response.end(body);
  }

  return async function handler(request, response) {
    try {
      if (request.method === 'OPTIONS') {
        response.writeHead(204, corsHeaders());
        return response.end();
      }
      const url = new URL(request.url, 'http://localhost');
      const path = url.pathname.replace(/\/+$/, '') || '/';
      const method = request.method || 'GET';

      if (method === 'GET' && path === '/api/health') {
        const ok = await db.query('select 1 as ok');
        return send(response, 200, { ok: ok.rows[0].ok === 1, time: new Date().toISOString() });
      }
      if (method === 'POST' && path === '/api/auth/wechat') return await authWechat(request, response);
      if (method === 'POST' && path === '/api/auth/dev') return await authDev(request, response);
      if (method === 'POST' && path === '/api/auth/password') return await authPassword(request, response);
      if (method === 'GET' && path === '/api/auth/me') return await authMe(request, response);

      if (method === 'GET' && path === '/api/home') return await home(request, response, url);
      if (method === 'GET' && path === '/api/recruitments') return await recruitments(request, response, url);
      if (method === 'GET' && path === '/api/scripts') return await scripts(request, response, url);
      if (method === 'GET' && path === '/api/leaderboard') return await leaderboard(request, response, url);
      if (method === 'GET' && path === '/api/comments') return await comments(request, response, url);
      if (method === 'GET' && path === '/api/activities') return await activities(request, response, url);

      let match;
      if (method === 'GET' && path === '/api/import/template') return await importTemplate(request, response, url);
      if (method === 'POST' && (match = /^\/api\/stores\/([^/]+)\/import\/(scripts|sessions)$/.exec(path))) {
        return await importUpload(request, response, url, decodeURIComponent(match[1]), match[2]);
      }
      if (method === 'GET' && (match = /^\/api\/recruitments\/([^/]+)$/.exec(path))) {
        return await recruitmentDetail(request, response, decodeURIComponent(match[1]), url);
      }
      if (method === 'POST' && (match = /^\/api\/recruitments\/([^/]+)\/applications$/.exec(path))) {
        return await apply(request, response, decodeURIComponent(match[1]), url);
      }
      if (method === 'GET' && (match = /^\/api\/scripts\/([^/]+)$/.exec(path))) {
        return await scriptDetail(request, response, decodeURIComponent(match[1]), url);
      }
      if (method === 'GET' && path === '/api/me/memberships') return await memberships(request, response, url);
      if (method === 'GET' && path === '/api/me/ledger') return await ledger(request, response, url);
      if (method === 'GET' && path === '/api/me/applications') return await myApplications(request, response, url);
      if (method === 'POST' && path === '/api/me/favorites') return await favorite(request, response);

      if (method === 'POST' && path === '/api/rpc/demo_read') return await rpcRead(request, response);
      if (method === 'POST' && path === '/api/rpc/demo_command') return await rpcCommand(request, response);

      throw new HttpError(404, '接口不存在');
    } catch (error) {
      if (response.headersSent) return response.end();
      if (error instanceof HttpError) {
        return send(response, error.status, { message: error.message });
      }
      if (error?.code === 'P0001') {
        return send(response, 400, { message: error.message });
      }
      if (error?.code === '23505') {
        return send(response, 409, { message: '数据已存在，请勿重复提交' });
      }
      if (error?.code === '23514' || error?.code === '23503' || error?.code === '22P02') {
        return send(response, 400, { message: '提交的数据不符合要求' });
      }
      if (error?.code === '42501') {
        return send(response, 403, { message: error.message || '没有执行该操作的权限' });
      }
      if (config.production) {
        console.error('[server]', error?.name || 'Error', error?.code || '', error?.message || '');
      } else {
        console.error('[server]', error);
      }
      return send(response, 500, { message: '服务器开小差了，请稍后再试' });
    }
  };
}
