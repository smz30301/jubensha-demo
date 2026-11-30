const { API_BASE, TIMEOUT } = require('../config')

const SESSION_KEY = 'theater-session-v1'

function getSession() {
  try {
    return wx.getStorageSync(SESSION_KEY) || null
  } catch (e) {
    return null
  }
}

function saveSession(session) {
  try {
    wx.setStorageSync(SESSION_KEY, session)
  } catch (e) {}
}

function clearSession() {
  try {
    wx.removeStorageSync(SESSION_KEY)
  } catch (e) {}
}

function messageOf(data) {
  if (!data) return ''
  return data.message || data.error || data.msg || ''
}

function request(path, options) {
  const opts = options || {}
  const session = getSession()
  if (opts.auth !== false && (!session || !session.token)) {
    return Promise.reject(new Error('请先登录'))
  }
  return new Promise((resolve, reject) => {
    wx.request({
      url: API_BASE + path,
      method: opts.method || 'GET',
      data: opts.data,
      timeout: TIMEOUT,
      header: Object.assign(
        { 'Content-Type': 'application/json' },
        opts.auth !== false && session ? { Authorization: 'Bearer ' + session.token } : {}
      ),
      success(res) {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(res.data)
          return
        }
        if (res.statusCode === 401) {
          clearSession()
          wx.reLaunch({ url: '/pages/login/login' })
        }
        const error = new Error(messageOf(res.data) || '请求失败（' + res.statusCode + '）')
        error.statusCode = res.statusCode
        reject(error)
      },
      fail() {
        reject(new Error('网络连接失败，请检查网络后重试'))
      }
    })
  })
}

function wxLogin() {
  return new Promise((resolve, reject) => {
    wx.login({
      success(res) {
        if (res.code) resolve(res.code)
        else reject(new Error('微信登录失败，请重试'))
      },
      fail() {
        reject(new Error('微信登录失败，请重试'))
      }
    })
  })
}

module.exports = { request, wxLogin, getSession, saveSession, clearSession, SESSION_KEY }
