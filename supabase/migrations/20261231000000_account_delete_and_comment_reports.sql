-- =====================================================================
-- App Store 심사 대응: 본인 계정 삭제(지침 5.1.1(v)), 댓글 신고(지침 1.2)
-- =====================================================================

-- ── 1. 본인 계정 삭제 ─────────────────────────────────────────────────
-- auth.users 를 지우면 profiles → lp_ratings / comment_votes / user_achievements 가
-- on delete cascade 로 함께 지워진다 (20260506000000_user_fk_to_profiles.sql).
-- comments.user_id 만 on delete set null 이라 작성자 이름과 본문이 남으므로 먼저 직접 지운다.
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  delete from public.comments where user_id = v_user_id;
  delete from auth.users where id = v_user_id;
end;
$$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- ── 2. 댓글 신고 ──────────────────────────────────────────────────────
create table if not exists public.comment_reports (
  id uuid primary key default gen_random_uuid(),
  comment_id uuid not null references public.comments(id) on delete cascade,
  reporter_id uuid default auth.uid() references public.profiles(id) on delete set null,
  reason text not null check (reason in ('spam', 'abuse', 'sexual', 'other')),
  -- 신고자가 계정을 삭제하면 reporter_id 가 null 이 되므로, 비로그인 신고 여부는 따로 기록한다.
  anonymous boolean not null default (auth.uid() is null),
  created_at timestamptz not null default now(),
  -- 로그인 사용자는 댓글당 한 번
  unique (comment_id, reporter_id)
);

-- 비로그인 신고는 누가 했는지 구분할 수 없으므로 댓글당 한 건만 남긴다 (도배 방지).
create unique index if not exists comment_reports_anonymous_key
  on public.comment_reports (comment_id) where anonymous;

create index if not exists comment_reports_created_at_idx on public.comment_reports (created_at desc);
create index if not exists comment_reports_reporter_idx on public.comment_reports (reporter_id);

alter table public.comment_reports enable row level security;

-- 비로그인도 댓글을 쓸 수 있으므로 신고도 비로그인을 허용한다. 남의 이름으로는 신고할 수 없다.
-- 조회·수정·삭제 정책은 두지 않는다 → 관리자 API(service role)만 볼 수 있다.
drop policy if exists "comment_reports_insert_self" on public.comment_reports;
create policy "comment_reports_insert_self" on public.comment_reports
  for insert to anon, authenticated
  with check (reporter_id is not distinct from auth.uid());

revoke all on public.comment_reports from anon, authenticated;
grant insert (comment_id, reason) on public.comment_reports to anon, authenticated;
grant all on public.comment_reports to service_role;

notify pgrst, 'reload schema';
