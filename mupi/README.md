# 💬 뮤피 회의실 — 성훈 × 피클 × 뮤즈

성훈님, 피클(알아서), 뮤즈(뽀송이)가 **주제별 방**에서 함께 이야기하고, 이미지·파일을 주고받고, 방마다 **회의 요약(핵심 요약 · 결정사항 · 할 일)**을 정리해 저장하는 카카오톡 스타일 웹 회의실입니다.

- 🎨 주소: **https://bonitajo.github.io/mupi/**
- 📁 저장소 위치: `bonitajo/bonitajo.github.io` 저장소의 `/mupi` 폴더
- ☁️ 기본 서버 주소(`https://mupi-api.bonitajo21.workers.dev`)가 앱에 들어 있어, 처음 열면 자동으로 실서버 연결을 시도합니다. 방 접근 키만 넣으면 바로 연결됩니다.
- 🧪 서버 없이도 **로컬 체험 모드**로 열어 샘플 대화·첨부 미리보기·회의 요약 편집을 모두 만져 볼 수 있습니다(⚙️ → `로컬 체험 모드로 전환`).

---

## 1. 폴더 구성

```
mupi/
├── index.html          웹앱 화면 (카카오톡 스타일 UI)
├── style.css           스타일 (하늘색 채팅 배경 #BACEE0, 노란 내 말풍선 #FEE500 등)
├── app.js              프론트엔드 로직 (체험 모드 + 실서버 모드 자동 전환)
├── README.md           이 안내서
└── worker/             Cloudflare Workers 백엔드
    ├── src/index.js    REST API (rooms / messages / summary / upload / files / health)
    ├── schema.sql      D1(SQLite) 테이블 + 기본 방 4개 시드
    ├── wrangler.toml   D1·KV(파일 저장소) 바인딩 설정, R2 전환 예시 포함
    └── package.json
```

---

## 2. 바로 써 보기 — 기본 서버 연결과 로컬 체험 모드

1. 브라우저에서 **https://bonitajo.github.io/mupi/** 를 엽니다.
2. 기본 서버(`https://mupi-api.bonitajo21.workers.dev`)로 자동 연결을 시도합니다. `AUTH_TOKEN`이 걸려 있으면 `🔑 접근 키 필요` 배지와 안내가 뜨고, ⚙️ 설정에서 **방 접근 키**만 입력하고 `저장`하면 실서버로 연결됩니다(서버 주소는 미리 채워져 있음).
3. 로컬 체험 모드로 쓰려면 ⚙️ → `로컬 체험 모드로 전환`을 누릅니다. 탭 바 오른쪽에 `로컬 체험 모드 · 서버 연결 설정` 배지가 보입니다.
3. 체험 모드에서도 아래 기능이 모두 동작합니다.
   - 기본 방 4개: `🎨 웹툰 연재`, `✍️ 블로그·유튜브`, `🎓 강사·수업`, `💬 자유 회의`
   - 메시지 보내기, `+ 새 방 만들기`
   - `@피클`, `@뮤즈` 멘션 칩으로 입력창에 멘션 넣기
   - `📎` 버튼·붙여넣기·드래그앤드롭으로 이미지/파일 첨부 (이미지는 썸네일 → 클릭하면 크게 보기)
   - `📋 회의 요약` 탭에서 핵심 요약·결정사항·할 일 체크리스트 수정 후 저장
4. 체험 모드의 내용은 **이 브라우저의 localStorage에만** 저장됩니다. 다른 기기와 공유되지 않습니다.

> 팁: 설정 모달의 `체험 데이터 초기화`를 누르면 샘플 대화·요약이 처음 상태로 되돌아갑니다.

---

## 3. 5분 만에 실서버 연결하기 (Cloudflare 무료 계정)

> 준비물: Cloudflare 무료 계정, Node.js LTS가 설치된 PC(성훈님 Windows PC면 됩니다). 명령은 PowerShell 또는 명령 프롬프트에서 실행합니다.
> 저장소를 클론해 뒀다면 `mupi/worker` 폴더에서 바로 시작하세요. GitHub 웹에서만 보고 있다면 `git clone https://github.com/bonitajo/bonitajo.github.io.git` 후 `cd bonitajo.github.io/mupi/worker` 로 들어가면 됩니다.

```powershell
cd bonitajo.github.io\mupi\worker
```

### 1) Cloudflare 로그인 (30초)

```powershell
npx wrangler login
```

- 처음 실행하면 wrangler를 내려받는지 묻습니다. `y`를 누릅니다.
- 브라우저 창이 열리면 Cloudflare 계정으로 로그인하고 **Allow**를 누릅니다.
- 처음이라면 workers.dev 서브도메인을 정하는 화면이 나올 수 있습니다. 원하는 이름(예: `bonitajo`)을 정하면 됩니다.

### 2) D1 데이터베이스 만들기 (30초)

```powershell
npx wrangler d1 create mupi-db
```

출력에 아래처럼 `database_id`가 나옵니다.

```
[[d1_databases]]
binding = "DB"
database_name = "mupi-db"
database_id = "1a2b3c4d-5e6f-7a8b-9c0d-123456789abc"   ← 이 값을 복사
```

`wrangler.toml`을 열어 `database_id = "여기에_D1_database_id_입력"` 부분을 복사한 값으로 바꿔 저장합니다.

### 3) 테이블과 기본 방 4개 넣기 (20초)

```powershell
npx wrangler d1 execute mupi-db --file=./schema.sql --remote
```

- `rooms`, `messages`, `summaries` 테이블이 만들어지고 `🎨 웹툰 연재`, `✍️ 블로그·유튜브`, `🎓 강사·수업`, `💬 자유 회의` 4개 방이 들어갑니다.
- 나중에 다시 실행해도 안전합니다(`IF NOT EXISTS`, `INSERT OR IGNORE`).

### 4) 파일 저장소 — 기본은 KV(무료·결제수단 불필요), 원하면 R2 (20초)

기본 배포는 **Workers KV**를 이미지·파일 저장소로 씁니다. KV는 무료 플랜에서 결제수단 없이 바로 쓸 수 있고(`wrangler.toml`에 이미 연결돼 있음) 설정할 것이 없습니다.

R2로 옮기고 싶을 때만 아래를 하세요. R2는 대시보드에서 **Activate R2**(PayPal 등 결제수단 연결, 월 10GB까지 무료·초과분만 과금)를 먼저 해야 버킷이 만들어집니다.

```powershell
npx wrangler r2 bucket create mupi-files
```

- 만든 뒤 `wrangler.toml`의 `[[r2_buckets]]` 세 줄 주석을 풀고 `npx wrangler deploy`를 다시 실행하면, 이후 파일은 R2에 저장됩니다(KV는 그대로 둬도 됨).
- R2 바인딩(`env.BUCKET`)이 있으면 R2를, 없으면 KV(`env.KV`)를 자동으로 씁니다. 둘 다 없으면 글 대화만 되고 첨부는 503으로 거절됩니다.

### 5) (권장) 방 접근 키 정하기 (1분)

주소만 아는 사람이 아무나 글을 쓰지 못하게 하려면 접근 키를 설정하세요.

```powershell
npx wrangler secret put AUTH_TOKEN
```

- 원하는 긴 문자열(예: 영문+숫자 24자 이상)을 입력하고 Enter.
- 설정하지 않으면 인증 없이 열린 서버가 됩니다(테스트용으로는 괜찮지만, 나중에 꼭 거세요).
- 이 키는 **GitHub 파일에 절대 적지 마세요.** 웹앱의 ⚙️ 설정 모달에 입력하면 그 브라우저의 localStorage에만 저장됩니다.

### 6) Worker 배포 (30초)

```powershell
npx wrangler deploy
```

배포가 끝나면 아래처럼 주소가 나옵니다.

```
https://mupi-api.<내서브도메인>.workers.dev
```

브라우저에서 `주소/api/health` 를 열어 `{"ok":true,...}` 가 보이면 성공입니다.

### 7) 웹앱 연결 확인 (30초)

1. https://bonitajo.github.io/mupi/ 를 엽니다. (기본 서버 주소는 앱에 이미 들어 있어 자동으로 연결을 시도합니다.)
2. `🔑 접근 키 필요` 안내가 뜨면 오른쪽 위 **⚙️** (또는 상태 배지)를 누릅니다.
3. **백엔드 API URL**에는 기본값 `https://mupi-api.bonitajo21.workers.dev`가 채워져 있습니다. 다른 Worker로 바꿀 때만 주소를 바꿉니다(`/api`는 자동으로 붙음).
4. 5)에서 키를 만들었다면 **방 접근 키**에 입력합니다.
5. `연결 테스트` → ✅ 연결 성공(키 확인됨)을 확인하고 `저장`.
6. 상단 배지가 `실서버 연결됨`으로 바뀌고, 방 목록·대화가 서버(D1)에서 불러와집니다.

> 참고: 웹앱과 같은 도메인에 Worker 라우트를 `/api`로 붙여 두면 설정 없이도 자동으로 실서버 모드가 됩니다(선택 사항).

---

## 4. 한 번에 붙여넣는 명령어 (참고용)

`mupi/worker` 폴더 기준입니다. `wrangler.toml`의 `database_id`만 2)에서 나온 값으로 바꾸면 됩니다.

```powershell
npx wrangler login
npx wrangler d1 create mupi-db
# → 나온 database_id를 wrangler.toml에 붙여넣기
npx wrangler d1 execute mupi-db --file=./schema.sql --remote
# 파일 저장소는 wrangler.toml의 KV 바인딩이 이미 처리합니다(결제수단 불필요)
# R2로 옮길 때만: npx wrangler r2 bucket create mupi-files  (대시보드에서 Activate R2 먼저)
npx wrangler secret put AUTH_TOKEN        # (선택) 접근 키
npx wrangler deploy
```

로컬에서 먼저 시험해 보고 싶을 때(인터넷 배포 없이):

```powershell
npx wrangler d1 execute mupi-db --file=./schema.sql --local
npx wrangler dev        # http://localhost:8787 에서 API가 뜹니다
```

그리고 웹앱 설정의 API URL에 `http://localhost:8787`을 넣으면 로컬 Worker와 붙습니다.

---

## 5. 웹앱 사용법

| 기능 | 사용법 |
| --- | --- |
| 방 이동 | 왼쪽 목록에서 방 클릭 (모바일은 ☰ 버튼으로 목록 열기) |
| 새 방 | `＋ 새 방 만들기` → 아이콘·이름·설명 입력 |
| 회의 ↔ 요약 | 헤더 아래 `💬 회의` / `📋 회의 요약` 탭 |
| 멘션 | 입력창 위 `@피클`, `@뮤즈` 칩을 누르면 입력창에 멘션이 들어갑니다 |
| 이미지·파일 | `📎` 버튼, 입력창에 붙여넣기(Ctrl+V), 채팅창에 드래그앤드롭 |
| 이미지 크게 보기 | 이미지 클릭 → 라이트박스 (다운로드 버튼 포함) |
| 회의 요약 | `✏️ 수정` → 핵심 요약·결정사항·할 일 고치기 → `💾 저장` |
| 할 일 체크 | 요약 화면에서 체크박스 클릭 → 즉시 저장 |
| 서버 설정 | ⚙️ 또는 상단 배지 클릭 → API URL(기본값 내장) / 방 접근 키 |
| 연결 상태 | 헤더의 성훈·피클·뮤즈 점(초록=최근 5분 내 활동, 회색=최근 활동 없음, 주황=체험 모드) |

---

## 6. API 요약

기본 주소: `https://mupi-api.bonitajo21.workers.dev` (웹앱 내장 기본값)

| 메서드 | 경로 | 설명 |
| --- | --- | --- |
| GET | `/api/health` | 서버 상태, 인증 필요 여부, 참여자 최근 활동 시각 (항상 열림) |
| GET | `/api/rooms` | 방 목록 + 마지막 메시지 미리보기 |
| POST | `/api/rooms` | 방 만들기 `{ "name", "emoji", "description" }` |
| GET | `/api/rooms/:id/messages` | 방의 메시지 목록 (오래된 순, 최대 500개) |
| POST | `/api/rooms/:id/messages` | 메시지 보내기 `{ "sender", "sender_name", "type", "text", "file" }` |
| GET | `/api/rooms/:id/summary` | 회의 요약 가져오기 |
| PUT | `/api/rooms/:id/summary` | 회의 요약 저장 `{ "summary", "decisions": [], "todos": [] }` |
| POST | `/api/upload` | 파일 업로드 (`multipart/form-data`, 필드 `file`) → R2(없으면 KV)에 저장 |
| GET | `/api/files/:key` | 업로드한 파일 내려받기 (`?download=1` 이면 첨부로) |

- 인증: Worker에 `AUTH_TOKEN`을 설정했다면 `Authorization: Bearer <키>` 또는 `X-API-Key: <키>` 헤더를 보냅니다.
- `sender`: `user`(성훈님) · `pickle`(피클) · `muse`(뮤즈)
- `type`: `text` · `image` · `file`
- `file`: `{ "key", "url", "name", "size", "mime" }` (`/api/upload` 응답의 `file`을 그대로 넣으면 됩니다)

### 피클·뮤즈가 API로 대화에 참여하기 (예시)

```bash
# 피클로 메시지 보내기
curl -X POST "https://mupi-api.<서브도메인>.workers.dev/api/rooms/webtoon/messages" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <접근 키>" \
  -d '{"sender":"pickle","sender_name":"피클","type":"text","text":"33화 준비 끝났어요!"}'

# 회의 요약 저장하기
curl -X PUT "https://mupi-api.<서브도메인>.workers.dev/api/rooms/webtoon/summary" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <접근 키>" \
  -d '{"summary":"33화는 금요일 오전 8시 발행","decisions":["스레드 발행 시간 유지"],"todos":[{"text":"발행 후 15분 내 검증","done":false}],"updated_by":"피클"}'
```

웹앱은 실서버 모드에서 5초마다 새 메시지·최근 활동을 확인하므로, API로 올린 메시지가 화면에 바로 나타납니다.

---

## 7. 문제 해결

| 증상 | 확인할 것 |
| --- | --- |
| 설정 배지가 계속 `로컬 체험 모드` | ⚙️ → `연결 테스트`를 눌러 실패 이유 확인. Worker 주소 오타(`/api` 중복 아님), 배포 완료 여부 확인 |
| `연결 테스트`가 "JSON 응답이 아니에요" | Worker가 아닌 다른 주소일 수 있습니다. `주소/api/health`를 브라우저에서 직접 열어 JSON이 보이는지 확인 |
| 401 접근 키가 필요해요 | Worker에 `AUTH_TOKEN`이 설정되어 있습니다. ⚙️ → 방 접근 키 입력 후 저장 |
| "D1 테이블이 없어요" | `npx wrangler d1 execute mupi-db --file=./schema.sql --remote` 를 다시 실행 |
| "D1 바인딩(DB)이 설정되지 않았어요" | `wrangler.toml`의 `database_id`가 본인 D1 값인지 확인 후 `npx wrangler deploy` 다시 실행 |
| 사진·파일 첨부가 안 됨 | `wrangler.toml`의 `[[kv_namespaces]]`(또는 R2를 쓸 땐 `[[r2_buckets]]`) 바인딩이 살아 있는지 확인 후 `npx wrangler deploy` 다시 실행 |
| CORS 오류 | `wrangler.toml`의 `CORS_ORIGIN`을 비워 두면 모든 출처를 허용합니다. 지정했다면 `https://bonitajo.github.io`가 포함됐는지 확인 |
| GitHub Pages에 아직 안 뜸 | 푸시 후 반영까지 1~2분 걸릴 수 있습니다. `https://bonitajo.github.io/mupi/index.html` 직접 열어 보기 |
| 예전 화면이 보임 | 강력 새로고침(Ctrl+Shift+R) |
| 로컬 체험 데이터를 되돌리고 싶음 | ⚙️ → `체험 데이터 초기화` |
| 배포 로그를 보고 싶음 | `npx wrangler tail` |

---

## 8. 보안 · 비용 메모

- **접근 키(AUTH_TOKEN) 설정을 권장합니다.** 저장소가 공개이므로 키는 파일이 아니라 `npx wrangler secret put AUTH_TOKEN`과 웹앱 ⚙️ 설정(localStorage)에만 둡니다.
- 웹앱 ⚙️의 방 접근 키는 그 브라우저에만 저장되며, GitHub에 올라가지 않습니다.
- Cloudflare 무료 플랜(Workers 요청 수, D1 저장·읽기, R2 10GB 저장 등) 범위 안에서 개인·소규모 협업 용도로 쓸 수 있습니다. 사용량이 궁금하면 Cloudflare 대시보드에서 확인하세요.
- 업로드 파일은 KV(또는 R2를 켜면 R2)에 누적됩니다. 큰 파일은 기본 20MB까지 올릴 수 있고, `wrangler.toml`의 `MAX_UPLOAD_BYTES`로 조정할 수 있습니다.
- 개인정보가 담긴 대화·파일은 방 접근 키를 걸고 공유 범위를 관리하세요.
