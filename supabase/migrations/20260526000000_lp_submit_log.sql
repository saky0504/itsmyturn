-- 공개 LP 추가 폼의 제출 로그 (rate limit + 모니터링)
create table if not exists public.lp_submit_log (
  id         bigserial primary key,
  ip         text not null,
  discogs_id text,
  ok         boolean not null,
  reason     text,
  created_at timestamptz not null default now()
);

create index if not exists lp_submit_log_ip_created_idx
  on public.lp_submit_log (ip, created_at desc);

alter table public.lp_submit_log enable row level security;

comment on table public.lp_submit_log is '공개 LP 추가 폼 제출 로그 (rate limit/감사)';
