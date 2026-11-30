import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join, relative, resolve } from 'node:path'

export const DEFAULT_ROOT = fileURLToPath(new URL('../miniprogram/', import.meta.url))

const PLACEHOLDER_SUFFIXES = ['.example.com', '.example', '.test', '.invalid', '.local']
const SECRET_PATTERN = /(appsecret|app_secret|wechat_secret|jwt_secret|BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY)/i
const PAYMENT_PATTERN = /wx\.(requestPayment|requestOrderPayment|requestVirtualPayment)\s*\(/

function walk(dir, files) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full, files)
    else files.push(full)
  }
}

function readConfig(root, failures) {
  const file = join(root, 'config.js')
  const module = { exports: {} }
  try {
    new Function('module', 'exports', readFileSync(file, 'utf8'))(module, module.exports)
  } catch (error) {
    failures.push(`config.js: 无法解析 — ${error.message}`)
    return null
  }
  return module.exports
}

function validateApiBase(value, failures) {
  if (typeof value !== 'string' || !value.trim()) {
    failures.push('config.js: API_BASE 不能为空，必须是已备案的 HTTPS 域名')
    return
  }
  let url
  try {
    url = new URL(value)
  } catch {
    failures.push(`config.js: API_BASE 不是合法地址（${value}）`)
    return
  }
  if (url.protocol !== 'https:') failures.push('config.js: API_BASE 必须使用 https://，微信小程序不接受 HTTP')
  if (url.username || url.password) failures.push('config.js: API_BASE 不能包含账号或密码')
  const host = url.hostname.toLowerCase()
  const placeholder =
    host === 'localhost' ||
    host === '0.0.0.0' ||
    /^\d+\.\d+\.\d+\.\d+$/.test(host) ||
    host.includes(':') ||
    !host.includes('.') ||
    PLACEHOLDER_SUFFIXES.some((suffix) => host.endsWith(suffix))
  if (placeholder) failures.push(`config.js: API_BASE 仍是示例或本机地址（${host}），请换成已备案的真实域名`)
}

function readProject(root, name, failures) {
  const file = join(root, name)
  if (!existsSync(file)) {
    if (name === 'project.config.json') failures.push(`${name}: 缺失，微信开发者工具无法导入`)
    return null
  }
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    failures.push(`${name}: JSON 无效 — ${error.message}`)
    return null
  }
}

function validateRelease(root, failures) {
  const config = readConfig(root, failures)
  if (config) {
    if (config.MOCK !== false) failures.push('config.js: MOCK 必须为 false，正式版不能使用本地演示数据')
    validateApiBase(config.API_BASE, failures)
  }

  const project = readProject(root, 'project.config.json', failures)
  if (project) {
    const appid = String(project.appid || '')
    if (/^touristappid$/i.test(appid)) {
      failures.push('project.config.json: appid 还是游客占位 touristappid，请填入真实小程序 AppID')
    } else if (!/^wx[0-9a-f]{16}$/i.test(appid) || /^wx0{16}$/i.test(appid)) {
      failures.push(`project.config.json: appid 不是有效的小程序 AppID（wx + 16 位十六进制）——当前为 ${appid || '空'}`)
    }
    if (!project.setting || project.setting.urlCheck !== true) {
      failures.push('project.config.json: setting.urlCheck 必须为 true，正式上架不能关闭合法域名校验')
    }
  }

  const privateProject = readProject(root, 'project.private.config.json', failures)
  if (privateProject && privateProject.setting && privateProject.setting.urlCheck === false) {
    failures.push('project.private.config.json: 本地私有配置关闭了合法域名校验（urlCheck: false），会覆盖正式设置')
  }
}

export function check({ root = DEFAULT_ROOT, release = false } = {}) {
  const failures = []
  let checked = 0
  const files = []
  walk(root, files)

  for (const file of files) {
    const rel = relative(root, file)
    const text = readFileSync(file, 'utf8')

    if (file.endsWith('.json')) {
      checked++
      try {
        JSON.parse(text)
      } catch (error) {
        failures.push(`${rel}: JSON 无效 — ${error.message}`)
      }
      continue
    }
    if (file.endsWith('.js')) {
      checked++
      try {
        execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' })
      } catch (error) {
        if (error.code === 'EPERM' || /EPERM/.test(String(error.message))) {
          // 受限环境无法创建子进程时，退化为同进程语法解析（仍不执行代码）。
          try {
            new Function('module', 'exports', 'require', text)
          } catch (parseError) {
            failures.push(`${rel}: JS 语法错误 — ${parseError.message}`)
          }
        } else {
          failures.push(`${rel}: JS 语法错误 — ${String(error.stderr || error.message).trim()}`)
        }
      }
    }
    if (file.endsWith('.wxml')) {
      checked++
      const source = text.replace(/<!--[\s\S]*?-->/g, '')
      const stack = []
      const tag = /<(\/?)([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g
      let match
      while ((match = tag.exec(source))) {
        const [, closing, name, , selfClosing] = match
        if (selfClosing) continue
        if (closing) {
          const open = stack.pop()
          if (open !== name) {
            failures.push(`${rel}: 标签闭合不匹配（</${name}> 对应 <${open || '无'}>）`)
            break
          }
        } else {
          stack.push(name)
        }
      }
      if (stack.length) failures.push(`${rel}: 未闭合标签 ${stack.join(', ')}`)
    }

    if (SECRET_PATTERN.test(text)) {
      failures.push(`${rel}: 含有 AppSecret/私钥等敏感信息，小程序端不能内置任何密钥`)
    }
    if (PAYMENT_PATTERN.test(text)) {
      failures.push(`${rel}: 含有微信支付调用，本项目按工具类发布、不接入在线支付，费用到店结算`)
    }
  }

  const app = JSON.parse(readFileSync(join(root, 'app.json'), 'utf8'))
  for (const page of app.pages) {
    for (const ext of ['js', 'json', 'wxml', 'wxss']) {
      try {
        statSync(join(root, page + '.' + ext))
      } catch {
        failures.push(`app.json: 页面 ${page} 缺少 .${ext} 文件`)
      }
    }
  }
  const tabPages = (app.tabBar && app.tabBar.list ? app.tabBar.list : []).map((t) => t.pagePath)
  for (const page of tabPages) {
    if (!app.pages.includes(page)) failures.push(`app.json: tabBar 页面 ${page} 不在 pages 中`)
  }

  if (release) validateRelease(root, failures)

  return { failures, checked, pages: app.pages.length, tabs: tabPages.length }
}

function main() {
  const args = process.argv.slice(2)
  const release = args.includes('--release')
  const target = args.find((arg) => !arg.startsWith('--'))
  const { failures, checked, pages, tabs } = check({ root: target ? resolve(target) : DEFAULT_ROOT, release })
  const label = release ? '发布校验' : '检查'
  if (failures.length) {
    console.error(`小程序${label}失败（${failures.length} 项）：`)
    for (const item of failures) console.error(' - ' + item)
    if (release) console.error('\n当前配置只能本地演示，修复以上项目后才能提交体验版/正式版。')
    process.exit(1)
  }
  console.log(`小程序${label}通过：${checked} 个文件，${pages} 个页面，${tabs} 个 tab。`)
}

const entry = process.argv[1] ? resolve(process.argv[1]) : ''
const self = fileURLToPath(import.meta.url)
if (entry && entry.toLowerCase() === self.toLowerCase()) main()
