export class AdminApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'AdminApiError';
  }
}

/**
 * 관리자 API 호출 헬퍼 — 로그인 시 서버가 발급한 토큰(sessionStorage)만 사용한다.
 * 클라이언트에는 비밀번호나 service role key 의 기본값/폴백을 두지 않는다.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchAdminApi(action: string, payload: Record<string, unknown>): Promise<any> {
  const token = sessionStorage.getItem('admin_token');
  if (!token) {
    throw new Error('Not authenticated');
  }

  const res = await fetch('/api/admin/db', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
    },
    body: JSON.stringify({ action, payload }),
  });

  if (!res.ok) {
    const errorData = await res.json().catch(() => null);
    // 토큰 만료 시 자동 로그아웃
    if (res.status === 401) {
      sessionStorage.removeItem('admin_auth');
      sessionStorage.removeItem('admin_token');
      window.location.reload();
    }
    throw new AdminApiError(errorData?.error || `API Error: ${res.status}`, res.status);
  }

  return res.json();
}
