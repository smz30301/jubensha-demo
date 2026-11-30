import { readFile, readdir } from 'node:fs/promises';

const root = new URL('../../', import.meta.url);

const BOOTSTRAP = `
create schema if not exists auth;
create table if not exists auth.users(id uuid primary key);
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('app.auth_id', true), '')::uuid
$$;
do $roles$
declare
  missing text;
  can_create boolean;
begin
  select coalesce(rolsuper or rolcreaterole, false) into can_create
  from pg_roles where rolname = current_user;

  foreach missing in array array['anon', 'authenticated'] loop
    if not exists (select 1 from pg_roles where rolname = missing) then
      if can_create then
        execute format('create role %I nologin', missing);
      else
        raise exception 'ROLES_MISSING: 数据库角色 % 不存在。请用 PostgreSQL 管理员执行 create role % nologin; 后重试', missing, missing;
      end if;
    end if;
  end loop;
end $roles$;
`;

async function exists(db, table) {
  const result = await db.query('select to_regclass($1) is not null as ok', [table]);
  return Boolean(result.rows[0]?.ok);
}

async function applyFile(db, relative) {
  const sql = await readFile(new URL(relative, root), 'utf8');
  await db.exec(sql);
}

export async function prepareDatabase(db, { seedDemo = false } = {}) {
  await db.exec(BOOTSTRAP);

  const hasUsers = await exists(db, 'public.users');
  if (hasUsers && !(await exists(db, 'app_private.command_requests'))) {
    throw new Error('现有数据库不是 V1 部署结构（缺少 command_requests），请使用空库或先按部署指南迁移');
  }
  if (!hasUsers) {
    await applyFile(db, 'supabase/deploy/01_schema.sql');
    await applyFile(db, 'supabase/deploy/02_permissions_rls.sql');
  }

  const migrations = new URL('database/migrations/', root);
  let files = [];
  try {
    files = (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort();
  } catch {
    files = [];
  }
  for (const file of files) await applyFile(db, `database/migrations/${file}`);

  if (seedDemo) {
    const count = await db.query('select count(*)::int as n from public.users');
    if (!count.rows[0].n) await applyFile(db, 'database/seed.sql');
  }
}
