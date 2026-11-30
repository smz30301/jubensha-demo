-- 模板：不可原样执行。在 Authentication → Users 创建六个真实测试用户后，
-- 在本地副本中将下面六个 REPLACE_AUTH_* 各替换为对应 Auth User UID。
-- 不提交已替换副本，不输入密码，不插入或更新 auth.users。
-- 完全相同的绑定可安全重跑；拒绝重复 UUID、错误角色映射和任何重新绑定。
begin;
set local search_path = pg_catalog, pg_temp;

do $bind$
declare
  slots constant text[]:=array[
    'deploy-v1-admin-a','deploy-v1-dm-a','deploy-v1-player-a',
    'deploy-v1-admin-b','deploy-v1-dm-b','deploy-v1-player-b'
  ];
  answers constant text[]:=array[
    'REPLACE_AUTH_ADMIN_A',
    'REPLACE_AUTH_DM_A',
    'REPLACE_AUTH_PLAYER_A',
    'REPLACE_AUTH_ADMIN_B',
    'REPLACE_AUTH_DM_B',
    'REPLACE_AUTH_PLAYER_B'
  ];
  expected_roles constant text[]:=array['admin','dm','player','admin','dm','player'];
  ids uuid[]:='{}';
  k integer;
  target_store text;
  swapped integer;
begin
  if not exists(select 1 from pg_namespace n where n.nspname='app_private'
    and obj_description(n.oid,'pg_namespace')='jubensha:deploy:v1') then
    raise exception 'AUTH_BIND_BLOCKED: 不是本包 V1 结构';
  end if;

  for k in 1..cardinality(slots) loop
    if answers[k] !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      or answers[k]='00000000-0000-0000-0000-000000000000' then
      raise exception 'AUTH_BIND_BLOCKED: % 的 UID 尚未替换或格式错误',slots[k];
    end if;
    ids:=array_append(ids,answers[k]::uuid);
  end loop;
  if (select count(distinct v) from unnest(ids) as u(v))<>cardinality(slots) then
    raise exception 'AUTH_BIND_BLOCKED: 六个角色必须使用不同的 Auth 用户';
  end if;

  perform pg_advisory_xact_lock(20261004);
  for k in 1..cardinality(slots) loop
    if not exists(select 1 from auth.users u where u.id=ids[k]) then
      raise exception 'AUTH_BIND_BLOCKED: % 的 UID 不在本项目 Auth 用户表',slots[k];
    end if;
    if not exists(select 1 from public.users u where u.id=slots[k] and not u.is_platform
      and (u.auth_id is null or u.auth_id=ids[k])) or exists(
      select 1 from public.users u where u.auth_id=ids[k] and u.id<>slots[k]
    ) then
      raise exception 'AUTH_BIND_BLOCKED: % 的业务槽缺失、权限异常或已绑定另一账号',slots[k];
    end if;
    target_store:=case when k<=3 then 'deploy-v1-store-a' else 'deploy-v1-store-b' end;
    if expected_roles[k]='player' then
      if not exists(select 1 from public.store_customers c where c.user_id=slots[k] and c.store_id=target_store)
        or exists(select 1 from public.store_members m where m.user_id=slots[k] and m.active) then
        raise exception 'AUTH_BIND_BLOCKED: % 应为仅有普通玩家权限的测试槽',slots[k];
      end if;
    elsif not exists(select 1 from public.store_members m where m.user_id=slots[k]
      and m.store_id=target_store and m.role=expected_roles[k] and m.active)
      or (select count(*) from public.store_members m where m.user_id=slots[k] and m.active)<>1 then
      raise exception 'AUTH_BIND_BLOCKED: % 的门店或角色与模板不一致',slots[k];
    end if;
  end loop;

  update public.users u set auth_id=v.new_uid
  from unnest(slots,ids) as v(slot,new_uid)
  where u.id=v.slot and u.auth_id is null;
  get diagnostics swapped = row_count;
  raise notice 'AUTH_BIND_READY: 六个槽位一致，本次新绑定 % 个',swapped;
end
$bind$;

commit;

select 'AUTH_BIND_READY' as result,count(*) as bound_slots from public.users
where auth_id is not null and id in (
  'deploy-v1-admin-a','deploy-v1-dm-a','deploy-v1-player-a','deploy-v1-admin-b','deploy-v1-dm-b','deploy-v1-player-b'
);
