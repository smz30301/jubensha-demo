-- V1 初始演示数据。先执行 01、02。仅在空的本包测试库执行一次，不覆盖任何已有记录。
-- 所有资料为虚构测试数据，不创建或关联 Auth 账号。余额金额使用整数分。
begin;
set local search_path = pg_catalog, pg_temp;

do $seed_guard$
begin
  if not exists(select 1 from pg_namespace n where n.nspname='app_private'
    and obj_description(n.oid,'pg_namespace')='jubensha:deploy:v1')
    or not exists(select 1 from pg_policy where polname='rpc_only' and polrelid=to_regclass('public.users'))
    or not coalesce(has_function_privilege('authenticated',to_regprocedure('public.demo_read(text,text)'),'EXECUTE'),false) then
    raise exception 'SEED_BLOCKED: 请先完成 01、02';
  end if;
  if exists(select 1 from public.merchants limit 1) then
    raise exception 'SEED_BLOCKED: 商家表已有数据；本包种子不覆盖或合并数据';
  end if;
end
$seed_guard$;

insert into public.merchants(id,name,expires_on) values
  ('deploy-v1-merchant-a','演示商家 A',current_date+365),
  ('deploy-v1-merchant-b','演示商家 B',current_date+365);

insert into public.stores(id,merchant_id,name,city,address,hours,intro,environment,rooms,activity) values
  ('deploy-v1-store-a','deploy-v1-merchant-a','演示 A 店','青岛市','虚构演示街区','14:00–22:00',
   '用于演示预约与场次结算','测试门店，无实景素材','推理室','拼场仅用于测试'),
  ('deploy-v1-store-a2','deploy-v1-merchant-a','演示 A2 店','青岛市','虚构演示街区','14:00–22:00',
   '用于验收同商家跨门店隔离','测试门店，无实景素材','情感室','非真实优惠'),
  ('deploy-v1-store-b','deploy-v1-merchant-b','演示 B 店','青岛市','虚构演示街区','13:00–21:00',
   '用于验收跨商家隔离','测试门店，无实景素材','沉浸室','非真实优惠');

insert into public.scripts(id,name,players,gender,duration,type,difficulty,publisher,intro,cover) values
  ('deploy-v1-script-a','纸灯档案',6,'不限',180,'推理','入门','虚构工作室','一份虚构的档案。仅用于测试。',0),
  ('deploy-v1-script-b','空白剧场',6,'不限',180,'情感','进阶','虚构工作室','一个虚构的剧场。仅用于测试。',1);

insert into public.users(id,nickname,bio,specialties) values
  ('deploy-v1-admin-a','演示 A 店长','',''),
  ('deploy-v1-dm-a','演示 A DM','虚构主持人','推理'),
  ('deploy-v1-player-a','演示 A 玩家','',''),
  ('deploy-v1-admin-a2','演示 A2 店长','',''),
  ('deploy-v1-dm-a2','演示 A2 DM','虚构主持人','情感'),
  ('deploy-v1-player-a2','演示 A2 玩家','',''),
  ('deploy-v1-admin-b','演示 B 店长','',''),
  ('deploy-v1-dm-b','演示 B DM','虚构主持人','情感'),
  ('deploy-v1-player-b','演示 B 玩家','','');

insert into public.store_members(id,store_id,user_id,role) values
  ('deploy-v1-member-admin-a','deploy-v1-store-a','deploy-v1-admin-a','admin'),
  ('deploy-v1-member-dm-a','deploy-v1-store-a','deploy-v1-dm-a','dm'),
  ('deploy-v1-member-admin-a2','deploy-v1-store-a2','deploy-v1-admin-a2','admin'),
  ('deploy-v1-member-dm-a2','deploy-v1-store-a2','deploy-v1-dm-a2','dm'),
  ('deploy-v1-member-admin-b','deploy-v1-store-b','deploy-v1-admin-b','admin'),
  ('deploy-v1-member-dm-b','deploy-v1-store-b','deploy-v1-dm-b','dm');

insert into public.store_scripts(id,store_id,script_id,price,dm_ids,visible,is_new) values
  ('deploy-v1-store-script-a','deploy-v1-store-a','deploy-v1-script-a',6500,array['deploy-v1-dm-a'],true,true),
  ('deploy-v1-store-script-a2','deploy-v1-store-a2','deploy-v1-script-b',3500,array['deploy-v1-dm-a2'],false,false),
  ('deploy-v1-store-script-b','deploy-v1-store-b','deploy-v1-script-b',3500,array['deploy-v1-dm-b'],true,true);

-- 余额快照和下面的流水一同导入；仅用于建立虚构起始账本。
insert into public.store_customers(id,store_id,user_id,nickname_override,wechat_override,is_member,expires_on,balance) values
  ('deploy-v1-wallet-a','deploy-v1-store-a','deploy-v1-player-a','A 店玩家测试档案','A 店私密测试标记',true,current_date+365,10000),
  ('deploy-v1-wallet-a2','deploy-v1-store-a2','deploy-v1-player-a2','A2 店玩家测试档案','A2 店私密测试标记',false,null,2000),
  ('deploy-v1-wallet-b','deploy-v1-store-b','deploy-v1-player-b','B 店玩家测试档案','B 店私密测试标记',true,current_date+365,5000);

insert into public.sessions(id,store_id,script_id,dm_id,date,time,expected,price,type,status,note,completed_at) values
  ('deploy-v1-history-a','deploy-v1-store-a','deploy-v1-script-a','deploy-v1-dm-a',
   current_date-1,'19:00',6,3000,'normal','completed','演示历史结算',now()-interval '1 day'),
  ('deploy-v1-race-a1','deploy-v1-store-a','deploy-v1-script-a','deploy-v1-dm-a',
   current_date+1,'19:00',6,6500,'normal','confirmed','并发扣款用场次一',null),
  ('deploy-v1-race-a2','deploy-v1-store-a','deploy-v1-script-a','deploy-v1-dm-a',
   current_date+1,'21:00',6,6500,'normal','confirmed','并发扣款用场次二',null),
  ('deploy-v1-recruit-a','deploy-v1-store-a','deploy-v1-script-a','deploy-v1-dm-a',
   current_date+2,'19:00',6,6500,'recruitment','recruiting','A 店私密场次备注测试标记',null),
  ('deploy-v1-recruit-b','deploy-v1-store-b','deploy-v1-script-b','deploy-v1-dm-b',
   current_date+2,'19:00',6,3500,'recruitment','recruiting','B 店私密场次备注测试标记',null),
  ('deploy-v1-private-b','deploy-v1-store-b','deploy-v1-script-b','deploy-v1-dm-b',
   current_date+1,'18:00',6,3500,'normal','confirmed','B 店私密场次测试标记',null),
  ('deploy-v1-private-a2','deploy-v1-store-a2','deploy-v1-script-b','deploy-v1-dm-a2',
   current_date+1,'19:00',6,3500,'normal','confirmed','A2 店私密场次测试标记',null);

insert into public.session_participants(id,session_id,user_id,due,actual) values
  ('deploy-v1-history-a-player','deploy-v1-history-a','deploy-v1-player-a',3000,3000),
  ('deploy-v1-race-a1-player','deploy-v1-race-a1','deploy-v1-player-a',6500,0),
  ('deploy-v1-race-a2-player','deploy-v1-race-a2','deploy-v1-player-a',6500,0),
  ('deploy-v1-private-b-player','deploy-v1-private-b','deploy-v1-player-b',3500,0),
  ('deploy-v1-private-a2-player','deploy-v1-private-a2','deploy-v1-player-a2',3500,0);

insert into public.session_payments(id,session_id,participant_id,method,amount,created_at) values
  ('deploy-v1-history-balance','deploy-v1-history-a','deploy-v1-history-a-player','balance',2000,now()-interval '1 day'),
  ('deploy-v1-history-cash','deploy-v1-history-a','deploy-v1-history-a-player','cash',1000,now()-interval '1 day');

insert into public.balance_transactions(id,store_id,user_id,operator_id,session_id,type,delta,before_balance,
  after_balance,payment_method,note,created_at) values
  ('deploy-v1-open-a','deploy-v1-store-a','deploy-v1-player-a','deploy-v1-admin-a',null,
   'recharge',12000,0,12000,'cash','虚构期初充值',now()-interval '2 days'),
  ('deploy-v1-debit-a','deploy-v1-store-a','deploy-v1-player-a','deploy-v1-admin-a','deploy-v1-history-a',
   'consume',-2000,12000,10000,'balance','虚构历史结算扣款',now()-interval '1 day'),
  ('deploy-v1-open-a2','deploy-v1-store-a2','deploy-v1-player-a2','deploy-v1-admin-a2',null,
   'recharge',2000,0,2000,'cash','虚构期初充值',now()-interval '2 days'),
  ('deploy-v1-open-b','deploy-v1-store-b','deploy-v1-player-b','deploy-v1-admin-b',null,
   'recharge',5000,0,5000,'cash','虚构期初充值',now()-interval '2 days');

insert into public.commission_rules(id,store_id,dm_id,kind,amount,rate,threshold,extra) values
  ('deploy-v1-rule-a','deploy-v1-store-a','deploy-v1-dm-a','fixed',1000,0,0,0),
  ('deploy-v1-rule-a2','deploy-v1-store-a2','deploy-v1-dm-a2','fixed',500,0,0,0),
  ('deploy-v1-rule-b','deploy-v1-store-b','deploy-v1-dm-b','fixed',800,0,0,0);

insert into public.commission_records(id,session_id,store_id,dm_id,amount,snapshot,created_at)
select 'deploy-v1-commission-a','deploy-v1-history-a',r.store_id,r.dm_id,r.amount,to_jsonb(r),now()-interval '1 day'
from public.commission_rules r where r.id='deploy-v1-rule-a';

insert into public.posts(id,user_id,store_id,type,title,body,hidden) values
  ('deploy-v1-post-a','deploy-v1-player-a','deploy-v1-store-a','剧本体验','纸灯档案演示','虚构测试帖，没有真实活动。',false),
  ('deploy-v1-post-b','deploy-v1-player-b','deploy-v1-store-b','门店体验','B 店虚构体验','虚构测试帖，没有真实活动。',false),
  ('deploy-v1-post-hidden','deploy-v1-player-b','deploy-v1-store-b','门店体验','已下架的测试帖','仅用于验证下架权限。',true);
insert into public.comments(id,post_id,user_id,body,official) values
  ('deploy-v1-comment-a','deploy-v1-post-a','deploy-v1-admin-a','演示回复，仅用于测试。',true);
insert into public.likes(id,user_id,target_id) values
  ('deploy-v1-like-b','deploy-v1-player-b','deploy-v1-post-a'),
  ('deploy-v1-like-hidden','deploy-v1-player-b','deploy-v1-post-hidden');

commit;

select 'REFERENCE_DATA_READY' as result, 2 as merchants, 3 as stores, 2 as scripts,
  9 as unbound_business_users, 7 as sessions, 4 as opening_ledger_rows;
