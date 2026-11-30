#!/usr/bin/env bash
# 部署后生产冒烟检查：健康接口、未登录拦截、演示登录关闭、CORS 不是通配。
# 用法：./smoke.sh https://你的域名
set -euo pipefail

BASE="${1:-http://127.0.0.1:8787}"

health="$(curl -fsS "$BASE/api/health")"
case "$health" in
  *'"ok":true'*) echo "健康检查通过" ;;
  *) echo "健康检查失败：$health"; exit 1 ;;
esac

code="$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/me/memberships")"
if [ "$code" != "401" ]; then
  echo "未登录访问个人接口返回 $code，应为 401"
  exit 1
fi
echo "未登录拦截通过"

dev_code="$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/auth/dev" \
  -H 'content-type: application/json' --data '{"user_id":"a1"}')"
if [ "$dev_code" != "403" ]; then
  echo "演示登录接口返回 $dev_code，生产环境应为 403"
  exit 1
fi
echo "演示登录已关闭"

cors="$(curl -s -o /dev/null -D - "$BASE/api/health" | tr -d '\r' \
  | awk 'tolower($1)=="access-control-allow-origin:" {print $2}')"
if [ "$cors" = "*" ]; then
  echo "CORS 仍为 *，生产环境应配置网页后台的具体地址"
  exit 1
fi
echo "CORS 检查通过：${cors:-未返回跨域头}"
