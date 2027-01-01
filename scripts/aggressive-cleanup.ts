/**
 * 전체 정리 (npm run aggressive-cleanup)
 *
 * cleanup.ts 의 기본 규칙에 "제목·아티스트가 빈 상품"을 더해 돌린다.
 * 판정 규칙과 안전장치(기본 dry-run, 삭제 상한, 보호 채널)는 cleanup.ts 와 같다.
 *
 *   npm run aggressive-cleanup               # dry-run
 *   npm run aggressive-cleanup -- --apply    # 실제 삭제
 *
 * 예전 고유 규칙은 정상 데이터를 대량으로 지워 제거했다:
 * 제목에 아티스트명이 없는 상품, URL에 /goods/ 등이 든 offer, 2만원 미만·100만원 초과 offer.
 */
import { DEFAULT_RULES, runCleanupCli } from './cleanup';

runCleanupCli([...DEFAULT_RULES, 'missingData']);
