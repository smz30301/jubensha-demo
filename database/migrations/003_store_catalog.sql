-- 单店小程序：剧本规格与标签用于大图展示和组合筛选；榜单按门店已完成场次统计。
-- 可重复执行。
begin;

alter table public.scripts add column if not exists format text not null default '盒装';
alter table public.scripts add column if not exists tags text[] not null default '{}';

comment on column public.scripts.format is '剧本规格：盒装、城限、独家、实景';
comment on column public.scripts.tags is '题材与玩法标签，供小程序组合筛选';

do $format_check$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'scripts_format_check' and conrelid = 'public.scripts'::regclass
  ) then
    alter table public.scripts
      add constraint scripts_format_check check (format in ('盒装', '城限', '独家', '实景'));
  end if;
end
$format_check$;

create index if not exists sessions_store_completed on public.sessions(store_id, status) where status = 'completed';
create index if not exists posts_store_created on public.posts(store_id, created_at);

commit;
