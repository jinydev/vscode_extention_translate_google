# Live Google Translate (Insert Below)

VS Code 에디터(마크다운 문서 등)에서 문장이나 블록을 선택한 뒤 **단축키 또는 마우스 우클릭** 한 번으로 **다음 줄에 번역된 문장을 자동 삽입**하는 확장팩입니다.

PHP의 [`stichoza/google-translate-php`](https://github.com/Stichoza/google-translate-php) 방식을 TypeScript로 이식하여 **별도의 Google API 키나 결제 설정 없이도** 바로 번역할 수 있습니다.

## 주요 기능

- **선택 → 단축키 / 우클릭 → 다음 줄 자동 삽입**
  - 마크다운 문장, 단락, 리스트 등을 블록으로 선택하고 `Cmd+Option+T` (macOS) / `Ctrl+Alt+T` (Windows/Linux) 또는 마우스 우클릭 → **Google Translate: Translate & Insert Below** 실행.
  - 원문은 그대로 유지되고, 바로 다음 줄에 번역문이 삽입됩니다.
  - 다중 커서 선택 및 단일 `Cmd+Z` 실행 취소를 지원합니다.
- **기본 영어 → 한국어(`EN → KO`) + 손쉬운 설정 변경**
  - 기본 번역 방향은 `en → ko`입니다.
  - 우측 하단 상태바(`🌐 EN → KO`)를 클릭하거나 VS Code 설정(`jinyTranslate.sourceLanguage`, `jinyTranslate.targetLanguage`)에서 언제든 언어를 변경할 수 있습니다.
- **마크다운 구문 자동 보호**
  - 코드 블록(```` ``` ````), 인라인 코드(`` `code` ``), KaTeX 수식(`$...$`, `$$...$$`), 링크/이미지 URL, HTML 태그, GitHub Alert(`[ !NOTE ]` 등)를 마스킹하여 깨짐 없이 번역합니다.
- **API 키 불필요 (`stichoza` 호환 엔진)**
  - `translate_a/single` 엔드포인트(`gtx` 기본 + `webapp` `tk` 토큰 생성기 폴백) 지원.
  - 긴 문장 자동 `POST` 전환, 단락/문장 단위 분할 청킹, 메모리 LRU 캐시, HTTP 429/5xx 지수 백오프 재시도 지원.
  - 필요 시 공식 API 키(`jinyTranslate.googleApiKey`) 입력 시 공식 API v2로 전환 가능.

## 단축키

| 기능 | macOS | Windows / Linux |
| --- | --- | --- |
| 다음 줄에 번역 삽입 (기본 EN → KO) | `Cmd + Option + T` 또는 `Cmd + K T` | `Ctrl + Alt + T` 또는 `Ctrl + K T` |
| 다음 줄에 역방향 번역 삽입 (예: KO → EN) | `Cmd + Option + R` | `Ctrl + Alt + R` |
| 선택 영역을 번역문으로 바로 교체 | `Cmd + K Shift + T` | `Ctrl + K Shift + T` |
