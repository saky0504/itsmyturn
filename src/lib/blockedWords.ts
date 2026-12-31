// 게시 전에 막는 최소한의 욕설·혐오 표현 목록. 신고·차단이 보완하므로, 애매하면 막지 않는다.
// 확인: npm run test:blocked-words
//
// - 띄어쓰기는 그대로 둔다. 지우면 "질병 신고", "조용필 씨 발매반" 같은 말에서 금칙어가 생긴다.
// - 일상어와 겹치는 단어는 뒤에 오는 글자로 구분한다. "이문세씨발라드", "질병신고", "한남충전소" 는 막지 않는다.
// - 정규식 뒤보기 (?<!) 는 iOS 16.4 미만에서 문법 오류로 앱 전체가 멈추므로 쓰지 않는다.
const WORD_END = '(?=$|[^가-힣])';
const BLOCKED_PATTERNS = [
  new RegExp(`씨발(?:${WORD_END}|놈|년|새끼|아${WORD_END}|것들|럼)`),
  new RegExp(`씨팔(?:${WORD_END}|놈|년|새끼)`),
  /개새끼/,
  new RegExp(`병신(?:${WORD_END}|같|새끼|들|짓|놈|아${WORD_END}|이냐|이네)`),
  /좆/,
  /느금마/,
  /(?:^|[^가-힣])니애미/,
  new RegExp(`한남충(?:${WORD_END}|들|새끼)`),
  new RegExp(`김치녀(?:${WORD_END}|들)`),
  /틀딱/,
  /\b(?:nigger|faggot|kike)s?\b/i,
];

export const hasBlockedWord = (text: string): boolean => {
  const normalized = text.normalize('NFC');
  return BLOCKED_PATTERNS.some(pattern => pattern.test(normalized));
};
