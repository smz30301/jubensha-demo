#!/usr/bin/env bash
# 每日 PostgreSQL 备份，默认保留 14 天。
# 用法：/opt/jubensha/server/deploy/backup.sh
# 凭据优先从环境变量读取；未设置时读取服务端 .env，避免把数据库密码写进 crontab 或命令行。
set -euo pipefail
umask 077

ENV_FILE="${ENV_FILE:-/opt/jubensha/server/.env}"
if [ -z "${DATABASE_URL:-}" ] && [ -f "$ENV_FILE" ]; then
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
fi
: "${DATABASE_URL:?请设置 DATABASE_URL，或确认 $ENV_FILE 中已配置}"

BACKUP_DIR="${BACKUP_DIR:-/var/backups/jubensha}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
STAMP="$(date +%F-%H%M%S)"
TARGET="$BACKUP_DIR/jubensha-$STAMP.dump"

mkdir -p "$BACKUP_DIR"
pg_dump "$DATABASE_URL" --no-owner --format=custom --file="$TARGET"

# 立刻校验备份可读，避免留下看似成功但损坏的文件。
pg_restore --list "$TARGET" >/dev/null
chmod 600 "$TARGET"

find "$BACKUP_DIR" -name 'jubensha-*.dump' -type f -mtime +"$RETENTION_DAYS" -delete
echo "备份完成：$TARGET（保留 ${RETENTION_DAYS} 天）"
