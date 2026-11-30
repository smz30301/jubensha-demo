import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { check, DEFAULT_ROOT } from '../tools/miniprogram-check.js'

const PROJECT_ROOT = fileURLToPath(new URL('../', import.meta.url))

function withCopy(mutate) {
  const dir = mkdtempSync(join(tmpdir(), 'mini-release-'))
  const root = join(dir, 'miniprogram')
  cpSync(DEFAULT_ROOT, root, { recursive: true })
  // project.private.config.json 是开发者工具在本机生成的私有文件，不属于发布产物；
  // 校验发布配置时应排除它，否则本机的 urlCheck: false 会污染结果。
  rmSync(join(root, 'project.private.config.json'), { force: true })
  try {
    mutate(root)
    return check({ root, release: true })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function setConfig(root, { mock = false, apiBase = 'https://api.jubensha.cn' } = {}) {
  writeFileSync(
    join(root, 'config.js'),
    `module.exports = {\n  MOCK: ${mock},\n  API_BASE: '${apiBase}',\n  TIMEOUT: 8000,\n  STORE_ID: 's1'\n}\n`,
  )
}

function setProject(root, { appid = 'wx1a2b3c4d5e6f7890', urlCheck = true } = {}) {
  const file = join(root, 'project.config.json')
  const project = JSON.parse(readFileSync(file, 'utf8'))
  project.appid = appid
  project.setting = { ...project.setting, urlCheck }
  writeFileSync(file, JSON.stringify(project, null, 2))
}

test('本地演示配置仍通过基础检查', () => {
  const result = check()
  assert.deepEqual(result.failures, [])
  assert.ok(result.pages >= 7)
})

test('仓库当前演示配置无法通过发布校验，并逐项说明', () => {
  const { failures } = check({ release: true })
  const text = failures.join('\n')
  assert.match(text, /MOCK 必须为 false/)
  assert.match(text, /API_BASE 仍是示例或本机地址/)
  assert.match(text, /urlCheck 必须为 true/)
})

test('安全的模拟正式配置可以通过发布校验', () => {
  const result = withCopy((root) => {
    setConfig(root)
    setProject(root)
  })
  assert.deepEqual(result.failures, [])
})

test('关闭合法域名校验会被拦住', () => {
  const { failures } = withCopy((root) => {
    setConfig(root)
    setProject(root, { urlCheck: false })
  })
  assert.ok(failures.some((item) => item.includes('urlCheck 必须为 true')), failures.join('\n'))
})

test('示例域名、HTTP 与无效 AppID 都会被拦住', () => {
  const { failures } = withCopy((root) => {
    setConfig(root, { apiBase: 'http://api.example.com' })
    setProject(root, { appid: 'wx0000000000000000' })
  })
  const text = failures.join('\n')
  assert.match(text, /必须使用 https/)
  assert.match(text, /appid 不是有效的小程序 AppID/)
})

test('小程序端内置 AppSecret 会被拦住', () => {
  const { failures } = withCopy((root) => {
    setConfig(root)
    setProject(root)
    writeFileSync(
      join(root, 'utils/format.js'),
      readFileSync(join(root, 'utils/format.js'), 'utf8') + "\nconst APP_SECRET = 'not-a-real-secret'\n",
    )
  })
  assert.ok(failures.some((item) => item.includes('敏感信息')), failures.join('\n'))
})

test('接入微信支付会被拦住（工具类定位，不收款）', () => {
  const { failures } = withCopy((root) => {
    setConfig(root)
    setProject(root)
    writeFileSync(
      join(root, 'utils/format.js'),
      readFileSync(join(root, 'utils/format.js'), 'utf8') +
        "\nfunction pay(order) { wx.requestPayment({ timeStamp: order.timeStamp }) }\n",
    )
  })
  assert.ok(failures.some((item) => item.includes('不接入在线支付')), failures.join('\n'))
})

test('页面文案说明到店结算，不引导加个人微信', () => {
  const profile = readFileSync(join(PROJECT_ROOT, 'miniprogram/pages/profile/profile.wxml'), 'utf8')
  const session = readFileSync(join(PROJECT_ROOT, 'miniprogram/pages/session/session.wxml'), 'utf8')
  const home = readFileSync(join(PROJECT_ROOT, 'miniprogram/pages/home/home.wxml'), 'utf8')
  assert.match(profile, /充值与消费均到店办理/)
  assert.match(profile, /小程序不收款|不提供在线充值/)
  assert.match(session, /报名免费，费用到店结算/)
  assert.match(home, /bindtap="goRecruitment"/)
  for (const text of [profile, session, home]) {
    assert.doesNotMatch(text, /添加.{0,4}微信|扫码加微信/)
  }
})

test('登录页只在演示模式声明本机存储', () => {
  const wxml = readFileSync(join(PROJECT_ROOT, 'miniprogram/pages/login/login.wxml'), 'utf8')
  const localClaim = wxml.split('\n').filter((line) => line.includes('仅保存在本机'))
  assert.equal(localClaim.length, 1)
  assert.match(localClaim[0], /wx:if="\{\{mock\}\}"/)
  assert.match(wxml, /wx:else[^>]*>登录即表示同意门店服务规则。/)
})
