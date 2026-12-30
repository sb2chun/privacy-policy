// 마가의 다락방 · 운영 어드민 — 공개 클라이언트 설정
// ※ 여기에는 publishable(anon) 키만 넣는다. service_role(secret) 키는 절대 넣지 않는다.
//    모든 데이터 접근은 Supabase Auth 로그인 + 서버(RLS · SECURITY DEFINER RPC)의 is_admin() 검사로 보호된다.
window.ADMIN_CONFIG = {
  SUPABASE_URL: 'https://dwiihbdrsvxcglhfnwlc.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_RveEyQHazKj3fhSEQiG9-Q_nRlaui4p',
  APP_NAME: '마가의 다락방',
  SUPPORT_EMAIL: 'upperroom.a2ps@gmail.com',
};
