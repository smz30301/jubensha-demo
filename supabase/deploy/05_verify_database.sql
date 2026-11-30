-- V1 验收。03 完成后可直接执行，04 完成后再执行一次。只读、可重复执行。
-- 这是结构和数据一致性检查，不能替代真实 Auth 用户的权限及并发验收。
begin isolation level repeatable read read only;
set local search_path = pg_catalog, pg_temp;

do $structure$
declare
  targets constant text[]:=array[
    'public.users','public.merchants','public.stores','public.store_members','public.store_customers',
    'public.scripts','public.store_scripts','public.sessions','public.session_participants','public.session_payments',
    'public.recruitment_applications','public.balance_transactions','public.commission_rules','public.commission_records',
    'public.wage_adjustments','public.audit_logs','public.posts','public.comments','public.favorites','public.likes',
    'public.reports','app_private.command_requests'
  ];
  functions constant text[]:=array[
    'app_private.actor()','app_private.platform()','app_private.admin(text)','app_private.assert(boolean,text)',
    'app_private.check_role(text,text)','app_private.ledger(text,text,bigint,text,text,text,text,text)',
    'app_private.audit(text,text,text,text,jsonb,jsonb)','app_private.touch_updated_at()',
    'public.demo_read(text,text)','public.demo_command(text,text,text,jsonb)'
  ];
  tracked_updates constant text[]:=array['users','merchants','stores','store_members','store_customers','scripts',
    'store_scripts','sessions','session_participants','recruitment_applications','commission_rules','posts','reports'];
  target text;
  rel oid;
  fn oid;
  role_name name;
  spec record;
  is_rpc boolean;
begin
  if not exists(select 1 from pg_namespace n where n.nspname='app_private'
    and obj_description(n.oid,'pg_namespace')='jubensha:deploy:v1') then
    raise exception 'VERIFY_FAILED: 未找到本包 V1 结构';
  end if;
  if (select count(*) from pg_roles where rolname in ('anon','authenticated') and not rolbypassrls and not rolsuper)<>2 then
    raise exception 'VERIFY_FAILED: anon/authenticated 无效或可绕过 RLS';
  end if;

  foreach target in array targets loop
    rel:=to_regclass(target);
    if not exists(select 1 from pg_class c where c.oid=rel and c.relkind='r' and c.relrowsecurity)
      or not exists(select 1 from pg_constraint c where c.conrelid=rel and c.contype='p' and c.convalidated) then
      raise exception 'VERIFY_FAILED: % 缺表、主键或 RLS',target;
    end if;
    if (select count(*) from pg_policy p where p.polrelid=rel)<>1
      or not exists(select 1 from pg_policy p where p.polrelid=rel and p.polname='rpc_only' and p.polcmd='*'
        and not p.polpermissive and p.polroles=array[0::oid]
        and pg_get_expr(p.polqual,rel)='false' and pg_get_expr(p.polwithcheck,rel)='false') then
      raise exception 'VERIFY_FAILED: % 的 rpc_only 策略不符合预期',target;
    end if;
    if exists(select 1 from pg_class c cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
      where c.oid=rel and a.grantee=0)
      or exists(select 1 from pg_attribute c cross join lateral aclexplode(c.attacl) a
      where c.attrelid=rel and a.grantee=0) then
      raise exception 'VERIFY_FAILED: % 存在 PUBLIC 表或列授权',target;
    end if;
    for role_name in select rolname from pg_roles where rolname in ('anon','authenticated','service_role') loop
      if has_table_privilege(role_name,rel,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        or has_any_column_privilege(role_name,rel,'SELECT,INSERT,UPDATE,REFERENCES') then
        raise exception 'VERIFY_FAILED: % 存在 % 的直接表访问权限',target,role_name;
      end if;
    end loop;
  end loop;

  for role_name in select rolname from pg_roles where rolname in ('anon','authenticated','service_role') loop
    if has_schema_privilege(role_name,'app_private','USAGE,CREATE') then
      raise exception 'VERIFY_FAILED: % 可直接访问 app_private',role_name;
    end if;
  end loop;
  if not has_schema_privilege('authenticated','public','USAGE') then
    raise exception 'VERIFY_FAILED: authenticated 缺少 public schema 的 USAGE，请检查项目 Data API 配置';
  end if;

  foreach target in array functions loop
    fn:=to_regprocedure(target);
    is_rpc:=target like 'public.%';
    if not exists(select 1 from pg_proc p where p.oid=fn and p.prosecdef=is_rpc
      and exists(select 1 from unnest(p.proconfig) c where replace(c,' ','')='search_path=pg_catalog,pg_temp')) then
      raise exception 'VERIFY_FAILED: % 不存在，或执行身份/search_path 不符',target;
    end if;
    if exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      where p.oid=fn and a.grantee=0) then
      raise exception 'VERIFY_FAILED: % 存在 PUBLIC 执行授权',target;
    end if;
    for role_name in select rolname from pg_roles where rolname in ('anon','authenticated','service_role') loop
      if has_function_privilege(role_name,fn,'EXECUTE') is distinct from (role_name='authenticated' and is_rpc)
        or has_function_privilege(role_name,fn,'EXECUTE WITH GRANT OPTION') then
        raise exception 'VERIFY_FAILED: % 的 % 执行或转授权与预期不符',target,role_name;
      end if;
    end loop;
  end loop;
  if (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname in ('demo_read','demo_command'))<>2
    or not exists(select 1 from pg_proc p where p.oid=to_regprocedure('public.demo_read(text,text)')
      and p.proargnames=array['p_role','p_store'] and p.prorettype='jsonb'::regtype)
    or not exists(select 1 from pg_proc p where p.oid=to_regprocedure('public.demo_command(text,text,text,jsonb)')
      and p.proargnames=array['p_role','p_store','p_action','p_payload'] and p.prorettype='void'::regtype) then
    raise exception 'VERIFY_FAILED: RPC 重载、参数名或返回类型与客户端不符';
  end if;

  for spec in select * from (values
    ('public.users','auth_id','uuid',false),
    ('public.stores','merchant_id','text',true),
    ('public.store_members','role','text',true),
    ('public.store_customers','balance','bigint',true),
    ('public.store_customers','phone_override','text',true),
    ('public.store_customers','wechat_override','text',true),
    ('public.store_customers','nickname_override','text',false),
    ('public.session_participants','actual','bigint',true),
    ('public.session_payments','amount','bigint',true),
    ('public.balance_transactions','delta','bigint',true),
    ('public.balance_transactions','reverses_id','text',false),
    ('public.commission_records','snapshot','jsonb',true),
    ('app_private.command_requests','request_id','uuid',true),
    ('app_private.command_requests','payload_hash','bytea',true)
  ) as v(table_name,column_name,column_type,required) loop
    if not exists(select 1 from pg_attribute a where a.attrelid=to_regclass(spec.table_name)
      and a.attname=spec.column_name and not a.attisdropped and a.atttypid=to_regtype(spec.column_type)
      and a.attnotnull=spec.required) then
      raise exception 'VERIFY_FAILED: %.% 的类型或可空性不符',spec.table_name,spec.column_name;
    end if;
  end loop;

  for spec in select * from (values
    ('application_active','recruitment_applications'),('sessions_store_date','sessions'),
    ('sessions_dm_date','sessions'),('sessions_dm_start_active','sessions'),('participants_user','session_participants'),
    ('payments_session','session_payments'),('transactions_customer','balance_transactions'),
    ('applications_session','recruitment_applications'),('commissions_dm','commission_records'),
    ('audits_store','audit_logs'),('comments_post','comments'),('reports_status','reports'),
    ('members_user','store_members'),('payments_participant','session_payments'),
    ('applications_user','recruitment_applications'),('stores_merchant','stores'),
    ('customers_user_store','store_customers'),('store_scripts_script','store_scripts'),('sessions_store_script','sessions'),
    ('transactions_session','balance_transactions'),('wage_dm_month','wage_adjustments')
  ) as v(index_name,table_name) loop
    if not exists(select 1 from pg_index i where i.indexrelid=to_regclass('public.'||spec.index_name)
      and i.indrelid=to_regclass('public.'||spec.table_name) and i.indisvalid and i.indisready
      and (spec.index_name not in ('application_active','sessions_dm_start_active') or i.indisunique and i.indpred is not null)) then
      raise exception 'VERIFY_FAILED: % 索引缺失或无效',spec.index_name;
    end if;
  end loop;

  for spec in select * from (values
    ('public.users','users_auth_id_fkey','auth.users','f'),
    ('public.sessions','sessions_store_script_fk','public.store_scripts','f'),
    ('public.sessions','sessions_id_store_key',null,'u'),
    ('public.sessions','sessions_store_dm_key',null,'u'),
    ('public.session_participants','participants_session_id_key',null,'u'),
    ('public.session_payments','payments_session_participant_fk','public.session_participants','f'),
    ('public.balance_transactions','transactions_customer_fk','public.store_customers','f'),
    ('public.balance_transactions','transactions_session_store_fk','public.sessions','f'),
    ('public.balance_transactions','transactions_session_user_fk','public.session_participants','f'),
    ('public.balance_transactions','transactions_reverse_source_fk','public.balance_transactions','f'),
    ('public.balance_transactions','transactions_reverses_key',null,'u'),
    ('public.balance_transactions','transactions_source_key',null,'u'),
    ('public.commission_records','commissions_session_store_dm_fk','public.sessions','f'),
    ('public.commission_records','commission_records_session_id_key',null,'u')
  ) as v(table_name,constraint_name,referenced,kind) loop
    if not exists(select 1 from pg_constraint c where c.conrelid=to_regclass(spec.table_name)
      and c.conname=spec.constraint_name and c.contype::text=spec.kind and c.convalidated
      and (spec.referenced is null or c.confrelid=to_regclass(spec.referenced))) then
      raise exception 'VERIFY_FAILED: % 缺失约束 %',spec.table_name,spec.constraint_name;
    end if;
  end loop;
  for spec in select * from (values
    ('public.users',1),('public.merchants',0),('public.stores',1),('public.store_members',2),
    ('public.store_customers',2),('public.scripts',0),('public.store_scripts',2),('public.sessions',3),
    ('public.session_participants',2),('public.session_payments',1),('public.recruitment_applications',2),
    ('public.balance_transactions',5),('public.commission_rules',2),('public.commission_records',1),
    ('public.wage_adjustments',3),('public.audit_logs',2),('public.posts',2),('public.comments',2),
    ('public.favorites',3),('public.likes',2),('public.reports',2),('app_private.command_requests',2)
  ) as v(table_name,fk_count) loop
    if (select count(*) from pg_constraint c where c.conrelid=to_regclass(spec.table_name) and c.contype='f'
      and c.convalidated)<>spec.fk_count or exists(select 1 from pg_constraint c
      where c.conrelid=to_regclass(spec.table_name) and c.contype='f' and not c.convalidated) then
      raise exception 'VERIFY_FAILED: % 的外键数量或验证状态不符',spec.table_name;
    end if;
  end loop;

  foreach target in array tracked_updates loop
    if not exists(select 1 from pg_trigger t where t.tgrelid=to_regclass('public.'||target)
      and not t.tgisinternal and t.tgname='touch_updated_at' and t.tgtype=19 and t.tgenabled in ('O','A')
      and t.tgfoid=to_regprocedure('app_private.touch_updated_at()')) then
      raise exception 'VERIFY_FAILED: %.touch_updated_at 不存在或未启用',target;
    end if;
  end loop;
end
$structure$;

do $data$
declare bound_count int;
begin
  if (select count(*) from public.stores s join public.merchants m on m.id=s.merchant_id where (s.id,m.id) in (
      ('deploy-v1-store-a','deploy-v1-merchant-a'),('deploy-v1-store-a2','deploy-v1-merchant-a'),
      ('deploy-v1-store-b','deploy-v1-merchant-b')
    ))<>3
    or (select count(*) from public.scripts where id in ('deploy-v1-script-a','deploy-v1-script-b'))<>2
    or (select count(*) from public.users where id in ('deploy-v1-admin-a','deploy-v1-dm-a','deploy-v1-player-a',
      'deploy-v1-admin-b','deploy-v1-dm-b','deploy-v1-player-b','deploy-v1-admin-a2','deploy-v1-dm-a2','deploy-v1-player-a2'))<>9
    or (select count(*) from public.store_customers where (id,store_id,user_id) in (
      ('deploy-v1-wallet-a','deploy-v1-store-a','deploy-v1-player-a'),
      ('deploy-v1-wallet-a2','deploy-v1-store-a2','deploy-v1-player-a2'),
      ('deploy-v1-wallet-b','deploy-v1-store-b','deploy-v1-player-b')
    ))<>3
    or (select count(*) from public.balance_transactions where id in (
      'deploy-v1-open-a','deploy-v1-debit-a','deploy-v1-open-a2','deploy-v1-open-b'
    ))<>4
    or (select count(*) from public.sessions where id in ('deploy-v1-history-a','deploy-v1-race-a1','deploy-v1-race-a2',
      'deploy-v1-recruit-a','deploy-v1-recruit-b','deploy-v1-private-b','deploy-v1-private-a2'))<>7 then
    raise exception 'VERIFY_FAILED: 03 的核心演示资料缺失，请核对目标项目与执行顺序';
  end if;

  select count(*) into bound_count from public.users where auth_id is not null and id in (
    'deploy-v1-admin-a','deploy-v1-dm-a','deploy-v1-player-a','deploy-v1-admin-b','deploy-v1-dm-b','deploy-v1-player-b'
  );
  if bound_count not in (0,6) then
    raise exception 'VERIFY_FAILED: 六个 Auth 槽位仅部分绑定，请勿跳过绑定冲突';
  end if;

  if exists(select 1 from public.store_customers c left join lateral (
    select sum(x.delta) as total from public.balance_transactions x where x.store_id=c.store_id and x.user_id=c.user_id
  ) x on true where c.balance<>coalesce(x.total,0)) then
    raise exception 'VERIFY_FAILED: 有客户余额与流水净额不一致';
  end if;

  if exists(select 1 from public.session_participants p join public.sessions s on s.id=p.session_id
    left join lateral (select sum(x.amount) as total from public.session_payments x
      where x.session_id=p.session_id and x.participant_id=p.id) x on true
    where p.actual<>coalesce(x.total,0) or (s.status in ('completed','voided') and p.due<>p.actual+p.discount)
    or not exists(select 1 from public.store_customers c where c.store_id=s.store_id and c.user_id=p.user_id)) then
    raise exception 'VERIFY_FAILED: 参与者的门店关系、支付合计或结算金额不一致';
  end if;

  if exists(
    with paid as (
      select x.session_id,p.user_id,sum(x.amount) as amount
      from public.session_payments x join public.session_participants p on p.id=x.participant_id and p.session_id=x.session_id
      where x.method='balance' group by x.session_id,p.user_id
    ), ledger as (
      select session_id,user_id,-sum(delta) as amount from public.balance_transactions
      where session_id is not null and type='consume' group by session_id,user_id
    )
    select 1 from paid full join ledger using(session_id,user_id) where paid.amount is distinct from ledger.amount
  ) then
    raise exception 'VERIFY_FAILED: 场次余额支付和对应扣款不一致';
  end if;

  if exists(select 1 from public.balance_transactions x
    left join public.balance_transactions src on src.id=x.reverses_id join public.sessions s on s.id=x.session_id
    where x.type='refund' and (s.status<>'voided' or src.type is distinct from 'consume' or x.delta is distinct from -src.delta))
    or exists(select 1 from public.balance_transactions x join public.sessions s on s.id=x.session_id
      where x.type='consume' and s.status='voided'
      and not exists(select 1 from public.balance_transactions y where y.reverses_id=x.id)) then
    raise exception 'VERIFY_FAILED: 作废退款缺失、重复关联或原扣款不一致';
  end if;

  if exists(select 1 from public.sessions s left join public.commission_records c on c.session_id=s.id
    where (s.status in ('completed','voided'))<>(c.id is not null)
      or (c.id is not null and c.voided<>(s.status='voided'))
      or (c.id is not null and not exists(select 1 from public.session_participants p where p.session_id=s.id))
      or not exists(select 1 from public.store_members m where m.store_id=s.store_id and m.user_id=s.dm_id and m.role='dm'))
    or exists(select 1 from public.commission_rules r where not exists(
      select 1 from public.store_members m where m.store_id=r.store_id and m.user_id=r.dm_id and m.role='dm'))
    or exists(select 1 from public.wage_adjustments w where not exists(
      select 1 from public.store_members m where m.store_id=w.store_id and m.user_id=w.dm_id and m.role='dm'))
    or exists(select 1 from public.store_scripts ss where cardinality(ss.dm_ids)<>(
      select count(distinct d.dm_id) from unnest(ss.dm_ids) as d(dm_id) join public.store_members m
      on m.store_id=ss.store_id and m.user_id=d.dm_id and m.role='dm'
    )) then
    raise exception 'VERIFY_FAILED: 场次、提成或工资与本店 DM 关系不一致';
  end if;

  if exists(select 1 from public.commission_records c cross join lateral (
    select count(*) as participants,coalesce(sum(p.actual),0) as revenue from public.session_participants p where p.session_id=c.session_id
  ) x where c.amount is distinct from case c.snapshot->>'kind'
    when 'fixed' then (c.snapshot->>'amount')::bigint
    when 'per_player' then (c.snapshot->>'amount')::bigint*x.participants
    when 'percent' then floor(x.revenue*(c.snapshot->>'rate')::integer/10000)::bigint
    when 'bonus' then (c.snapshot->>'amount')::bigint+greatest(0,x.participants-(c.snapshot->>'threshold')::integer)*(c.snapshot->>'extra')::bigint
  end) then
    raise exception 'VERIFY_FAILED: 提成金额与记账时规则快照不一致';
  end if;

  if exists(select 1 from public.recruitment_applications a join public.sessions s on s.id=a.session_id
    where a.status='pending' and s.type<>'recruitment') then
    raise exception 'VERIFY_FAILED: 存在指向非拼场的待处理报名';
  end if;
end
$data$;

select 'DATABASE_VERIFY_OK' as result,
       21 as business_tables, 1 as private_support_tables,
       10 as functions, 2 as authenticated_rpcs, 13 as triggers, 22 as rls_policies, 21 as explicit_indexes,42 as foreign_keys,
       (select count(*) from public.users where auth_id is not null and id in (
         'deploy-v1-admin-a','deploy-v1-dm-a','deploy-v1-player-a',
         'deploy-v1-admin-b','deploy-v1-dm-b','deploy-v1-player-b'
       )) as auth_slots_bound;

commit;
