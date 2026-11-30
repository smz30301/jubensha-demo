const fmt = require('./format')

const WEEK = ['日', '一', '二', '三', '四', '五', '六']

function dateParts(value) {
  const parts = String(value || '').split('-')
  if (parts.length !== 3) return { day: '', month: '', week: '' }
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))
  return {
    day: parts[2],
    month: Number(parts[1]) + '月',
    week: '周' + (WEEK[d.getDay()] || '')
  }
}

function session(s) {
  const joined = Number(s.joined) || 0
  const expected = Number(s.expected) || 0
  const parts = dateParts(s.date)
  return Object.assign({}, s, {
    date_label: fmt.dateLabel(s.date),
    date_day: parts.day,
    date_month: parts.month,
    date_week: parts.week,
    price_label: fmt.money(s.price),
    status_label: fmt.statusLabel(s.status),
    cover: s.cover || 0,
    mark: fmt.initial(s.script_name),
    joined,
    left: Math.max(0, expected - joined),
    pct: expected ? Math.min(100, Math.round((joined / expected) * 100)) : 0
  })
}

function script(s) {
  return Object.assign({}, s, {
    cover: s.cover || 0,
    mark: fmt.initial(s.name),
    tags_label: (s.tags || []).join(' · '),
    price_label: s.price === undefined ? '' : fmt.money(s.price)
  })
}

module.exports = { session, script, dateParts }
