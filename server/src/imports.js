import { HttpError } from './errors.js';

// 门店 Excel 批量导入：先解析并校验（不写库），确认后整批写入。
// 剧本导入直接写 scripts / store_scripts；开本记录分两种模式：
//   history —— 只写 sessions / session_participants，record_only=true，不碰钱和提成；
//   settle  —— 复用 demo_command，与后台手工建场、加玩家、结算走同一套业务约束。

export const SCRIPT_SPEC = [
  { key: 'name', label: '剧本名称', required: true, aliases: ['剧本', '名称', '本名'], example: '示例剧本' },
  { key: 'players', label: '人数', required: true, aliases: ['玩家人数'], example: '6' },
  { key: 'duration', label: '时长（小时）', required: true, aliases: ['时长', '小时'], example: '5' },
  { key: 'type', label: '类型', required: true, aliases: ['剧本类型'], example: '推理' },
  { key: 'difficulty', label: '难度', aliases: [], example: '进阶' },
  { key: 'gender', label: '性别配置', aliases: ['性别'], example: '不限' },
  { key: 'publisher', label: '发行方', aliases: ['发行', '出版社'], example: '示例发行' },
  { key: 'intro', label: '简介', aliases: ['介绍', '剧本介绍'], example: '一句剧情简介，可留空' },
  { key: 'price', label: '门店价格（元）', required: true, aliases: ['价格', '单价', '每人价格'], example: '128' },
  { key: 'visible', label: '是否展示', aliases: ['展示', '上架', '是否上架'], example: '是' },
  { key: 'isNew', label: '是否新本', aliases: ['新本'], example: '否' },
  { key: 'dms', label: '可开DM', aliases: ['dm', '可开主持人', '主持人'], example: '王DM、李DM' },
];

export const SESSION_SPEC = [
  { key: 'date', label: '日期', required: true, aliases: ['开本日期'], example: '2026-11-25' },
  { key: 'time', label: '时间', required: true, aliases: ['开始时间', '开场时间'], example: '19:00' },
  { key: 'script', label: '剧本', required: true, aliases: ['剧本名称', '本名'], example: '示例剧本' },
  { key: 'dm', label: 'DM', required: true, aliases: ['主持人', 'dm姓名', '主持人姓名'], example: '王DM' },
  { key: 'expected', label: '预计人数', required: true, aliases: ['人数', '玩家人数'], example: '6' },
  { key: 'price', label: '价格（元）', aliases: ['单价', '每人价格'], example: '128' },
  { key: 'type', label: '类型', aliases: ['场次类型'], example: '普通场次' },
  { key: 'status', label: '状态', aliases: ['场次状态'], example: '待开场' },
  { key: 'note', label: '备注', aliases: ['说明'], example: '' },
];

export const DETAIL_SPEC = [
  { key: 'date', label: '日期', required: true, aliases: ['开本日期'], example: '2026-11-25' },
  { key: 'time', label: '时间', required: true, aliases: ['开始时间', '开场时间'], example: '19:00' },
  { key: 'script', label: '剧本', required: true, aliases: ['剧本名称', '本名'], example: '示例剧本' },
  { key: 'dm', label: 'DM', aliases: ['主持人'], example: '可留空' },
  { key: 'player', label: '玩家昵称', required: true, aliases: ['玩家', '昵称', '玩家姓名'], example: '玩家甲' },
  { key: 'phone', label: '手机号', aliases: ['电话'], example: '可留空' },
  { key: 'due', label: '应收（元）', required: true, aliases: ['应收金额'], example: '128' },
  { key: 'actual', label: '实收（元）', required: true, aliases: ['实收金额', '实际消费'], example: '128' },
  { key: 'discount', label: '优惠（元）', aliases: ['优惠金额'], example: '0' },
  { key: 'method', label: '支付方式', aliases: ['付款方式'], example: '现金' },
  { key: 'note', label: '备注', aliases: [], example: '' },
];

const STATUS_TEXT = { draft: '草稿', confirmed: '待开场', completed: '已完成', recruiting: '招募中', cancelled: '已取消', voided: '已作废' };
const ACTION_TEXT = { create: '新增', update: '更新', complete: '导入并完成', record: '历史记录', error: '错误' };
const MAX_ROWS = 2000;

function pad(value) {
  return String(value).padStart(2, '0');
}

function headerKey(value) {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, '')
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/[＊*]/g, '')
    .toLowerCase();
}

function findSheet(workbook, candidates) {
  const wanted = candidates.map(headerKey);
  return (
    workbook.sheets.find((sheet) => wanted.includes(headerKey(sheet.name))) ||
    workbook.sheets.find((sheet) => wanted.some((word) => headerKey(sheet.name).includes(word)))
  );
}

function looksLikeNonDataRow(cells) {
  const head = cells.slice(0, 3).map((cell) => String(cell ?? '').trim());
  return head.some((cell) => /^(合计|总计|小计|汇总|共计)([:：].*)?$/.test(cell) || /^(备注|说明)[:：]/.test(cell));
}

function parseTable(sheet, spec, { allowEmpty = false } = {}) {
  const rows = sheet?.rows || [];
  let best = null;
  for (let index = 0; index < Math.min(rows.length, 12); index += 1) {
    const cells = rows[index] || [];
    const map = new Map();
    cells.forEach((cell, column) => {
      const key = headerKey(cell);
      if (!key) return;
      for (const columnSpec of spec) {
        const names = [columnSpec.label, ...(columnSpec.aliases || [])].map(headerKey);
        if (names.includes(key) && !map.has(columnSpec.key)) map.set(columnSpec.key, column);
      }
    });
    if (!spec.filter((column) => column.required).every((column) => map.has(column.key))) continue;
    const score = map.size * 10 + index;
    if (!best || score > best.score) best = { index, map, score };
  }
  if (!best) {
    throw new HttpError(
      400,
      `工作表「${sheet?.name || '未知'}」缺少表头。请保留第一行标题，至少包含：${spec.filter((column) => column.required).map((column) => column.label).join('、')}`,
    );
  }
  const data = [];
  let ignored = 0;
  for (let index = best.index + 1; index < rows.length; index += 1) {
    const cells = rows[index] || [];
    if (!cells.some((cell) => String(cell ?? '').trim())) continue;
    // 常见的“合计 / 备注：”页脚不是业务数据，直接忽略，避免整批被一行合计卡住。
    if (looksLikeNonDataRow(cells)) {
      ignored += 1;
      continue;
    }
    data.push({ rowNumber: index + 1, cells });
  }
  if (!allowEmpty && !data.length) throw new HttpError(400, `工作表「${sheet.name}」只有表头，没有可导入的数据`);
  return { sheetName: sheet.name, map: best.map, data, ignored };
}

function cellValue(cells, map, key) {
  const column = map.get(key);
  if (column === undefined) return '';
  return String(cells[column] ?? '').trim();
}

export function normalizeDate(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  if (/^\d{5}(\.\d+)?$/.test(raw)) {
    const serial = Number(raw);
    if (serial >= 20000 && serial <= 80000) {
      const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000);
      return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
    }
  }
  let match = /^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?/.exec(raw);
  if (!match) {
    // “11月25日”按当前年份理解，方便门店直接抄月度排期。
    const short = /^(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?$/.exec(raw);
    if (short) {
      const current = new Date(Date.now() + 8 * 3600 * 1000);
      match = [raw, String(current.getUTCFullYear()), short[1], short[2]];
    }
  }
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${year}-${pad(month)}-${pad(day)}`;
}

export function normalizeTime(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  let hour;
  let minute;
  let match = /^(\d{1,2})\s*[:：]\s*(\d{1,2})(?:\s*[:：]\s*(\d{1,2}))?$/.exec(raw);
  if (match) {
    hour = Number(match[1]);
    minute = Number(match[2]);
  } else if ((match = /^(\d{1,2})\s*点\s*(?:(\d{1,2})\s*分?)?$/.exec(raw))) {
    hour = Number(match[1]);
    minute = Number(match[2] || 0);
  } else if (/^\d{3,4}$/.test(raw)) {
    hour = Math.floor(Number(raw) / 100);
    minute = Number(raw) % 100;
  } else if (/^0?\.\d+$/.test(raw)) {
    const total = Math.round(Number(raw) * 1440);
    hour = Math.floor((total % 1440) / 60);
    minute = total % 60;
  } else {
    return null;
  }
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return `${pad(hour)}:${pad(minute)}`;
}

function normalizeInt(value) {
  const raw = String(value ?? '').trim().replace(/[人位名]/g, '');
  if (!/^\d+(?:\.0+)?$/.test(raw)) return null;
  const number = Number(raw);
  return Number.isSafeInteger(number) ? number : null;
}

function normalizeMoney(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const cleaned = raw.replace(/[,\s，￥¥元]/g, '').replace(/\/人|每人/g, '');
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return Number.NaN;
  return Math.round(Number(cleaned) * 100);
}

function normalizeBool(value, extraTrue = [], extraFalse = []) {
  const raw = headerKey(value);
  if (!raw) return null;
  const yes = ['是', 'yes', 'y', 'true', '1', '展示', '显示', '上架', '公开', ...extraTrue].map(headerKey);
  const no = ['否', 'no', 'n', 'false', '0', '隐藏', '下架', '不展示', '关闭', ...extraFalse].map(headerKey);
  if (yes.includes(raw)) return true;
  if (no.includes(raw)) return false;
  return null;
}

function normalizeSessionType(value) {
  const raw = headerKey(value);
  if (!raw) return 'normal';
  if (['普通', '普通场次', '常规', 'normal'].map(headerKey).includes(raw)) return 'normal';
  if (['拼场', '招募', '拼车', 'recruitment'].map(headerKey).includes(raw)) return 'recruitment';
  return null;
}

function normalizeStatus(value) {
  const raw = headerKey(value);
  if (!raw) return null;
  if (['草稿', 'draft'].map(headerKey).includes(raw)) return 'draft';
  if (['待开场', '已确认', '确认', '发布', '正常', 'active', 'confirmed'].map(headerKey).includes(raw)) return 'confirmed';
  if (['已完成', '已结算', '完成', 'completed'].map(headerKey).includes(raw)) return 'completed';
  return null;
}

function normalizeMethod(value) {
  const raw = headerKey(value);
  if (!raw) return 'cash';
  const map = {
    微信: 'wechat', 微信支付: 'wechat', wechat: 'wechat',
    支付宝: 'alipay', alipay: 'alipay',
    现金: 'cash', 现金支付: 'cash', cash: 'cash',
    余额: 'balance', 会员余额: 'balance', balance: 'balance',
    其他: 'other', 转账: 'other', other: 'other',
  };
  return map[raw] || null;
}

function todayShanghai() {
  const current = new Date(Date.now() + 8 * 3600 * 1000);
  return `${current.getUTCFullYear()}-${pad(current.getUTCMonth() + 1)}-${pad(current.getUTCDate())}`;
}

function splitDmNames(value) {
  return String(value ?? '')
    .split(/[、,，/／;；]+/)
    .map((name) => name.trim())
    .filter(Boolean);
}

function moneyText(cents) {
  if (cents == null) return '—';
  return `¥${(cents / 100).toFixed(2).replace(/\.00$/, '')}`;
}

async function loadStore(tx, storeId) {
  const result = await tx.query('select id, name from public.stores where id = $1', [storeId]);
  if (!result.rows[0]) throw new HttpError(404, '门店不存在');
  const members = await tx.query(
    `select m.user_id, m.role, m.active, u.nickname
     from public.store_members m join public.users u on u.id = m.user_id
     where m.store_id = $1 order by u.nickname`,
    [storeId],
  );
  return { store: result.rows[0], members: members.rows };
}

export async function assertStoreAdmin(tx, userId, storeId) {
  const result = await tx.query(
    `select 1 from public.store_members
     where store_id = $1 and user_id = $2 and role = 'admin' and active`,
    [storeId, userId],
  );
  if (!result.rows[0]) throw new HttpError(403, '仅本店管理员可以批量导入');
}

async function loadStoreScripts(tx, storeId) {
  const result = await tx.query(
    `select ss.script_id, ss.price, ss.dm_ids, ss.visible, ss.is_new,
            b.name, b.players, b.duration, b.type, b.gender, b.difficulty, b.publisher, b.intro
     from public.store_scripts ss join public.scripts b on b.id = ss.script_id
     where ss.store_id = $1`,
    [storeId],
  );
  const byName = new Map();
  for (const row of result.rows) {
    const key = row.name.trim().toLowerCase();
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(row);
  }
  return byName;
}

async function loadAllScripts(tx, storeId) {
  const result = await tx.query(
    `select b.id, b.name, b.players, b.duration, b.type, b.difficulty, b.gender, b.publisher, b.intro,
            exists(select 1 from public.store_scripts ss where ss.script_id = b.id and ss.store_id <> $1) as shared
     from public.scripts b`,
    [storeId],
  );
  const byName = new Map();
  for (const row of result.rows) {
    const key = row.name.trim().toLowerCase();
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(row);
  }
  return byName;
}

function dmIndex(members, { includeInactive = false } = {}) {
  const map = new Map();
  for (const member of members.filter((row) => row.role === 'dm' && (includeInactive || row.active))) {
    const key = member.nickname.trim().toLowerCase();
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(member);
  }
  return map;
}

function summaryOf(rows, extra = {}) {
  const count = (action) => rows.filter((row) => row.action === action).length;
  return {
    total: rows.length,
    create: count('create'),
    update: count('update'),
    complete: count('complete'),
    record: count('record'),
    errors: rows.filter((row) => row.errors.length).length,
    warnings: rows.reduce((sum, row) => sum + row.warnings.length, 0),
    ...extra,
  };
}

function publicRows(rows, limit = 400) {
  const slice = rows.slice(0, limit).map((row) => ({
    row: row.rowNumber,
    sheet: row.sheetName,
    action: row.action,
    label: ACTION_TEXT[row.action] || '',
    title: row.title,
    detail: row.detail,
    errors: row.errors,
    warnings: row.warnings,
  }));
  return { rows: slice, truncated: rows.length > slice.length };
}

function finishRow(row) {
  if (row.errors.length) row.action = 'error';
  return row;
}

/* ---------------- 剧本导入 ---------------- */

async function planScripts(tx, storeId, workbook) {
  const sheet = findSheet(workbook, ['本店剧本', '剧本导入', '剧本']) || workbook.sheets[0];
  const table = parseTable(sheet, SCRIPT_SPEC);
  if (table.data.length > MAX_ROWS) throw new HttpError(400, `单次最多导入 ${MAX_ROWS} 行，请拆分文件`);
  const [scriptsByName, listings, store] = await Promise.all([
    loadAllScripts(tx, storeId),
    loadStoreScripts(tx, storeId),
    loadStore(tx, storeId),
  ]);
  const dms = dmIndex(store.members);
  const nameCounts = new Map();
  for (const item of table.data) {
    const name = cellValue(item.cells, table.map, 'name').toLowerCase();
    if (name) nameCounts.set(name, (nameCounts.get(name) || 0) + 1);
  }
  const rows = [];
  for (const item of table.data) {
    const get = (key) => cellValue(item.cells, table.map, key);
    const errors = [];
    const warnings = [];
    const name = get('name');
    const playersText = get('players');
    const durationText = get('duration');
    const players = normalizeInt(playersText);
    const duration = normalizeInt(durationText);
    const type = get('type') || null;
    const difficulty = get('difficulty').slice(0, 20) || null;
    const gender = get('gender').slice(0, 20) || null;
    const publisher = get('publisher').slice(0, 40) || null;
    const intro = get('intro').slice(0, 2000) || null;
    const price = normalizeMoney(get('price'));
    const visible = normalizeBool(get('visible'));
    const isNew = normalizeBool(get('isNew'), ['新本'], ['非新本']);
    const dmNames = splitDmNames(get('dms'));
    const dmIds = [];
    const missingDms = [];

    const existing = name ? scriptsByName.get(name.toLowerCase()) || [] : [];
    const existingScript = existing.length === 1 ? existing[0] : null;
    const existingListing = existingScript ? (listings.get(name.toLowerCase()) || [])[0] : null;
    const publicChanges = Boolean(existingScript && [
      ['players', players], ['duration', duration], ['type', type],
      ['difficulty', difficulty], ['gender', gender], ['publisher', publisher], ['intro', intro],
    ].some(([field, value]) => value != null && value !== existingScript[field]));

    if (!name) errors.push('剧本名称不能为空');
    else if (name.length > 80) errors.push('剧本名称最多 80 字');
    else if (nameCounts.get(name.toLowerCase()) > 1) errors.push('同一文件里剧本名称出现多次，请合并为一行');
    // 已存在的剧本只改价格/介绍时，可以留空人数、时长、类型，保留原值。
    if (playersText) {
      if (players == null || players < 1 || players > 30) errors.push('人数必须是 1–30 的整数');
    } else if (!existingScript) errors.push('人数不能为空');
    if (durationText) {
      if (duration == null || duration < 1 || duration > 24) errors.push('时长必须是 1–24 小时的整数');
    } else if (!existingScript) errors.push('时长不能为空');
    if (type) {
      if (type.length > 20) errors.push('类型最多 20 字');
    } else if (!existingScript) errors.push('类型不能为空');
    if (price == null || Number.isNaN(price) || price < 0 || price > 100000000) errors.push('门店价格必须是 0–1000000 元的数字');
    if (get('visible') && visible == null) errors.push('是否展示只能填写 是 / 否');
    if (get('isNew') && isNew == null) errors.push('是否新本只能填写 是 / 否');
    for (const dmName of dmNames) {
      const matches = dms.get(dmName.toLowerCase()) || [];
      if (matches.length === 1) dmIds.push(matches[0].user_id);
      else if (matches.length === 0) missingDms.push(dmName);
      else errors.push(`DM「${dmName}」在本店有重名，请先改为唯一昵称`);
    }
    if (missingDms.length) errors.push(`本店没有这些启用中的 DM：${[...new Set(missingDms)].join('、')}`);
    if (!dmNames.length && !existingScript) warnings.push('未填写可开DM，导入后需在「剧本管理」里指定，否则不能建场');

    if (existing.length > 1) errors.push('公共剧本库里有同名剧本，请先由平台处理重名');
    if (existingScript && (listings.get(name.toLowerCase()) || []).length > 1) errors.push('本店存在同名剧本配置，请先清理');
    if (existingScript?.shared && publicChanges) errors.push('该剧本也在其他门店使用，不能修改公共资料；请只填写本店价格、展示、新本或可开 DM');
    const action = errors.length ? 'error' : existingScript ? 'update' : 'create';

    rows.push(
      finishRow({
        rowNumber: item.rowNumber,
        sheetName: table.sheetName,
        action: errors.length ? 'error' : action,
        title: name ? `《${name}》` : '（未填写剧本名称）',
        detail: `${players != null ? `${players}人` : existingScript ? '人数不变' : '人数未填'} · ${duration != null ? `${duration}小时` : existingScript ? '时长不变' : '时长未填'} · ${type || (existingScript ? '类型不变' : '类型未填')} · ${moneyText(price)}/人`,
        errors,
        warnings,
        data: {
          name,
          players,
          duration,
          type,
          difficulty,
          gender,
          publisher,
          intro,
          price,
          visible,
          isNew,
          dmIds: dmNames.length ? [...new Set(dmIds)] : null,
          scriptId: existingScript?.id || null,
          publicChanges,
          isNewScript: !existingScript,
          hasListing: Boolean(existingListing),
        },
      }),
    );
  }
  return {
    kind: 'scripts',
    sheetName: table.sheetName,
    rows,
    summary: summaryOf(rows, { ignored: table.ignored }),
    canCommit: rows.length > 0 && rows.every((row) => !row.errors.length),
  };
}

/* ---------------- 开本记录导入 ---------------- */

async function loadExistingSessions(tx, storeId) {
  const result = await tx.query(
    `select s.id, s.script_id, s.dm_id,
            to_char(s.date, 'YYYY-MM-DD') as date, to_char(s.time, 'HH24:MI') as time,
            s.status, s.type, s.expected, s.price,
            (select count(*)::int from public.session_participants p where p.session_id = s.id) as joined,
            exists(select 1 from public.session_payments p where p.session_id = s.id) as has_payments,
            exists(select 1 from public.commission_records c where c.session_id = s.id) as has_commission,
            (select count(*)::int from public.recruitment_applications a where a.session_id = s.id and a.status = 'pending') as pending
     from public.sessions s where s.store_id = $1`,
    [storeId],
  );
  const map = new Map();
  for (const row of result.rows) {
    const key = `${row.dm_id}|${row.date}|${row.time}`;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(row);
  }
  return map;
}

async function loadCustomers(tx, storeId) {
  const result = await tx.query(
    `select u.id, u.nickname, c.balance
     from public.store_customers c join public.users u on u.id = c.user_id
     where c.store_id = $1`,
    [storeId],
  );
  const byName = new Map();
  for (const row of result.rows) {
    const key = row.nickname.trim().toLowerCase();
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(row);
  }
  return byName;
}

function sessionDetailKey(date, time, scriptName, dmName = '') {
  return `${date}|${time}|${String(scriptName).trim().toLowerCase()}|${String(dmName).trim().toLowerCase()}`;
}

async function planSessions(tx, storeId, workbook, { mode = 'history' } = {}) {
  const history = mode === 'history';
  const currentMonth = todayShanghai().slice(0, 7);
  const mainSheet = findSheet(workbook, ['开本记录', '场次记录', '排本表', '开本']) || workbook.sheets[0];
  const table = parseTable(mainSheet, SESSION_SPEC);
  if (table.data.length > MAX_ROWS) throw new HttpError(400, `单次最多导入 ${MAX_ROWS} 行，请拆分文件`);
  // 历史补录允许只有场次汇总、没有逐人明细；本月结算仍然必须逐人填写。
  const detailSheet = findSheet(workbook, ['玩家明细', '玩家记录']);
  const detailTable = detailSheet && detailSheet !== mainSheet ? parseTable(detailSheet, DETAIL_SPEC, { allowEmpty: true }) : null;

  const [store, scriptsByName, existingByKey, customers] = await Promise.all([
    loadStore(tx, storeId),
    loadStoreScripts(tx, storeId),
    loadExistingSessions(tx, storeId),
    loadCustomers(tx, storeId),
  ]);
  const dms = dmIndex(store.members, { includeInactive: history });
  const commissioned = new Set();
  if (!history) {
    const rules = await tx.query('select dm_id from public.commission_rules where store_id = $1', [storeId]);
    for (const row of rules.rows) commissioned.add(row.dm_id);
  }
  const keyCounts = new Map();
  for (const item of table.data) {
    const dmText = cellValue(item.cells, table.map, 'dm').toLowerCase();
    const date = normalizeDate(cellValue(item.cells, table.map, 'date'));
    const time = normalizeTime(cellValue(item.cells, table.map, 'time'));
    if (dmText && date && time) {
      const key = `${dmText}|${date}|${time}`;
      keyCounts.set(key, (keyCounts.get(key) || 0) + 1);
    }
  }

  const rows = [];
  const mainByDetail = new Map();
  for (const item of table.data) {
    const get = (key) => cellValue(item.cells, table.map, key);
    const errors = [];
    const warnings = [];
    const date = normalizeDate(get('date'));
    const time = normalizeTime(get('time'));
    const scriptName = get('script');
    const dmName = get('dm');
    const expected = normalizeInt(get('expected'));
    const type = normalizeSessionType(get('type'));
    const rawStatus = normalizeStatus(get('status'));
    let status = rawStatus;
    const statusDefaulted = !get('status') && Boolean(date);
    if (history) {
      // 历史补录只存档，统一记为已完成；表格里的状态只作为提示，不参与判断。
      if (rawStatus && rawStatus !== 'completed') warnings.push(`历史导入一律记为已完成，已忽略表格中的「${STATUS_TEXT[rawStatus]}」`);
      status = 'completed';
    } else if (statusDefaulted) {
      // “本月开本记录”常把状态留空：过去日期按已完成、未来日期按待开场，避免历史收入被静默漏记。
      status = date < todayShanghai() ? 'completed' : 'confirmed';
    }
    const note = get('note').slice(0, 500);
    if (!history && statusDefaulted) warnings.push(`未填写状态，按${status === 'completed' ? '已完成' : '待开场'}处理`);
    if (history && date && date > todayShanghai()) errors.push('历史记录日期不能晚于今天；本月及以后场次请用「导入本月记录」');
    if (!history && date && date.slice(0, 7) !== currentMonth) errors.push('本月记录只接受本月日期；以前月份请用「导入历史记录」，以后月份请在对应月份录入');

    if (!date) errors.push('日期无法识别，请用 2026-11-25、2026/11/25 或 Excel 日期格式');
    if (!time) errors.push('时间无法识别，请用 19:00 或 19点');
    if (!scriptName) errors.push('剧本不能为空');
    else if (scriptName.length > 80) errors.push('剧本名称最多 80 字');
    if (!dmName) errors.push('DM 不能为空');
    else if (dmName.length > 40) errors.push('DM 昵称最多 40 字');
    if (expected == null || expected < 1 || expected > 30) errors.push('预计人数必须是 1–30 的整数');
    if (type == null) errors.push('类型只能填写 普通场次 / 拼场');
    if (!history && status == null) errors.push('状态只能填写 草稿 / 待开场 / 已完成');
    if (history && get('status') && rawStatus == null) warnings.push('状态无法识别，历史导入按已完成存档');

    const scriptMatches = scriptName ? scriptsByName.get(scriptName.toLowerCase()) || [] : [];
    if (scriptName && scriptMatches.length === 0) errors.push(`本店没有《${scriptName}》，请先在「剧本管理」导入该剧本`);
    if (scriptMatches.length > 1) errors.push(`本店有多个同名剧本《${scriptName}》，请先清理`);
    const script = scriptMatches.length === 1 ? scriptMatches[0] : null;

    const dmMatches = dmName ? dms.get(dmName.toLowerCase()) || [] : [];
    if (dmName && dmMatches.length === 0) errors.push(history ? `本店没有 DM「${dmName}」，请先在 DM 管理里添加（离职 DM 可停用后保留）` : `本店没有启用中的 DM「${dmName}」`);
    if (dmMatches.length > 1) errors.push(`DM「${dmName}」有重名，请先改为唯一昵称`);
    const dm = dmMatches.length === 1 ? dmMatches[0] : null;

    const priceValue = normalizeMoney(get('price'));
    const price = priceValue == null ? script?.price ?? null : priceValue;
    if (price != null && (Number.isNaN(price) || price < 0 || price > 100000000)) errors.push('价格必须是 0–1000000 元的数字');
    else if (price == null) errors.push('价格不能为空');

    // 历史记录的 DM 可能已经离职或剧本权限已变更，不按当前权限拦截。
    if (!history && script && dm && !script.dm_ids.includes(dm.user_id)) errors.push(`${dm.nickname} 没有《${script.name}》的开本权限，请先在剧本设置里勾选`);
    if (!history && status !== 'completed' && date && date < todayShanghai()) warnings.push('日期已经过去，确认这是要补录的待开场场次吗');

    const key = dm && date && time ? `${dm.user_id}|${date}|${time}` : null;
    if (key && keyCounts.get(`${dmName.toLowerCase()}|${date}|${time}`) > 1) errors.push('同一文件里同一 DM、同一时间出现多次');
    const existing = key ? existingByKey.get(key) || [] : [];
    let action = 'create';
    let sessionId = null;
    const activeExisting = existing.find((row) => ['draft', 'confirmed', 'recruiting'].includes(row.status));
    // 已取消/已作废的场次不占用时段，可以重新排；已完成场次仍然防重复导入。
    const blocking = existing.filter((row) => !['cancelled', 'voided'].includes(row.status));

    if (history) {
      if (blocking.length) errors.push(`该 DM 在该时间已有场次（${STATUS_TEXT[blocking[0].status] || blocking[0].status}），可能已经导入过，请先核对`);
      else action = 'record';
    } else if (status === 'completed') {
      if (blocking.length) errors.push('该 DM 在该时间已有场次，不能重复导入已完成记录');
      else if (dm && !commissioned.has(dm.user_id)) errors.push(`请先为 ${dm.nickname} 设置提成规则（没有提成可设为 0），再导入已完成场次`);
      else action = 'complete';
    } else if (activeExisting) {
      if (activeExisting.has_payments || activeExisting.has_commission) errors.push('该场次已有财务记录，不能覆盖');
      else if (activeExisting.joined > expected) errors.push(`该场次已有 ${activeExisting.joined} 名玩家，预计人数不能小于它`);
      else if (activeExisting.type === 'recruitment' && type === 'normal' && activeExisting.pending > 0) errors.push('该拼场还有待处理报名，不能改成普通场次');
      else {
        action = 'update';
        sessionId = activeExisting.id;
      }
    } else if (blocking.length) {
      errors.push(`该时间已有${STATUS_TEXT[blocking[0].status] || blocking[0].status}场次，不能覆盖`);
    }

    const row = finishRow({
      rowNumber: item.rowNumber,
      sheetName: table.sheetName,
      action,
      title: `${date || '?'} ${time || '?'} · ${scriptName ? `《${scriptName}》` : '未填剧本'} · ${dmName || '未填DM'}`,
      detail: `${expected ?? '?'}人 · ${moneyText(price)}/人 · ${history ? '历史补录' : status === 'completed' ? '已完成' : STATUS_TEXT[status] || ''}`,
      errors,
      warnings,
      data: { date, time, scriptId: script?.script_id || null, dmId: dm?.user_id || null, scriptName, dmName, expected, price, type, status, note, sessionId, participants: [] },
      detailKey: date && time && scriptName ? sessionDetailKey(date, time, scriptName, dmName) : null,
    });
    rows.push(row);
    if (row.detailKey) {
      if (!mainByDetail.has(row.detailKey)) mainByDetail.set(row.detailKey, []);
      mainByDetail.get(row.detailKey).push(row);
    }
  }

  // 玩家明细：只有“已完成”场次需要，且必须和主表逐场对上。
  const detailProblems = [];
  if (detailTable) {
    for (const item of detailTable.data) {
      const get = (key) => cellValue(item.cells, detailTable.map, key);
      const date = normalizeDate(get('date'));
      const time = normalizeTime(get('time'));
      const scriptName = get('script');
      const dmName = get('dm');
      const nickname = get('player');
      if (!date || !time || !scriptName || !nickname) {
        detailProblems.push({ row: item.rowNumber, message: '玩家明细缺少日期、时间、剧本或玩家昵称' });
        continue;
      }
      if (nickname.length > 40) {
        detailProblems.push({ row: item.rowNumber, message: '玩家昵称最多 40 字' });
        continue;
      }
      const key = sessionDetailKey(date, time, scriptName, dmName);
      let candidates = mainByDetail.get(key) || [];
      if (!dmName) {
        const loose = rows.filter((row) => row.data.date === date && row.data.time === time && row.data.scriptName.toLowerCase() === scriptName.toLowerCase());
        candidates = loose;
      }
      if (candidates.length === 0) {
        detailProblems.push({ row: item.rowNumber, message: `玩家明细找不到对应的开本记录：${date} ${time}《${scriptName}》${dmName || ''}` });
        continue;
      }
      if (candidates.length > 1) {
        detailProblems.push({ row: item.rowNumber, message: `同一时间同一剧本有多个 DM，请在玩家明细的 DM 列写明：${date} ${time}《${scriptName}》` });
        continue;
      }
      const target = candidates[0];
      if (target.data.status !== 'completed') {
        target.errors.push(`玩家明细第 ${item.rowNumber} 行属于未完成场次，只有已完成场次需要玩家明细`);
        continue;
      }
      target.data.detailRows = (target.data.detailRows || 0) + 1;
      const dueInput = normalizeMoney(get('due'));
      const actualInput = normalizeMoney(get('actual'));
      let due = dueInput;
      let actual = actualInput;
      if (history) {
        // 历史补录允许只填名单：应收按场次价格补齐，实收按应收补齐，仅作存档参考。
        if (due == null || Number.isNaN(due)) due = target.data.price;
        if (actual == null || Number.isNaN(actual)) actual = due;
      }
      const discountValue = normalizeMoney(get('discount'));
      const method = normalizeMethod(get('method'));
      const phone = get('phone').slice(0, 30);
      const note = get('note');
      const errors = [];
      if (note.length > 500) errors.push('备注最多 500 字');
      if (due == null || Number.isNaN(due) || due < 0 || due > 100000000) errors.push('应收金额无效');
      if (actual == null || Number.isNaN(actual) || actual < 0 || actual > 100000000) errors.push('实收金额无效');
      if (get('discount') && (discountValue == null || Number.isNaN(discountValue) || discountValue < 0)) errors.push('优惠金额无效');
      if (method == null) errors.push('支付方式只能填写 微信 / 支付宝 / 现金 / 余额 / 其他');
      let discount = discountValue;
      if (!errors.length) {
        if (discount == null) discount = due - actual;
        if (discount < 0) errors.push('实收不能大于应收');
        else if (due !== actual + discount) errors.push('应收必须等于实收加优惠');
        else if (discount > 0 && !note) errors.push('有优惠时必须在备注里填写优惠原因');
      }
      const matches = customers.get(nickname.toLowerCase()) || [];
      if (matches.length > 1) errors.push(`本店有多个昵称相同的玩家「${nickname}」，请先改成唯一昵称`);
      const player = matches.length === 1 ? matches[0] : null;
      if (errors.length) {
        target.errors.push(`玩家明细第 ${item.rowNumber} 行：${[...new Set(errors)].join('；')}`);
        continue;
      }
      target.data.participants.push({
        rowNumber: item.rowNumber,
        nickname,
        userId: player?.id || null,
        phone,
        due,
        actual,
        discount,
        method,
        note,
        balance: player ? Number(player.balance) : 0,
        isNew: !player,
      });
    }
  }

  // 逐场校验玩家明细，并检查余额支付。
  const usedBalance = new Map();
  for (const row of rows) {
    const data = row.data;
    if (data.status === 'completed') {
      if (!history) {
        if (!detailTable) {
          row.errors.push('已完成场次必须同时提供「玩家明细」工作表');
        } else if (!data.participants.length && !row.errors.length) {
          row.errors.push(data.detailRows ? '玩家明细没有一行通过校验' : '已完成场次没有对应的玩家明细');
        }
      }
      if (data.expected != null && data.participants.length > data.expected) row.errors.push(`预计人数 ${data.expected} 小于玩家明细 ${data.participants.length} 人`);
      const seen = new Set();
      const seenNames = new Set();
      for (const participant of data.participants) {
        const nameKey = participant.nickname.trim().toLowerCase();
        if (seenNames.has(nameKey)) row.errors.push(`玩家「${participant.nickname}」在同一场次重复出现`);
        seenNames.add(nameKey);
        if (participant.userId) {
          if (seen.has(participant.userId)) row.errors.push(`玩家「${participant.nickname}」在同一场次重复出现`);
          seen.add(participant.userId);
        }
        if (!history && participant.method === 'balance' && participant.actual > 0) {
          const key = participant.userId || `new:${participant.nickname}`;
          const used = usedBalance.get(key) || 0;
          if (!participant.userId) row.errors.push(`新玩家「${participant.nickname}」没有余额，不能使用余额支付`);
          else if (participant.balance - used < participant.actual) row.errors.push(`玩家「${participant.nickname}」余额不足（可用 ${moneyText(participant.balance - used)}，需要 ${moneyText(participant.actual)}）`);
          usedBalance.set(key, used + participant.actual);
        }
      }
      if (data.participants.some((participant) => participant.isNew)) {
        row.warnings.push(`将新建玩家：${data.participants.filter((participant) => participant.isNew).map((participant) => participant.nickname).join('、')}`);
      }
      if (data.participants.length) {
        const playerTotal = data.participants.reduce((sum, participant) => sum + participant.actual, 0);
        row.detail += ` · ${history ? '存档实收' : '实收'} ${moneyText(playerTotal)} / ${data.participants.length}人`;
      }
    } else if (data.participants.length) {
      row.errors.push('只有已完成场次才能填写玩家明细');
    }
    finishRow(row);
  }

  for (const problem of detailProblems) {
    rows.push({
      rowNumber: problem.row,
      sheetName: detailTable?.sheetName || '玩家明细',
      action: 'error',
      title: `玩家明细第 ${problem.row} 行`,
      detail: '',
      errors: [problem.message],
      warnings: [],
      data: {},
    });
  }

  return {
    kind: 'sessions',
    mode,
    sheetName: table.sheetName,
    rows,
    summary: summaryOf(rows, {
      ignored: table.ignored + (detailTable?.ignored || 0),
      players: rows.reduce((sum, row) => sum + (row.data.participants?.length || 0), 0),
      playersNew: rows.reduce((sum, row) => sum + (row.data.participants?.filter((participant) => participant.isNew).length || 0), 0),
    }),
    canCommit: rows.length > 0 && rows.every((row) => !row.errors.length),
  };
}

export async function planImport({ tx, storeId, kind, workbook, mode }) {
  if (kind === 'scripts') return planScripts(tx, storeId, workbook);
  if (kind === 'sessions') return planSessions(tx, storeId, workbook, { mode });
  throw new HttpError(400, '不支持的导入类型');
}

export function previewImport(plan, { fileName, format } = {}) {
  return {
    ok: true,
    kind: plan.kind,
    mode: plan.mode || '',
    file_name: fileName || '',
    format: format || '',
    sheet_name: plan.sheetName,
    summary: plan.summary,
    can_commit: plan.canCommit,
    ...publicRows(plan.rows),
  };
}

/* ---------------- 写入 ---------------- */

async function audit(tx, { storeId, userId, action, targetId, detail }) {
  await tx.query(
    `insert into public.audit_logs (store_id, operator_id, action, target_type, target_id, after_data)
     values ($1, $2, $3, '导入批次', $4, $5::jsonb)`,
    [storeId, userId, action, targetId, JSON.stringify(detail)],
  );
}

async function commitScripts(tx, { storeId, userId, plan }) {
  let created = 0;
  let updated = 0;
  let listings = 0;
  let currentRow = null;
  try {
  for (const row of plan.rows) {
    currentRow = row;
    if (row.errors.length) throw new HttpError(400, `第 ${row.rowNumber} 行：${row.errors[0]}`);
    const data = row.data;
    let scriptId = data.scriptId;
    if (!scriptId) {
      const inserted = await tx.query(
        `insert into public.scripts (name, players, duration, type, difficulty, gender, publisher, intro, cover)
         values ($1, $2, $3, $4, coalesce($5, '进阶'), coalesce($6, '不限'), coalesce($7, '未知'), coalesce($8, ''), 0)
         returning id`,
        [data.name, data.players, data.duration, data.type, data.difficulty, data.gender, data.publisher, data.intro],
      );
      scriptId = inserted.rows[0].id;
      created += 1;
    } else if (data.publicChanges) {
      const changed = await tx.query(
        `update public.scripts set
           players = coalesce($2, players), duration = coalesce($3, duration), type = coalesce($4, type),
           difficulty = coalesce($5, difficulty), gender = coalesce($6, gender),
           publisher = coalesce($7, publisher), intro = coalesce($8, intro), updated_at = now()
         where id = $1 and not exists
           (select 1 from public.store_scripts ss where ss.script_id = $1 and ss.store_id <> $9)
         returning id`,
        [scriptId, data.players, data.duration, data.type, data.difficulty, data.gender, data.publisher, data.intro, storeId],
      );
      if (!changed.rows[0]) throw new HttpError(409, `第 ${row.rowNumber} 行：该剧本已被其他门店使用，请刷新后只导入本店设置`);
    }
    if (data.scriptId) updated += 1;
    const listing = await tx.query(
      `insert into public.store_scripts (store_id, script_id, price, dm_ids, visible, is_new)
       values ($1, $2, $3, coalesce($4, '{}'::text[]), coalesce($5, true), coalesce($6, false))
       on conflict (store_id, script_id) do update set
         price = excluded.price,
         dm_ids = coalesce($4, public.store_scripts.dm_ids),
         visible = coalesce($5, public.store_scripts.visible),
         is_new = coalesce($6, public.store_scripts.is_new),
         updated_at = now()
       returning (xmax = 0) as inserted`,
      [storeId, scriptId, data.price, data.dmIds, data.visible, data.isNew],
    );
    listings += listing.rows[0]?.inserted ? 1 : 0;
  }
  } catch (error) {
    throw rowFailure(currentRow, error);
  }
  await audit(tx, {
    storeId,
    userId,
    action: '批量导入剧本',
    targetId: `剧本导入 · ${plan.sheetName}`,
    detail: { file: plan.sheetName, rows: plan.rows.length, created, updated, listings },
  });
  return { imported: plan.rows.length, created, updated, listings };
}

async function command(tx, storeId, action, payload) {
  await tx.query('select public.demo_command($1, $2, $3, $4::jsonb)', ['admin', storeId, action, JSON.stringify(payload)]);
}

async function findCreatedSession(tx, storeId, data) {
  const result = await tx.query(
    `select id from public.sessions
     where store_id = $1 and dm_id = $2 and date = $3::date and time = $4::time
       and status in ('draft', 'recruiting', 'confirmed')
     order by created_at desc, id desc limit 1`,
    [storeId, data.dmId, data.date, data.time],
  );
  if (!result.rows[0]) throw new HttpError(500, '场次写入后未能读取，整批已回滚');
  return result.rows[0].id;
}

async function ensureImportPlayer(tx, storeId, participant, createdPlayers, counter) {
  if (participant.userId) return participant.userId;
  const cacheKey = participant.nickname.trim().toLowerCase();
  if (createdPlayers.has(cacheKey)) {
    participant.userId = createdPlayers.get(cacheKey);
    return participant.userId;
  }
  await command(tx, storeId, 'player', { store_id: storeId, nickname: participant.nickname, phone: participant.phone, wechat: '' });
  const found = await tx.query(
    `select c.user_id from public.store_customers c join public.users u on u.id = c.user_id
     where c.store_id = $1 and lower(trim(u.nickname)) = lower($2)
     order by c.created_at desc, c.id desc limit 1`,
    [storeId, participant.nickname],
  );
  const playerId = found.rows[0]?.user_id;
  if (!playerId) throw new HttpError(500, `玩家「${participant.nickname}」创建后未能读取，整批已回滚`);
  createdPlayers.set(cacheKey, playerId);
  participant.userId = playerId;
  counter.created += 1;
  return playerId;
}

async function commitSessions(tx, { storeId, userId, plan }) {
  let created = 0;
  let updated = 0;
  let completed = 0;
  const playerCounter = { created: 0 };
  const createdPlayers = new Map();
  let currentRow = null;
  try {
  for (const row of plan.rows) {
    currentRow = row;
    if (row.errors.length) throw new HttpError(400, `第 ${row.rowNumber} 行：${row.errors[0]}`);
    const data = row.data;
    const base = {
      store_id: storeId,
      script_id: data.scriptId,
      dm_id: data.dmId,
      date: data.date,
      time: data.time,
      expected: data.expected,
      price: data.price,
      type: data.type,
      note: data.note,
    };
    if (row.action === 'update') {
      await command(tx, storeId, 'session_update', {
        ...base,
        session_id: data.sessionId,
        status: data.status === 'draft' ? 'draft' : 'active',
      });
      updated += 1;
      continue;
    }
    await command(tx, storeId, 'session', { ...base, status: data.status === 'draft' ? 'draft' : 'active' });
    created += 1;
    if (data.status !== 'completed') continue;
    const sessionId = await findCreatedSession(tx, storeId, data);
    for (const participant of data.participants) {
      const playerId = await ensureImportPlayer(tx, storeId, participant, createdPlayers, playerCounter);
      await command(tx, storeId, 'participant', {
        session_id: sessionId,
        user_id: playerId,
        due: participant.due,
        note: participant.note,
      });
    }
    const participants = await tx.query(
      'select id, user_id from public.session_participants where session_id = $1',
      [sessionId],
    );
    const byUser = new Map(participants.rows.map((item) => [item.user_id, item.id]));
    const settleRows = data.participants.map((participant) => ({
      id: byUser.get(participant.userId),
      actual: participant.actual,
      discount: participant.discount,
      note: participant.note,
      payments: participant.actual > 0 ? [{ method: participant.method, amount: participant.actual }] : [],
    }));
    for (const item of settleRows) if (!item.id) throw new HttpError(500, '玩家记录读取失败，整批已回滚');
    await command(tx, storeId, 'settle', { session_id: sessionId, rows: settleRows });
    completed += 1;
  }
  } catch (error) {
    throw rowFailure(currentRow, error);
  }
  await audit(tx, {
    storeId,
    userId,
    action: '批量导入开本记录',
    targetId: `开本导入 · ${plan.sheetName}`,
    detail: { file: plan.sheetName, rows: plan.rows.length, created, updated, completed, playersCreated: playerCounter.created },
  });
  return { imported: plan.rows.length, created, updated, completed, players_created: playerCounter.created };
}

// 历史补录只写场次和玩家名单：不生成 session_payments、不扣余额、不算提成。
async function commitHistorySessions(tx, { storeId, userId, plan }) {
  let created = 0;
  let participants = 0;
  const playerCounter = { created: 0 };
  const createdPlayers = new Map();
  let currentRow = null;
  try {
    for (const row of plan.rows) {
      currentRow = row;
      if (row.errors.length) throw new HttpError(400, `第 ${row.rowNumber} 行：${row.errors[0]}`);
      const data = row.data;
      const inserted = await tx.query(
        `insert into public.sessions
           (store_id, script_id, dm_id, date, time, expected, price, type, status, note, completed_at, record_only)
         values ($1, $2, $3, $4::date, $5::time, $6, $7, $8, 'completed', $9,
                 ($4::date + $5::time) at time zone 'Asia/Shanghai', true)
         returning id`,
        [storeId, data.scriptId, data.dmId, data.date, data.time, data.expected, data.price, data.type, data.note],
      );
      const sessionId = inserted.rows[0]?.id;
      if (!sessionId) throw new HttpError(500, '场次写入后未能读取，整批已回滚');
      for (const participant of data.participants) {
        const playerId = await ensureImportPlayer(tx, storeId, participant, createdPlayers, playerCounter);
        await tx.query(
          `insert into public.session_participants (session_id, user_id, due, actual, discount, note)
           values ($1, $2, $3, $4, $5, $6)`,
          [sessionId, playerId, participant.due, participant.actual, participant.discount, participant.note],
        );
        participants += 1;
      }
      created += 1;
    }
  } catch (error) {
    throw rowFailure(currentRow, error);
  }
  await audit(tx, {
    storeId,
    userId,
    action: '补录历史开本记录',
    targetId: `历史开本导入 · ${plan.sheetName}`,
    detail: {
      file: plan.sheetName,
      rows: plan.rows.length,
      created,
      participants,
      playersCreated: playerCounter.created,
      recordOnly: true,
    },
  });
  return {
    imported: plan.rows.length,
    created,
    updated: 0,
    completed: 0,
    recorded: created,
    participants,
    players_created: playerCounter.created,
  };
}

// 结算行需要执行阶段才确定的玩家记录 id，因此新建玩家时把 userId 回填到参与者对象。

function rowFailure(currentRow, error) {
  if (error instanceof HttpError) return error;
  const prefix = currentRow?.rowNumber ? `第 ${currentRow.rowNumber} 行：` : '';
  if (error?.code === '23505') return new HttpError(409, `${prefix}数据已存在，可能是同一时段或重复记录，请刷新后核对`);
  if (error?.code === '23503') return new HttpError(400, `${prefix}关联数据不存在，请刷新后重试`);
  if (error?.code === '23514' || error?.code === '22P02') return new HttpError(400, `${prefix}数据不符合要求，请检查金额、人数和日期`);
  return new HttpError(400, `${prefix}${error?.message || '写入失败'}`);
}

export async function commitImport({ tx, storeId, userId, plan }) {
  if (!plan.canCommit) {
    const failed = plan.rows.find((row) => row.errors.length);
    throw new HttpError(400, failed ? `第 ${failed.rowNumber} 行：${failed.errors[0]}` : '导入内容未通过校验');
  }
  await tx.query("select pg_advisory_xact_lock(20261121)");
  if (plan.kind === 'scripts') return commitScripts(tx, { storeId, userId, plan });
  if (plan.mode === 'history') return commitHistorySessions(tx, { storeId, userId, plan });
  return commitSessions(tx, { storeId, userId, plan });
}

/* ---------------- 模板 ---------------- */

export function templateSheets(kind) {
  if (kind === 'scripts') {
    return [
      {
        name: '本店剧本',
        rows: [SCRIPT_SPEC.map((column) => column.label)],
      },
      {
        name: '填写说明',
        rows: [
          ['字段', '说明'],
          ['剧本名称', '必填。同名剧本更新本店设置；只有未被其他门店使用时才能改公共资料。'],
          ['人数 / 时长 / 类型', '新剧本必填；已存在的剧本留空表示保留原值。人数 1–30，时长按小时填整数。'],
          ['门店价格', '必填，单位元，例如 128 或 128.50。'],
          ['可开DM', '填写本店 DM 昵称，多个用顿号分隔；已有剧本留空表示保留原设置，新剧本留空则导入后再指定。'],
          ['是否展示 / 是否新本', '填 是 / 否，留空默认展示、非新本。'],
          ['示例行（只作参考，不要复制到数据表）', '示例剧本 / 6 / 5 / 推理 / 进阶 / 不限 / 示例发行 / 一句简介 / 128 / 是 / 否 / 王DM、李DM'],
        ],
      },
    ];
  }
  if (kind === 'sessions') {
    return [
      {
        name: '开本记录',
        rows: [SESSION_SPEC.map((column) => column.label)],
      },
      {
        name: '玩家明细',
        rows: [DETAIL_SPEC.map((column) => column.label)],
      },
      {
        name: '填写说明',
        rows: [
          ['场景', '怎么填'],
          ['历史记录', '在「场次管理 → 导入历史记录」使用：只补录场次和玩家名单，不生成收款、余额流水和提成。'],
          ['本月结算', '在「场次管理 → 导入本月记录」使用：只接受本月日期，按正常结算生成支付、余额流水和 DM 提成。'],
          ['待开场场次', '状态填「待开场」或「草稿」，玩家明细可以整张留空。仅用于本月结算。'],
          ['已完成场次', '状态填「已完成」，必须在「玩家明细」里逐人填写应收、实收和支付方式。历史记录可整张留空。'],
          ['状态留空', '本月结算：过去日期按「已完成」、今天及以后按「待开场」处理。历史记录：一律按已完成存档。'],
          ['玩家明细匹配', '按 日期 + 时间 + 剧本 匹配；同一时间同一剧本有多个 DM 时，必须填 DM 列。'],
          ['支付方式', '微信 / 支付宝 / 现金 / 余额 / 其他；余额支付会直接扣玩家余额（仅本月结算）。'],
          ['优惠', '留空时按 应收 − 实收 自动计算；填写时三者必须满足 应收 = 实收 + 优惠。'],
          ['历史记录金额', '玩家明细可只填昵称；应收按场次价格补齐，实收按应收补齐，只作存档参考，不影响账目。'],
          ['已完成与财务', '本月结算按正常流程生成支付、余额流水和 DM 提成；历史记录不生成任何财务记录。'],
          ['提成规则', '本月结算要求 DM 已有提成规则（没有提成可设为 0）；历史记录不要求。'],
          ['示例场次（只作参考，不要复制到数据表）', '2026-11-25 / 19:00 / 示例剧本 / 王DM / 6 / 128 / 普通场次 / 待开场 / 备注'],
          ['示例玩家（只作参考，不要复制到数据表）', '2026-11-25 / 19:00 / 示例剧本 / 王DM / 玩家甲 / 13800000000 / 128 / 128 / 0 / 现金 / 备注'],
        ],
      },
    ];
  }
  throw new HttpError(400, '不支持的模板类型');
}
