# API

## 공급자

- `PdfRasterProvider`
  - `open(source, onProgress?): Promise<PdfDocumentManifest>`
  - `onProgress` receives downloaded byte counts when the source is fetched by the provider.
  - `renderPreview({ pageIndex, signal }): Promise<PdfRasterResult>`
  - `renderTile({ pageIndex, dpi, tileX, tileY, tileWidth, tileHeight, signal }): Promise<PdfRasterResult>`
  - `renderRegion?(request): Promise<PdfRasterResult>`는 캡처 영역을 요청 DPI 그대로 래스터화합니다. 내장 PDFium 공급자가 구현합니다.
  - `dispose(): void | Promise<void>`
  - `kind?: 'in-memory' | 'webapi' | 'websocket'`
  - `endpoint?: string`
  - `queueDepth?: number`

- `createPdfDocumentEngine(options?): Promise<PdfDocumentEngine>`
  - 브라우저 in-memory PDFium 공급자입니다. 기본으로 PDFium Web Worker 풀에서
    래스터화합니다. 워커를 만들 수 없으면 메인 스레드로 내려갑니다.
  - `options.poolSize?: number` — 워커 수. 기본 `min(4, hardwareConcurrency - 1)`,
    1..8. 워커마다 문서 사본과 PDFium 힙을 가지므로 메모리가 비례해 늘어납니다.
  - `options.createWorker?: () => Worker` — 워커 생성 함수. 번들러가 기본 워커
    URL을 처리하지 못할 때 직접 지정합니다.
  - `PdfDocumentEngine`은 `PdfRasterProvider`의 호환 alias입니다.

- `createInMemoryPdfRasterProvider(provider)`
  - 사용자 함수/객체 공급자에 `kind: 'in-memory'`를 부여합니다.

- `createWebApiPdfRasterProvider(endpoint)`
  - HTTP 프로토콜:
    - `POST {endpoint}/documents` with `{ bytes: base64Pdf }`
    - `GET {endpoint}/documents/{documentId}/preview?pageIndex=0`
    - `GET {endpoint}/documents/{documentId}/tile?pageIndex=0&dpi=192&tileX=0&tileY=0&tileWidth=512&tileHeight=512`

- `createWebSocketPdfRasterProvider(endpoint)`
  - JSON RPC 메서드: `open`, `renderPreview`, `renderTile`
  - 응답 이미지는 `{ image, contentType, width, height, dpi, pageIndex, kind }` 형태입니다.

## 뷰어

- `createPdfGpuViewer(options): Promise<PdfGpuViewerController>`
  - `options.provider`가 필수입니다.
  - `options.providerKind`는 상태 표시용 공급자 종류입니다.
  - `options.engine`은 이전 호출부 호환용 alias입니다.
  - `options.viewMode`: `'single' | 'spread'`
  - `options.spreadPlacement`: `'first-left' | 'first-right'` (`spreadPairing: 'paired'`에서는 무시)
  - `options.spreadPairing`: `'alone' | 'paired'`, 기본 `'alone'`. `alone` = (1), (2,3), (4,5)…, `paired` = (1,2), (3,4)…
  - `options.fitMode`: `'none' | 'width' | 'height' | 'page'`
  - `options.scrollMode`: `'continuous' | 'page'`
  - `options.detailDpi`: detail tile 래스터 요청 DPI입니다. `144..384` 범위에서 48 DPI 단위로 정규화됩니다.
  - `options.pixelRatio`: 합성 캔버스 backing store의 기기 픽셀 비율입니다. 레이아웃·타일 좌표는 CSS 픽셀을 유지하고 렌더러가 backing 해상도만 확대합니다. 기본값은 `window.devicePixelRatio`(브라우저 밖에서는 `1`)이며, 브라우저 확대나 디스플레이 이동으로 값이 바뀌면 따라갑니다. 옵션으로 지정한 값은 바뀌지 않습니다. backing store의 한 변이 8192px를 넘으면 그 안에 들어오도록 비율을 낮춥니다.
  - `options.colorAdjustments`: 초기 페이지 표시 색상입니다. `invert` 기본값은 `false`, `brightness` 기본값은 `0`입니다.
  - `options.transparentBackground`: 페이지 사이와 바깥을 투명하게 렌더링해 컨테이너 배경을 표시합니다. 기본값은 `false`입니다.
  - `options.deskew`: PDFium 스캔 페이지의 작은 기울기를 표시할 때 자동 보정합니다. 기본값은 `false`입니다.
  - 공개 메서드:
    - `load(source)`
    - `setZoom(value)`
    - `zoomIn()`
    - `zoomOut()`
    - `setViewMode(mode, fitMode?)`는 보기와 맞춤 정책을 한 번에 적용합니다.
    - `setSpreadPlacement(placement)`
    - `setSpreadPairing(pairing)` — 런타임 전환. 현재 페이지가 든 새 행의 첫 페이지로 착지하고 구독자에게 알립니다
    - `setFitMode(mode)`
    - `setScrollMode(mode)`
    - `setDetailDpi(dpi)`
      - `setDeskew(enabled)`은 열린 문서에서 기울임 보정을 켜거나 끕니다. 보정이 켜지면 PDFium 미리보기에서 각도를 측정하고, 합성과 주석·북마크 좌표에 같은 각도를 씁니다.
    - `setColorAdjustments({ invert?, brightness? })` — 지정한 항목만 갱신하고 WebGPU 페이지를 다시 합성합니다.
    - `fitWidth()`
    - `fitHeight()`
    - `fitPage()`
    - `scrollToPage(index)`
    - `getPageTransform(pageIndex)` — 표시 방향 기준 PDF 좌상단 포인트를 뷰포트 CSS 픽셀로 옮기는 affine 행렬입니다.
    - `getState()`
    - `subscribe(listener)`
    - `subscribeViewport(listener)`는 스크롤·크기·줌·보정 각도로 좌표가 바뀌면 프레임당 한 번 알립니다. 등록 시에도 즉시 한 번 호출합니다.
    - `dispose()`

## 스캔 페이지 기울기

- PDFium은 `renderPreview({ pageIndex, detectSkew: true })` 요청에 `skewDegrees`를 돌려줍니다. 양수는 화면 기준 시계 방향입니다. `0`은 기울기가 작거나 신뢰할 측정값이 없는 경우를 포함합니다. 프리뷰와 상세 타일의 소스 픽셀은 원본 방향입니다.
- 뷰어는 96 DPI 프리뷰에서 페이지별 각도를 구합니다. 본문이 담긴 스캔 이미지가 대부분을 차지하는 페이지에서 ±3° 범위를 검사하고 0.15° 이상일 때 보정합니다. 양쪽 보기에서도 페이지별 각도를 각각 사용합니다.
- `getPageTransform`의 `{a,b,c,d,e,f}`는 `x′ = a*x + c*y + e`, `y′ = b*x + d*y + f`를 뜻합니다. 원점은 PDF의 기본 방향이 반영된 페이지의 좌상단이며 y는 아래로 증가합니다. 프리뷰의 보정 각도가 확정되면 `subscribeViewport`로 알립니다. 행렬에는 가로·세로 스크롤 위치가 반영됩니다.
- `projectOverlays`의 `left/top/width/height`는 보정 전 사각형입니다. `rotation`이 있으면 `centerX/centerY` 뷰포트 픽셀을 기준으로 `radians`만큼 회전합니다.
- `captureRegion`은 화면과 같은 방향의 PNG를 내보냅니다. 저장할 `rect`는 선택 영역을 역변환한 뒤 원본 PDF 좌표에서 구한 축 정렬 경계입니다. PDF 파일은 읽기만 합니다.

## 상태

- `PdfGpuViewerState`
  - `provider`: `'in-memory' | 'webapi' | 'websocket'`
  - `endpoint`: 원격 공급자 주소
  - `viewMode`: 현재 단일/양쪽 보기
  - `spreadPlacement`: 양쪽 보기에서 첫 페이지 좌우 배치
  - `spreadPairing`: 양쪽 보기 행 구성 `'alone' | 'paired'`
  - `fitMode`: 현재 맞춤 정책
  - `scrollMode`: 현재 스크롤 정책
  - `queueDepth`: 뷰어의 래스터 요청 슬롯 수. 로컬 PDFium은 문서에 배정 가능한 워커를 최대 4개까지 사용합니다. 메인 스레드 폴백은 1, 내장 Web API/WebSocket은 3입니다.
  - `renderQuality`: `'idle' | 'preview' | 'detail'`
  - `detailDpi`: 현재 detail tile 래스터 요청 DPI
  - `colorAdjustments`: 컨트롤러가 제공하는 확정 설정값 `{ invert, brightness }`
  - `backend`: `'webgpu' | 'unsupported' | 'error'`
  - `loadPhase`: `'idle' | 'opening' | 'rendering' | 'ready' | 'error'`
  - `loadProgress`: 0..100 progress for opening and the initial viewport
  - `loadProgressDeterminate`: whether the download response exposed a usable total size
  - `loadedPages` / `loadPageCount`: initial preview pages completed and target count

## 페이지 색상 조정

`@pdfgpu/core`의 `setColorAdjustments`는 preview와 detail 타일에 역상, 밝기, 대비,
채도 순서로 적용합니다. 밝기는 RGB 오프셋 `-1..1`, 대비는 중간 회색을 중심으로 하는
배율 `0..2`, 채도는 휘도를 중심으로 하는 배율 `0..2`입니다. 채도 `0`은 흑백입니다.
각 단계의 채널은 `0..1`로 제한합니다. 부분 입력은 지정한 항목만 바꾸며 유한하지 않은
값은 무시합니다. `setColorAdjustments(DEFAULT_COLOR_ADJUSTMENTS)`로 초기 색상을 복원합니다.
`updateColorAdjustments`와 `sameColorAdjustments`는 동일한 정규화와 비교 규칙을 제공합니다.

효과의 지원 여부는 `backend === 'webgpu'`로 확인합니다. WebGPU 장치가 손실되면
구독자에게 상태 변화를 알리고, 복구된 장치에 현재 설정을 적용합니다. 컨트롤러에서
문서를 교체해도 설정이 유지됩니다. Canvas 2D 경로, 페이지 바깥 영역, DOM 오버레이와
`captureRegion` 결과는 원래 색상을 사용합니다.

## 상호작용 API

`viewer/interaction.ts`의 `createViewerInteractionState`, `reduceViewerInteraction`,
`normalizeViewerPage`, `viewerModeParts`는 package root에서도 export됩니다. 이
reducer는 DOM이나 React에 의존하지 않으므로 소비자별 UI adapter가 같은 페이지
이동·휠·키보드 규칙을 공유할 수 있습니다.
