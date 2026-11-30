-- 历史开本记录：只补录场次和玩家名单，不生成收款、余额流水和提成。
-- 财务统计与提成计算会跳过 record_only = true 的场次。
begin;

alter table public.sessions add column if not exists record_only boolean not null default false;

comment on column public.sessions.record_only is '历史补录场次：仅存档，不计入门店财务统计与提成';

commit;
