const STATUS = {
  draft: '草稿',
  recruiting: '拼场中',
  confirmed: '已确认',
  completed: '已完成',
  cancelled: '已取消',
  voided: '已作废',
  pending: '待门店确认',
  rejected: '已拒绝'
}

const WEEK = ['日', '一', '二', '三', '四', '五', '六']

function pad(n) {
  return String(n).padStart(2, '0')
}

function today() {
  const d = new Date()
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
}

function offsetDate(days) {
  const d = new Date(Date.now() + days * 86400000)
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
}

function money(cents) {
  const n = Number(cents) || 0
  const sign = n < 0 ? '-' : ''
  const abs = Math.abs(n)
  return sign + '¥' + Math.floor(abs / 100) + '.' + pad(abs % 100)
}

function signedMoney(cents) {
  const n = Number(cents) || 0
  return (n > 0 ? '+' : '') + money(n)
}

function dateLabel(value) {
  if (!value) return ''
  const parts = String(value).split('-')
  if (parts.length !== 3) return value
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))
  return parts[1] + '月' + parts[2] + '日 周' + WEEK[d.getDay()]
}

function statusLabel(value) {
  return STATUS[value] || value
}

function initial(name) {
  return String(name || '客').slice(0, 1)
}

module.exports = { today, offsetDate, money, signedMoney, dateLabel, statusLabel, initial, pad }
