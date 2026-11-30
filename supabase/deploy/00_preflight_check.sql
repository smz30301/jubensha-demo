-- V1 首次初始化预检。只读，可重复执行。在目标测试项目的 SQL Editor 整段运行。
begin read only;

do $preflight$
declare
  conflicts text;
  targets constant text[] := array[
    'users','merchants','stores','store_members','store_customers','scripts','store_scripts',
    'sessions','session_participants','session_payments','recruitment_applications','balance_transactions',
    'commission_rules','commission_records','wage_adjustments','audit_logs','posts','comments','favorites','likes','reports',
    'application_active','sessions_store_date','sessions_dm_date','sessions_dm_start_active',
    'participants_user','payments_session','transactions_customer','applications_session','commissions_dm',
    'audits_store','comments_post','reports_status','members_user','payments_participant','applications_user',
    'stores_merchant','customers_user_store','store_scripts_script','sessions_store_script','transactions_session','wage_dm_month',
    'sessions_id_store_key','sessions_store_dm_key','participants_session_id_key','transactions_reverses_key','transactions_source_key'
  ];
begin
  if current_setting('server_version_num')::int < 130000 then
    raise exception 'PREFLIGHT_BLOCKED: 需要 PostgreSQL 13 或更新版本的内置 UUID 生成函数';
  end if;
  if current_setting('server_encoding') <> 'UTF8' then
    raise exception 'PREFLIGHT_BLOCKED: 测试数据库应使用 UTF8';
  end if;
  if to_regclass('auth.users') is null or not exists (
      select 1 from pg_catalog.pg_proc where oid=to_regprocedure('auth.uid()') and prorettype='pg_catalog.uuid'::regtype
    ) or not exists (
      select 1 from pg_catalog.pg_attribute
      where attrelid=to_regclass('auth.users') and attname='id' and atttypid='pg_catalog.uuid'::regtype and not attisdropped
    ) then
    raise exception 'PREFLIGHT_BLOCKED: Auth 数据表、UUID 列或身份函数不可用，请确认目标是已就绪的 Supabase 项目';
  end if;
  if (select count(*) from pg_catalog.pg_roles where rolname in ('anon','authenticated') and not rolbypassrls and not rolsuper) <> 2 then
    raise exception 'PREFLIGHT_BLOCKED: 缺少正常的 anon/authenticated 角色，或角色可绕过 RLS';
  end if;
  if not has_schema_privilege(current_user,'public','CREATE') then
    raise exception 'PREFLIGHT_BLOCKED: 当前执行角色不能创建 public 业务对象';
  end if;

  select string_agg(label, ', ' order by label) into conflicts
  from (
    select distinct format('public.%I', c.relname) as label
    from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and (c.relname=any(targets) or c.relname=any(array(
      select t||'_pkey' from unnest(targets) as v(t)
    )) or c.relname=any(array[
      'users_auth_id_key','store_members_store_id_user_id_role_key','store_customers_store_id_user_id_key',
      'store_scripts_store_id_script_id_key','session_participants_session_id_user_id_key',
      'commission_rules_store_id_dm_id_key','commission_records_session_id_key','favorites_user_id_target_type_target_id_key',
      'likes_user_id_target_id_key'
    ]))
    union
    select format('public.%I (type)', t.typname)
    from pg_catalog.pg_type t join pg_catalog.pg_namespace n on n.oid=t.typnamespace
    where n.nspname='public' and t.typname=any(targets) and t.typrelid=0
    union
    select format('public.%I(%s)', p.proname, pg_catalog.pg_get_function_identity_arguments(p.oid))
    from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in ('demo_read','demo_command')
    union
    select 'schema app_private' where to_regnamespace('app_private') is not null
  ) as found_conflicts;

  if conflicts is not null then
    raise exception 'PREFLIGHT_BLOCKED: 已有同名对象：%', conflicts
      using hint='没有修改数据库。核对是否已有部署或选错项目；不得删除旧对象来强行初始化。';
  end if;
end
$preflight$;

select 'PREFLIGHT_OK' as result,
       current_database() as database_name,
       current_user as executor,
       current_setting('server_version') as postgres_version,
       (select count(*) from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
        where n.nspname='public' and c.relkind in ('r','p','v','m','f')) as existing_other_public_relations,
       (select count(*) from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
        where n.nspname='public') as existing_other_public_routines;

commit;
