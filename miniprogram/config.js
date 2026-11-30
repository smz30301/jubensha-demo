// 微信小程序无法访问 Supabase 域名（域名需 ICP 备案），正式环境由自建 API 提供数据。
// 后端就绪后把 MOCK 改为 false，并填写已备案的 HTTPS API 域名。
// STORE_ID 是唯一门店标识：小程序所有取数都按门店过滤，不再按城市取数。
module.exports = {
  MOCK: true,
  API_BASE: 'https://api.example.com',
  TIMEOUT: 8000,
  STORE_ID: 's1'
}
