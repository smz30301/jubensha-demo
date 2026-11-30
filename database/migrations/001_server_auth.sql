-- 原生服务端接入：微信身份、员工账号，以及由 Node 服务设置的请求身份。
-- 可重复执行。Supabase 部署时同样适用（auth.uid() 已存在）。
begin;

alter table public.users add column if not exists wx_openid text;
alter table public.users add column if not exists wx_unionid text;
alter table public.users add column if not exists email text;
alter table public.users add column if not exists password_hash text;

create unique index if not exists users_wx_openid_key on public.users(wx_openid) where wx_openid is not null;
create unique index if not exists users_email_key on public.users(lower(email)) where email is not null;

-- 服务端在事务内 set_config('app.user_id', <业务用户 id>, true)。
-- 保留 auth.uid() 分支，Supabase 直连时行为不变。
create or replace function app_private.actor() returns text
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    nullif(current_setting('app.user_id', true), ''),
    (select id from public.users where auth_id = auth.uid())
  )
$$;

comment on function app_private.actor() is '当前业务用户：优先 app.user_id，其次 Supabase auth.uid()';

commit;
