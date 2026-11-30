const RANK = { confirmed: 3, pending: 2, rejected: 1 }

// 被拒绝后可以重新报名，服务端会保留旧的 rejected 记录；同一场次只展示当前有效的一条。
function latestBySession(rows) {
  const latest = {}
  const order = []
  ;(rows || []).forEach((row) => {
    const prev = latest[row.session_id]
    if (!prev) order.push(row.session_id)
    if (!prev || (row.created_at && (!prev.created_at || row.created_at > prev.created_at)) ||
      ((!row.created_at && !prev.created_at || row.created_at === prev.created_at) &&
        (RANK[row.status] || 0) > (RANK[prev.status] || 0))) latest[row.session_id] = row
  })
  return order.map((id) => latest[id])
}

module.exports = { latestBySession }
