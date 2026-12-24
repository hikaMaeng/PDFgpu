# Test Plan: pdfgpu-hidpi-canvas

## 대상
[PR 13](https://github.com/hikaMaeng/PDFgpu/pull/13)의 기기 픽셀 backing store와 후속 수정 (0.1.19)

## 시나리오
| 항목 | 기대 결과 | 위치 |
|---|---|---|
| DPR 2 캔버스 | backing 크기 = CSS 크기 × 2 | `tests/playwright/pdfgpu-deskew.spec.js` |
| 폭 4200px, DPR 2 | backing 폭 8192, 페이지 색 `221,0,0` 표시 | `tests/playwright/pdfgpu-hidpi.spec.js` |
| DPR 1 → 2 → 1.5 → 1 | 쿼리 `change` 뒤 backing 크기가 비율과 일치 | `tests/playwright/pdfgpu-hidpi.spec.js` |
| 쿼리 교체와 해제 | 리스너는 마지막 쿼리에만 1개, `dispose` 뒤 0개 | `packages/pdfgpu/tests/viewer-frame.test.mjs` |

## 실행
- `npm run test:libs`
- `npm run deploy` (컨테이너, Canvas 2D)
- 호스트 Chrome WebGPU: Playwright `channel: 'chrome'`, `--enable-unsafe-webgpu`, `PDFGPU_REQUIRE_WEBGPU=1`

## 수동 확인
배율이 다른 모니터 두 대 사이에서 창을 옮긴 뒤 스크롤 없이 선명도가 바뀌는지 본다.