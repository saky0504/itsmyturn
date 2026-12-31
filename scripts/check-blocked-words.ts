import { hasBlockedWord } from '../src/lib/blockedWords';

const ALLOWED = [
  '이문세씨 발라드 최고', '이문세씨발라드 최고', '조용필 씨 발매반 구했어요', '조용필씨발매반', '조용필 씨발매반 구했어요',
  '김광석씨발표곡', '질병 신고', '질병신고', '1956년 병신년 발매', '김씨팔순 잔치', '한남충전소 앞 레코드숍', '김치녀석 맛있네',
  '버지니애미', '마이애미 사운드', 'I think I keep coming back to this one', 'Nik Kershaw', 'I like it', 'Snigger', '',
];

const BLOCKED = [
  '씨발', '아 씨발 진짜', '이 씨발놈아', '아씨발!', '씨발ㅋㅋ', '씨발년', '씨팔', '개새끼야', '병신', '병신새끼', '병신같은 앨범',
  '좆같네', '느금마', '니애미', '야 니애미', '한남충들', '김치녀', '틀딱들이나 듣지', 'faggot', 'you FAGGOTS', 'kike', 'Nigger!',
  '씨발'.normalize('NFD'),
];

const failures = [
  ...ALLOWED.filter(hasBlockedWord).map(text => `막히면 안 됨: ${text}`),
  ...BLOCKED.filter(text => !hasBlockedWord(text)).map(text => `막혀야 함: ${text}`),
];

failures.forEach(failure => console.error(failure));
console.log(`금칙어 확인: ${ALLOWED.length + BLOCKED.length}개 중 ${failures.length}개 실패`);
process.exit(failures.length ? 1 : 0);
