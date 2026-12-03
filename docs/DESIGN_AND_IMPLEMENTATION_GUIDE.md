# Jiny Google Translate — VS Code 확장팩 기능 및 구현 가이드

- **프로젝트 경로**: `/Users/hojin9/dev/projects/vscode_extentions/jiny_translate_google`
- **핵심 벤치마크**: PHP `stichoza/google-translate-php`의 무토큰(No-API-Key) 번역 아키텍처 + VS Code 개발자/문서 작성자 워크플로우 최적화
- **목표**: 별도의 유료 API 키 설정 없이도 즉시 대용량 텍스트·마크다운·i18n JSON·코드 주석을 안전하고 빠르게 번역할 수 있는 **올인원 VS Code 번역 확장팩** 설계

---

## 1. `stichoza/google-translate-php` 동작 원리 분석 및 TypeScript 이식 전략

### 1.1 핵심 통신 구조
`stichoza/google-translate-php`는 Google Translate의 공개 웹 엔드포인트(`translate_a/single`)를 사용해 API 키 없이 번역을 수행합니다.

- **기본 엔드포인트**:
  - `https://translate.googleapis.com/translate_a/single` (기본, 안정적)
  - `https://translate.google.com/translate_a/single` (폴백/커스텀 `baseUrl` 설정 가능)
- **클라이언트 모드 (`client` 파라미터)**:
  - `gtx` (기본값): Chrome 확장/클라이언트용 경로로 `tk` 토큰 검증이 느슨하고 응답 속도가 빠름.
  - `webapp` (폴백): 웹 인터페이스용 경로로 `GoogleTokenGenerator`가 계산한 `tk` 파라미터를 함께 전송.
- **요청 파라미터**:
  ```text
  client=gtx (또는 webapp)
  sl=auto (원본 언어 코드, 자동 감지 시 auto)
  tl=ko   (대상 언어 코드)
  hl=ko   (사전/오타 제안 UI 언어)
  dt=t    (번역문 세그먼트)
  dt=bd   (단어 사전 품사별 뜻 — 단일 단어/숙어 호버 번역에 활용)
  dt=rm   (발음 기호 / 로마자 표기)
  dt=qca  (철자 교정 제안)
  ie=UTF-8 & oe=UTF-8
  tk=<생성 토큰> (webapp 모드 시)
  q=<번역할 텍스트>
  ```
- **GET vs POST 자동 전환**:
  - 짧은 텍스트(`< 1,500 bytes`)는 `GET`, 긴 텍스트는 URL 길이 제한(HTTP 414)을 피하기 위해 `POST` (`Content-Type: application/x-www-form-urlencoded; charset=utf-8`)로 전송합니다.

### 1.2 응답 JSON 파싱 구조
```json
[
  [
    ["번역된 문장 1", "Original sentence 1", null, null, 1],
    ["번역된 문장 2", "Original sentence 2", null, null, 1]
  ],
  [
    ["noun", ["예시", "본보기"], ...]   // dt=bd (단어 사전)
  ],
  "en",                                // 인덱스 [2]: 자동 감지된 원본 언어 코드
  ...
]
```
- `response[0]`: 각 문장 조각 `[translated, original]`을 순회 결합해 최종 번역문 복원
- `response[1]`: 단어 검색 시 품사별 다중 뜻(사이드바/호버 사전 표시용)
- `response[2]`: 자동 감지된 원본 언어 코드 (`detectedSourceLang`)
- `response[0][last][2]` / `[3]`: 발음(Transliteration) 정보 (`dt=rm`)

### 1.3 대용량 번역 & 안정성 설계 (필수 보강 포인트)
`stichoza` 방식을 그대로 VS Code에서 대량 문서에 쓰려면 아래 4가지 장치가 반드시 필요합니다.

1. **지능형 청킹(Smart Chunking)**:
   - 단건 요청 한계(~5,000자)를 넘지 않도록 **문단(`\n\n`) → 줄바꿈(`\n`) → 문장(`. `, `? `, `! `) 단위**로 안전하게 분할(기본 청크 크기: `3,000자`).
2. **레이트 리밋(HTTP 429) 방어**:
   - 요청 간 기본 딜레이(`requestDelayMs`, 기본 `250ms`) + 동시성 제한(`concurrency: 2`).
   - `429 Too Many Requests` / `503` 발생 시 **지수 백오프(Exponential Backoff: 1s → 2s → 4s)** 재시도 및 `gtx ↔ webapp` 자동 폴백.
3. **로컬 캐시 (LRU + 디스크 캐시)**:
   - `SHA-256(sl + tl + text)` 키로 최근 번역 결과를 메모리·글로벌 스토리지에 캐싱하여, 동일 문장 재번역 시 네트워크 호출 `0회` 및 `0ms` 즉시 응답.
4. **플러그형 프로바이더 아키텍처 (정책·상용 안전성 확보)**:
   - 비공식 웹 엔드포인트는 Google의 IP 속도 제한 영향을 받을 수 있으므로, `TranslationProvider` 인터페이스로 추상화하여:
     - **기본**: `GoogleFreeProvider` (`stichoza` 방식, 토큰/키 불필요)
     - **선택 옵션**: `GoogleCloudApiProvider` (공식 API Key 입력 시 전환 가능) · 사용자 프록시(`httpProxy`) 지원.

---

## 2. 핵심 기능 명세 (Features)

### F1. 선택 영역 번역 후 다음 줄 자동 삽입 (핵심 기본 워크플로우)
코드 편집기(마크다운 문서 등)에서 문장이나 문단 블록을 선택한 뒤 **단축키(`Cmd + Option + T` / `Ctrl + Alt + T`, 또는 `Cmd + K T`)** 또는 **마우스 우클릭 메뉴**를 실행하면, **선택한 블록의 바로 다음 줄에 번역된 문장이 자동으로 삽입**됩니다.

- **기본 언어 설정**: **영어(`en`) → 한국어(`ko`)** (설정 `jinyTranslate.sourceLanguage` / `jinyTranslate.targetLanguage` 및 하단 상태바 클릭으로 언제든 변경 가능)
- **스마트 마크다운/들여쓰기 보존**:
  - 선택한 블록의 인라인 코드(`` `...` ``), 수식(`$...$`), URL, 코드 블록을 손상 없이 유지하고 문장만 자연스럽게 번역합니다.
  - 설정(`jinyTranslate.insertBlankLine`, `jinyTranslate.insertPrefix`)을 통해 바로 다음 줄 삽입(`\n`), 빈 줄 띄우고 삽입(`\n\n`), 또는 인용구 접두사(`> `) 부착 등을 자유롭게 선택할 수 있습니다.
- **보조 명령어**:
  - **번역 후 다음 줄 삽입 (역방향 `KO → EN`)**: `Cmd + Option + R` / `Ctrl + Alt + R`
  - **선택 영역 치환 (Replace)**: 원문을 번역문으로 교체
  - **언어 선택 후 다음 줄 삽입**: 일회성 대상 언어(`ja`, `zh-CN`, `en`, `ko` 등) 선택
  - **전체 마크다운 문서 번역**: 새 파일 또는 문단별 대역(Bilingual) 생성

*(참고: `Cmd + Shift + T`는 VS Code 기본 "닫은 편집기 다시 열기" 단축키이므로 충돌을 피하기 위해 `Cmd + Option + T` / `Cmd + K T`를 기본 단축키로 지정합니다.)*

### F2. 호버 번역 & 단어 사전 (Hover Translate)
- 코드 주석이나 문서 단어를 드래그 선택하거나 마우스를 올렸을 때(옵션 `hoverTranslate: "selection" | "always" | "off"`), **번역문 + 품사별 사전 뜻(`dt=bd`) + 발음(`dt=rm`)**을 깔끔한 마크다운 호버 툴팁으로 표시합니다.

### F3. 개발자 네이밍 번역기 (Variable / Identifier Naming)
- 한글로 변수/함수 의도를 적고 선택 (예: `사용자 인증 토큰 갱신`) → 단축키 실행 → 영문 번역 후 즉시 케이스 변환 QuickPick 제공:
  - `camelCase`: `refreshUserAuthToken`
  - `PascalCase`: `RefreshUserAuthToken`
  - `snake_case`: `refresh_user_auth_token`
  - `kebab-case`: `refresh-user-auth-token`
  - `UPPER_SNAKE_CASE`: `REFRESH_USER_AUTH_TOKEN`

### F4. 마크다운 구조 보존 전체 문서 번역 (Markdown-Safe Document Translate)
`.md` 문서 전체를 번역할 때 **마크다운 문법이 깨지지 않도록 보호 토큰 치환(Masking → Translate → Unmasking)** 파이프라인을 적용합니다:
- **자동 보호 대상 (번역 제외)**:
  - YAML Front Matter (`--- ... ---`)
  - 펜스 코드 블록 (```` ```lang ... ``` ````) 및 Mermaid 다이어그램
  - 인라인 코드 (`` `...` ``)
  - KaTeX 수학 공식 (`$...$`, `$$...$$`)
  - 이미지/링크 URL (`![alt](url)`에서 `url`은 보존하고 `alt`만 선택 번역)
  - HTML 태그(`<div class="page"/>`, `<!-- pagebreak -->`) 및 GitHub Alerts 키워드(`[!NOTE]`, `[!WARNING]` 등)
- **출력 방식**:
  - 새 파일 생성 (`README.md` → `README_ko.md` / `README_en.md`)
  - 분할 탭으로 원문/번역문 나란히 열기
  - **문단별 대역(Bilingual) 모드**: 원문 문단 바로 아래에 번역 문단을 교차 배치

### F5. 코드 주석 & i18n JSON 일괄 번역
- **코드 주석 전용 번역**: `.ts`, `.js`, `.py`, `.php`, `.go`, `.java` 파일에서 **주석(`//`, `/* */`, `#`)만 추출해 번역**하여 코드 실행 로직은 1바이트도 건드리지 않음.
- **i18n JSON 번역 (`en.json` → `ko.json`, `ja.json`)**:
  - 중첩 JSON의 키(Key)는 유지하고 문자열 값(Value)만 배치 번역.
  - 치환 변수(`{name}`, `{{count}}`, `%s`, `%d`, `:id`)를 마스킹하여 포맷 문자열 손상 0건 보장.
- **탐색기 다중 파일 일괄 번역**: 여러 `.md` / `.txt` / `.json` 파일을 선택해 우클릭으로 한 번에 번역 (진행률 바 + 취소 버튼 지원).

### F6. 사이드바 전용 번역 패널 (Activity Bar WebviewView)
- VS Code 좌측 활동 표시줄에 전용 번역 뷰 제공:
  - 원본/대상 언어 선택, 언어 스왑(`⇄`), 자동 감지 언어 배지
  - 입력창(또는 에디터 선택 영역 자동 연동) → 실시간 번역 결과
  - 사전 뜻(`dt=bd`) · 발음(`dt=rm`) · 최근 번역 히스토리(최대 50건)
  - 원클릭 **복사** / **현재 에디터 커서에 삽입** 버튼

### F7. 하단 상태바 빠른 언어 전환
- 상태바 우측에 `$(globe) Auto → KO` 표시, 클릭 시 즐겨찾기 언어(`ko`, `en`, `ja`, `zh-CN`, `fr`, `de`, `es` 등)를 1초 만에 전환.

---

## 3. 프로젝트 디렉터리 및 모듈 아키텍처

```text
jiny_translate_google/
├── package.json                  # 확장 메타데이터, 명령어, 단축키, 메뉴, 설정 스키마
├── tsconfig.json
├── build.js                      # esbuild 번들러 (extension.js + sidebar webview.js)
├── media/
│   └── icon.png                  # 마켓플레이스 아이콘
├── docs/
│   └── DESIGN_AND_IMPLEMENTATION_GUIDE.md
├── src/
│   ├── extension.ts              # 활성화, 명령어/메뉴/상태바/HoverProvider/WebviewView 등록
│   ├── constants.ts              # 언어 목록, 명령 ID, 기본 상수
│   ├── core/
│   │   ├── types.ts              # TranslationProvider, TranslateRequest/Result 인터페이스
│   │   ├── tokenGenerator.ts     # stichoza GoogleTokenGenerator TypeScript 포팅 (TKK/tk 계산)
│   │   ├── googleFreeProvider.ts # translate_a/single (gtx/webapp, GET/POST, 재시도/백오프)
│   │   ├── googleApiProvider.ts  # (선택) 공식 Google Cloud Translation API Key 프로바이더
│   │   ├── translationCache.ts   # SHA-256 기반 메모리+디스크 LRU 캐시
│   │   ├── textChunker.ts        # 문단/문장 경계 기반 스마트 청크 분할기
│   │   └── translatorService.ts  # 캐시 + 청킹 + 동시성 제어 + 진행률/취소 통합 서비스
│   ├── parsers/
│   │   ├── markdownMasker.ts     # 코드블록/KaTeX/Mermaid/URL/Alert/FrontMatter 마스킹·복원
│   │   ├── i18nJsonTranslator.ts # JSON 키·플레이스홀더({var}, %s) 보존 배치 번역기
│   │   ├── commentExtractor.ts   # 소스 코드 주석만 안전하게 추출/치환
│   │   └── caseConverter.ts      # camelCase/PascalCase/snake_case/kebab-case 변환기
│   └── ui/
│       ├── sidebarProvider.ts    # Activity Bar WebviewView 프로바이더
│       ├── hoverProvider.ts      # 에디터 선택 영역/단어 호버 번역 프로바이더
│       ├── statusBar.ts          # 하단 빠른 언어 전환 상태바
│       └── webview/
│           ├── sidebar.ts        # 사이드바 UI 스크립트
│           └── sidebar.css       # VS Code 테마 변수 연동 깔끔한 UI 스타일
├── test/                         # node:test 기반 TDD 자동화 테스트
│   ├── 01_token_and_parser.test.js
│   ├── 02_chunker_and_masker.test.js
│   ├── 03_i18n_and_naming.test.js
│   └── 04_live_translation.test.js
└── sample/                       # 기능 검증용 마크다운 / i18n JSON / 코드 주석 샘플
```

---

## 4. 핵심 모듈 구현 설계 상세

### 4.1 `src/core/googleFreeProvider.ts` (Stichoza 핵심 엔진)
```ts
export interface TranslateOptions {
  source: string;      // 'auto' | 'en' | 'ko' | ...
  target: string;      // 'ko' | 'en' | ...
  client?: 'gtx' | 'webapp';
  baseUrl?: string;
  signal?: AbortSignal;
}

export interface TranslateResult {
  text: string;
  detectedSource: string;
  pronunciation?: string;
  dictionary?: Array<{ pos: string; terms: string[] }>;
  raw?: unknown;
}
```
- **핵심 구현 규칙**:
  1. 요청 URL 조립: `dt=t&dt=bd&dt=rm&dt=qca` 다중 쿼리 포함.
  2. `text.length > 1000`이면 `POST` + `application/x-www-form-urlencoded`로 `q` 본문 전송.
  3. `User-Agent` 헤더를 일반 브라우저 문자열로 설정하고, 타임아웃(`15s`) 및 `AbortSignal`(VS Code 취소 버튼 연동) 지원.
  4. HTTP `429` 또는 `5xx` 수신 시 `gtx → webapp`(토큰 포함) 폴백 및 지수 백오프(최대 3회) 후 실패 시 명확한 사용자 안내.

### 4.2 `src/parsers/markdownMasker.ts` (마크다운 무손실 보호)
```mermaid
flowchart LR
    A["원본 Markdown"] --> B["1. 보호 영역 추출<br/>FrontMatter / Fence / Mermaid<br/>KaTeX / InlineCode / URL / Alert"]
    B --> C["2. 고유 플레이스홀더 치환<br/>[[[JINY_0]]], [[[JINY_1]]]"]
    C --> D["3. 청크 분할 + Google 번역<br/>(≤3000자, 딜레이/재시도/캐시)"]
    D --> E["4. 플레이스홀더 원복<br/>(공백 변형 허용 정규식 매칭)"]
    E --> F["문법 100% 보존된 번역 Markdown"]
```
- **주의할 엣지 케이스**: Google 번역기가 `[[[JINY_0]]]` 양옆에 공백을 넣거나 괄호를 전각으로 바꿀 수 있으므로, 플레이스홀더는 **숫자 전용 고유 토큰 (`⟪0⟫` 또는 `ZXQ0ZXQ`)**을 사용하고 복원 시 대소문자·주변 공백 변형을 허용하는 정규식으로 100% 안전하게 복원합니다.

### 4.3 `package.json` 주요 설정 스키마
| 설정 키 | 타입 | 기본값 | 설명 |
| :--- | :--- | :--- | :--- |
| `jinyTranslate.sourceLanguage` | `string` | `"en"` | 기본 원본 언어 (`en`, `ko`, `auto`, `ja`, `zh-CN` 등) |
| `jinyTranslate.targetLanguage` | `string` | `"ko"` | 기본 번역 대상 언어 (`ko`, `en`, `ja`, `zh-CN` 등) |
| `jinyTranslate.insertBlankLine` | `boolean` | `false` | 다음 줄 삽입 시 원문과 번역문 사이에 빈 줄 1개 추가 여부 |
| `jinyTranslate.insertPrefix` | `string` | `""` | 삽입되는 번역문 앞에 붙일 선택적 접두사 (예: `"> "` 또는 `""`) |
| `jinyTranslate.client` | `string` | `"gtx"` | Google 클라이언트 모드 (`gtx` / `webapp`) |
| `jinyTranslate.baseUrl` | `string` | `"https://translate.googleapis.com/translate_a/single"` | 커스텀/미러 엔드포인트 URL |
| `jinyTranslate.chunkSize` | `number` | `3000` | 대용량 번역 시 1회 요청 최대 글자 수 |
| `jinyTranslate.requestDelayMs` | `number` | `250` | 연속 청크 요청 간 지연 시간(ms, 429 방지) |
| `jinyTranslate.hoverTranslate` | `string` | `"selection"` | 호버 번역 모드 (`selection` / `off`) |
| `jinyTranslate.enableCache` | `boolean` | `true` | 동일 문장 로컬 캐싱 사용 여부 |
| `jinyTranslate.googleApiKey` | `string` | `""` | (선택) 공식 Google Cloud Translation API 키 |

---

## 5. 단계별 구현 로드맵 (TDD 기반)

| 단계 | 작업 내용 | 검증 기준 (Test / Acceptance) |
| :--- | :--- | :--- |
| **Phase 1: Core Engine** | 프로젝트 스캐폴딩(`package.json`, `esbuild`), `tokenGenerator.ts`, `googleFreeProvider.ts`, `textChunker.ts`, `translationCache.ts`, `translatorService.ts` 구현 | `test/01`~`02`: 토큰 생성, 10,000자 청킹 분할/결합, 캐시 히트, 429 백오프 모의 테스트 + 실제 한↔영 번역 통과 |
| **Phase 2: Smart Parsers** | `markdownMasker.ts`, `i18nJsonTranslator.ts`, `commentExtractor.ts`, `caseConverter.ts` 구현 | `test/02`~`03`: 코드블록·KaTeX·Mermaid·URL·`{var}` 플레이스홀더 손상 0건 검증 |
| **Phase 3: Editor Commands** | 선택 치환 / 아래 삽입 / 네이밍 변환 / 전체 문서 번역 / 대역 문서 생성 / 탐색기 일괄 번역 / 상태바 / HoverProvider 구현 | VS Code 명령어·진행률 바·취소 동작 검증 |
| **Phase 4: Sidebar UI & Packaging** | Activity Bar 번역 사이드바 Webview + 히스토리/사전 UI + 아이콘 제작 + `sample/` 데모 파일 + `.vsix` 패키징 | `npm test` 100% 통과, `npx vsce package` 경고 0건 |

---

## 6. 운영 및 주의사항

1. **비공식 엔드포인트 특성 안내**: `stichoza/google-translate-php`와 동일한 공개 웹 엔드포인트 방식은 개인 개발·학습·문서 번역에 매우 유용하지만, 단시간에 수백 건 이상 과도한 병렬 요청을 보내면 Google에서 일시적으로 `HTTP 429` 제한을 걸 수 있습니다. 따라서 기본 동시성(`2`)·요청 간 딜레이(`250ms`)·캐싱을 기본 활성화하고, 대규모 상용 자동화 환경에서는 설정에서 공식 `googleApiKey`로 전환할 수 있도록 설계합니다.
2. **프라이버시**: 번역할 텍스트가 외부 Google 번역 서버로 전송되므로, 사내 기밀 코드 전체가 의도치 않게 전송되지 않도록 **호버 번역은 기본 `"selection"` 모드(사용자가 직접 드래그 선택한 텍스트만 번역)**로 설정합니다.
