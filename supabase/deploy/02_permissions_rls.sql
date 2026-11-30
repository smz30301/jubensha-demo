-- V1 权限安装。仅在 01 成功后执行一次。失败整段回滚。
begin;
set local search_path = pg_catalog, pg_temp;

do $permissions$
declare
  t text;
  closed_roles text:='public, anon, authenticated';
begin
  if not exists(select 1 from pg_namespace n where n.nspname='app_private'
    and obj_description(n.oid,'pg_namespace')='jubensha:deploy:v1')
    or to_regprocedure('public.demo_read(text,text)') is null
    or to_regprocedure('public.demo_command(text,text,text,jsonb)') is null then
    raise exception 'PERMISSIONS_BLOCKED: 需要 01_schema.sql 的 V1 结构，不能套用到旧 schema';
  end if;
  if exists(select 1 from pg_roles where rolname='service_role') then
    closed_roles:=closed_roles||', service_role';
  end if;

  foreach t in array array['users','merchants','stores','store_members','store_customers','scripts','store_scripts',
    'sessions','session_participants','session_payments','recruitment_applications','balance_transactions',
    'commission_rules','commission_records','wage_adjustments','audit_logs','posts','comments','favorites','likes','reports'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on table public.%I from %s',t,closed_roles);
    -- 限制性策略使误加宽松策略或表 GRANT 后，客户端依然无法直接读取或写入业务行。
    execute format('create policy rpc_only on public.%I as restrictive for all to public using(false) with check(false)',t);
  end loop;

  alter table app_private.command_requests enable row level security;
  create policy rpc_only on app_private.command_requests as restrictive for all to public using(false) with check(false);
  execute format('revoke all on schema app_private from %s',closed_roles);
  execute format('revoke all on table app_private.command_requests from %s',closed_roles);
  execute format('revoke all on all functions in schema app_private from %s',closed_roles);
  execute format('revoke all on function public.demo_read(text,text), public.demo_command(text,text,text,jsonb) from %s',closed_roles);
end
$permissions$;

grant execute on function public.demo_read(text,text), public.demo_command(text,text,text,jsonb) to authenticated;
commit;

select 'PERMISSIONS_READY' as result;
