-- 单店小程序：门店活动列表。活动按门店归属，小程序只展示目标门店已发布的活动。
-- 可重复执行。
begin;

create table if not exists public.store_activities (
  id text primary key,
  created_at timestamptz not null default now(),
  store_id text not null references public.stores(id) on delete cascade,
  title text not null check (length(title) between 1 and 80),
  tag text not null default '',
  starts_on date not null,
  starts_time text not null default '',
  summary text not null default '' check (length(summary) <= 300),
  published boolean not null default true
);

comment on table public.store_activities is '门店活动：小程序活动页按门店读取';

create index if not exists store_activities_store_start
  on public.store_activities (store_id, starts_on desc);

alter table public.store_activities enable row level security;

commit;
