-- App Store 심사 대응
--   1) 앱 내 계정 삭제 (지침 5.1.1(v))
--   2) 댓글 신고 (지침 1.2 UGC)

-- ── 1. 본인 계정 삭제 ────────────────────────────────────────────────
-- profiles / lp_ratings / comment_votes / user_achievements 는 on delete cascade,
-- comments.user_id 는 FK 정의에 따라 정리된다.
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'not authenticated';
  end if;
  delete from auth.users where id = uid;
end;
$$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- ── 2. 댓글 신고 ─────────────────────────────────────────────────────
create table if not exists public.comment_reports (
  id uuid primary key default gen_random_uuid(),
  comment_id uuid not null references public.comments(id) on delete cascade,
  reporter_id uuid default auth.uid() references auth.users(id) on delete set null,
  reason text,
  created_at timestamptz not null default now()
);

create index if not exists comment_reports_comment_id_idx on public.comment_reports (comment_id);
create index if not exists comment_reports_created_at_idx on public.comment_reports (created_at desc);

alter table public.comment_reports enable row level security;

-- 누구나(비로그인 포함) 신고 가능. 조회/수정/삭제 정책은 두지 않는다 → service role(관리자)만 열람.
drop policy if exists "comment_reports_insert_any" on public.comment_reports;
create policy "comment_reports_insert_any" on public.comment_reports
  for insert
  with check (reporter_id is null or reporter_id = auth.uid());
