# MCalendar ERD

## 버전 및 변경 이력

**현재 버전: 0.8** (2026-12-31)

| 버전 | 일자 | 변경 내용 | 관련 항목 |
|---|---|---|---|
| 0.8 | 2026-12-31 | 구현된 SQL에 맞게 인덱스를 쓰는 곳 정리 | 2.8절 |
| 0.7 | 2026-12-30 | 반복 일정의 기간 제한 추가 | 2절 |
| 0.6 | 2026-12-30 | 로그인과 비밀번호 재설정이 겹칠 때의 처리 추가 | 3절 |
| 0.5 | 2026-12-30 | 앞 문서에 반영된 결정의 번호 연결 | 2.4, 2.7, E-01, E-02 |
| 0.4 | 2026-12-30 | 이메일의 최대 길이, 종료된 공유의 기록, 날짜 범위 확정 | E-01, E-02, D-13, 4절 |
| 0.3 | 2026-12-30 | DDL 파일의 위치, 이메일 최소 길이, 요청 상태의 기본값 추가 | 범위, 2.1, 2.6 |
| 0.2 | 2026-12-30 | 외래 키로 조회하는 컬럼에 인덱스 추가 | 2절 공통, 2.8 |
| 0.1 | 2026-12-30 | 초안 작성 | 전체 |

> **기준 문서**: `docs/1-domain-definition.md` 버전 2.7, `docs/2-prd.md` 버전 0.18, `docs/5-project-principle.md` 버전 0.28. 규칙이 다르면 이 순서대로 따른다.
>
> **표기**: `BR`, `Q`는 도메인 정의서, `FR`, `PQ`, `PA`, `NFR`은 PRD, `W`는 와이어프레임, `C`, `L`, `N`, `O`, `D`는 프로젝트 구조 설계 원칙의 번호이다. D-05와 D-11은 아직 확정하지 않은 권장안이다. `E`는 이 문서에서 확정한 결정의 번호이며 4절에 있다.
>
> **범위**: 테이블, 컬럼, 제약을 정한다. `CREATE TABLE` 문은 [`backend/db/schema.sql`](../backend/db/schema.sql)에만 쓰며, 이 문서를 고치면 함께 고친다. (O-13)

## 1. ERD

```mermaid
erDiagram
  users ||--o{ logins : "로그인"
  users ||--|{ categories : "소유"
  categories ||--o{ schedules : "분류"
  schedules ||--o{ completions : "회차별 완료"
  users ||--o{ share_requests : "요청받음"
  users ||--o{ share_requests : "요청함"
  users ||--o{ share_categories : "구독"
  categories ||--o{ share_categories : "공유됨"

  users {
    integer id PK
    text email UK "가입 식별자"
    text display_name "표시 이름"
    text password_hash "비밀번호 해시"
    boolean is_admin "관리자 여부"
  }

  logins {
    integer id PK
    integer user_id FK
    text refresh_token_hash UK "현재 갱신 토큰의 해시"
    text previous_refresh_token_hash "바로 앞 토큰의 해시"
    timestamptz rotated_at "마지막으로 교체한 시점"
    timestamptz expires_at "만료 시점"
  }

  categories {
    integer id PK
    integer user_id FK "소유자"
    text name UK "사용자별로 유일"
  }

  schedules {
    integer id PK
    integer user_id FK "소유자"
    integer category_id FK "소유자의 카테고리"
    text title "제목"
    date start_date "첫 회차의 시작일"
    date end_date "첫 회차의 종료일"
    time start_time "비우면 종일"
    time end_time "비우면 종일"
    text recurrence "반복 주기"
  }

  completions {
    integer schedule_id PK, FK
    integer occurrence_index PK "주기 순번"
  }

  share_requests {
    integer id PK
    integer owner_id FK "요청받은 사람"
    integer subscriber_id FK "요청한 사람"
    text reason "요청 이유"
    text status "대기, 승인, 거절"
  }

  share_categories {
    integer category_id PK, FK "공유한 카테고리"
    integer subscriber_id PK, FK "구독자"
    integer owner_id FK "카테고리의 소유자"
  }
```

- 선은 외래 키이다. `schedules`와 `share_categories`의 소유자는 `categories`를 거쳐 `users`로 이어지므로 `users`와 직접 잇지 않는다.
- 여러 컬럼을 묶은 키와 조건이 있는 고유 제약은 그림에 다 나타나지 않으므로 2절에 적는다.

## 2. 테이블

**공통**
- NULL을 허용한다고 적은 컬럼을 빼고는 모두 `NOT NULL`이다.
- `id`는 자동으로 증가하는 `integer`(`GENERATED ALWAYS AS IDENTITY`)이다. 요청의 '최근 순'과 카테고리의 '추가한 순'(W-05, W-06)은 `id`로 정렬하므로 등록 시각을 따로 저장하지 않는다.
- 글자 수는 `char_length`를 쓴 CHECK로 제한한다. 데이터베이스의 인코딩은 UTF-8로 한다. (O-06)
- 정해진 값 중 하나인 컬럼은 `text`와 CHECK로 만들고, 값은 N-01의 코드 이름을 쓴다.
- `ON DELETE`를 적지 않은 외래 키는 기본 동작(`NO ACTION`)이다. 참조하는 행이 남아 있으면 삭제가 거부된다. 회원 탈퇴가 없으므로(PA15) `users`를 참조하는 외래 키는 모두 이에 해당한다.
- 기본 키와 UNIQUE 외에 따로 만드는 인덱스는 2.8절에 모아 적는다.

### 2.1 `users` 사용자

| 컬럼 | 의미 | 제약 | 근거 |
|---|---|---|---|
| `email` | 가입 식별자. 앞뒤 공백을 빼고 소문자로 저장한다 (D-11) | UNIQUE, 1~254자 (E-01) | FR-01, BR-21, PQ3 |
| `display_name` | 표시 이름. 가입한 뒤 바꾸지 않는다 | 1~20자 | Q38, Q39 |
| `password_hash` | salt를 포함한 해시 문자열 하나 (D-05) | | NFR-05, FR-20 |
| `is_admin` | 관리자 여부. 운영자가 데이터베이스에서 직접 바꾼다 | 기본값 `false` | Q37, PQ14 |

### 2.2 `logins` 로그인

기기별 로그인 하나에 한 행이다. 로그아웃하면 그 행을, 비밀번호를 재설정하면 다른 기기의 행을 삭제한다. (PQ24, O-17, O-18)

| 컬럼 | 의미 | 제약 | 근거 |
|---|---|---|---|
| `user_id` | 로그인한 사용자 | FK → `users` | PQ24 |
| `refresh_token_hash` | 현재 갱신 토큰의 해시 | UNIQUE | 5.3절(원칙), O-17 |
| `previous_refresh_token_hash` | 바로 앞 갱신 토큰의 해시. 다시 쓰였는지 확인한다 | NULL 허용. 한 번도 교체하지 않았으면 NULL | O-17 |
| `rotated_at` | 마지막으로 교체한 시점. 30초 규칙의 기준이다 | NULL 허용. 위 컬럼과 함께 NULL이거나 함께 값이 있다 (CHECK) | O-17 |
| `expires_at` | 만료 시점. 유효기간 설정을 바꿔도 이미 나간 토큰의 만료는 바뀌지 않아야 하므로 계산하지 않고 저장한다 | | PQ24, 5.3절(원칙) |

### 2.3 `categories` 카테고리

| 컬럼 | 의미 | 제약 | 근거 |
|---|---|---|---|
| `user_id` | 소유자 | FK → `users` | BR-04 |
| `name` | 카테고리 이름 | 1~20자, UNIQUE (`user_id`, `name`) | BR-04, Q32, Q39 |

- '기본' 카테고리는 이름이 '기본'인 행이다. 이름은 바꿀 수 없고(Q28) 사용자 안에서 유일하므로, 구분하는 컬럼을 따로 두지 않는다. 이름 변경 기능이 생기면 다시 정한다. (BR-18)
- UNIQUE (`id`, `user_id`)를 하나 더 둔다. 아래 두 테이블이 카테고리와 소유자를 묶어 참조하는 데 필요하다.

### 2.4 `schedules` 일정

반복 일정도 한 행이다. (BR-06)

| 컬럼 | 의미 | 제약 | 근거 |
|---|---|---|---|
| `user_id` | 소유자 | 아래의 묶은 외래 키 | BR-02 |
| `category_id` | 카테고리. 지정하지 않으면 서버가 '기본'의 ID를 넣는다 | FK (`category_id`, `user_id`) → `categories` (`id`, `user_id`) | BR-04 |
| `title` | 제목 | 1~100자 | Q32, Q39 |
| `start_date`, `end_date` | 시작일과 종료일. 반복 일정은 첫 회차의 기간이다 | `end_date`가 `start_date`보다 빠를 수 없다. 1900-01-01~2100-12-31 (Q50, D-13). 반복 일정은 차이가 731일까지이며 서버가 검사한다 (Q54) | BR-03, 도메인 2절, 4절 |
| `start_time`, `end_time` | 시작·종료 시각. 둘 다 NULL이면 종일 일정이다 | NULL 허용. 둘 다 NULL이거나 둘 다 값이 있다. 날짜와 합친 종료가 시작보다 빠를 수 없다 | BR-03, Q23, Q31 |
| `recurrence` | 반복 주기 | `none`, `daily`, `weekly`, `monthly`, `yearly` | BR-05 |

- 카테고리와 소유자를 묶은 외래 키 때문에 **다른 사용자의 카테고리를 가리키는 일정은 저장되지 않는다.** (L-08)
- 카테고리를 삭제할 때 일정이 남아 있으면 삭제가 거부된다. `ON DELETE CASCADE`로 두지 않는 이유는 옮겨야 할 일정이 함께 지워지는 실수를 막기 위해서다. (BR-17)
- 날짜와 시각은 한국 기준의 `date`와 `time`이며 `timestamptz`를 쓰지 않는다. (N-05, N-06)

### 2.5 `completions` 완료 기록

행이 있으면 그 회차는 완료이고, 완료를 취소하면 행을 삭제한다.

| 컬럼 | 의미 | 제약 | 근거 |
|---|---|---|---|
| `schedule_id` | 일정 | FK → `schedules`, `ON DELETE CASCADE` | BR-07, BR-16 |
| `occurrence_index` | 첫 회차를 0으로 센 주기 순번. 건너뛴 달과 해도 센다 | 0 이상 | BR-15, Q3 |

- 기본 키는 (`schedule_id`, `occurrence_index`)이다.
- 반복하지 않는 일정은 회차가 하나인 일정으로 보고(L-09) 0번 행으로 완료를 나타낸다. 그래서 `schedules`에 완료 여부 컬럼이 없다.
- 회차의 날짜 대신 순번을 저장하므로, 일정을 옮겨도 이 테이블은 고치지 않는다. 옮긴 뒤 건너뛰게 된 회차의 행도 그대로 남아, 회차가 다시 생기면 적용된다. (Q19, Q41)
- 반복 주기를 바꾸면 그 일정의 행을 모두 삭제한다. '반복 없음'과 반복 사이의 전환도 같다. (Q16, Q33)

### 2.6 `share_requests` 공유 요청

| 컬럼 | 의미 | 제약 | 근거 |
|---|---|---|---|
| `owner_id` | 요청받은 사람. 승인하면 소유자가 된다 | FK → `users` | BR-08, BR-21 |
| `subscriber_id` | 요청한 사람. 승인되면 구독자가 된다 | FK → `users`, `owner_id`와 달라야 한다 (CHECK) | 도메인 4절 |
| `reason` | 요청 이유 | 1~200자 | BR-08 |
| `status` | 요청 상태 | `pending`, `approved`, `rejected`. 기본값 `pending` | 도메인 5.2, PQ4 |

- **부분 UNIQUE 인덱스**: (`owner_id`, `subscriber_id`) `WHERE status = 'pending'`. 같은 상대에게 대기 중인 요청은 하나뿐이다. 거절되거나 승인된 요청은 여러 건 남을 수 있고, 반대 방향의 요청은 막지 않는다. (Q27, Q42)
- 공유가 종료되어도 이 행은 `approved`로 남는다. (Q43)

### 2.7 `share_categories` 공유 카테고리

진행 중인 공유에서 구독자 한 명에게 공유한 카테고리 하나가 한 행이다. **소유자와 구독자가 같은 행의 묶음이 공유 1건이다.**

| 컬럼 | 의미 | 제약 | 근거 |
|---|---|---|---|
| `category_id` | 공유한 카테고리 | FK (`category_id`, `owner_id`) → `categories` (`id`, `user_id`), `ON DELETE CASCADE` | BR-09, BR-23 |
| `subscriber_id` | 공유받는 사람 | FK → `users`, `owner_id`와 달라야 한다 (CHECK) | BR-09, BR-10 |
| `owner_id` | 카테고리의 소유자 | 위의 묶은 외래 키 | BR-10 |

- 기본 키는 (`category_id`, `subscriber_id`)이다.
- 승인하면 고른 카테고리만큼 행을 넣고, 공유 중지나 구독 해제로 종료하면 그 소유자와 구독자의 행을 모두 삭제한다. 종료된 공유를 보여 주는 기능이 없어 상태와 종료 시각을 두지 않는다. (BR-10, Q51, E-02)
- 카테고리를 삭제하면 해당 행이 함께 삭제된다. 마지막 행이 사라지면 그것이 곧 공유의 종료이다. (Q17)
- 공유 자체의 테이블은 두지 않는다. 소유자와 구독자 외에 저장할 값이 없고, 따로 두면 카테고리가 없는 공유가 남을 수 있기 때문이다. (도메인 4절)
- 일정이 아니라 카테고리를 공유하므로, 나중에 추가하거나 옮겨 온 일정도 저절로 포함된다. (BR-19)

### 2.8 인덱스

기본 키와 UNIQUE에는 인덱스가 저절로 생기지만 **외래 키에는 생기지 않는다.** 외래 키로 조회하는데 앞의 인덱스로 찾을 수 없는 컬럼에 아래 일곱 개를 만든다.

| 테이블 | 컬럼 | 쓰는 곳 |
|---|---|---|
| `logins` | `user_id` | 비밀번호 재설정과 만료된 로그인 삭제 (O-18) |
| `schedules` | `user_id` | 이 컬럼만으로 찾는 SQL은 없다. 내 일정도 카테고리로 찾는다 (L-06) |
| `schedules` | `category_id` | 내 일정과 공유받은 일정 조회 (FR-06, FR-08, FR-11), 카테고리 삭제와 삭제 전 안내 (BR-17) |
| `share_requests` | `owner_id` | 받은 요청 (FR-10) |
| `share_requests` | `subscriber_id` | 보낸 요청 (W-05) |
| `share_categories` | `subscriber_id` | 공유받은 일정과 공유받은 목록 (FR-11, BR-10) |
| `share_categories` | `owner_id`, `subscriber_id` | 내가 공유한 목록 (BR-10), 공유 종료, 진행 중인 공유 확인 (BR-08) |

- `categories.user_id`와 `completions.schedule_id`는 UNIQUE와 기본 키의 첫 컬럼이라 따로 만들지 않는다.
- `logins.previous_refresh_token_hash`에는 인덱스가 없다. 갱신과 로그아웃은 현재 토큰과 바로 앞 토큰의 해시를 `OR`로 함께 찾으므로 `logins` 전체를 읽는다.
- 내 일정과 공유받은 일정을 한 번에 조회하면 PostgreSQL이 인덱스 대신 일정 전체를 읽기도 한다. 일정 10,000건에서 몇 ms이므로(NFR-06) SQL을 이에 맞춰 복잡하게 쓰지 않는다.
- 날짜, 제목, `recurrence`에는 만들지 않는다. 먼저 사용자나 카테고리로 좁히며, 한 사용자의 일정은 평균 10건 정도이다. (NFR-06)

## 3. 규칙을 지키는 위치

제약이 있어도 서버는 입력을 먼저 검증해 정해진 문구로 답한다. 제약은 검증이 빠지거나 요청이 동시에 올 때를 막는다. (C-03, C-06)

| 규칙 | 데이터베이스 제약 | 애플리케이션 |
|---|---|---|
| 이메일 중복 금지 (FR-01) | UNIQUE | 공백 제거와 소문자 변환 (D-11) |
| 비밀번호를 재설정하면 다른 기기의 로그인이 남지 않음 (O-18) | | 로그인은 확인한 비밀번호 해시가 그대로인 사용자 행을 잠근 뒤 등록하고, 재설정은 사용자 행을 바꾼 다음 로그인을 삭제한다. 순서를 바꾸면 동시에 등록된 로그인이 남는다 |
| 이름, 제목, 이유의 길이 (Q39, BR-08) | CHECK | 앞뒤 공백 제거 (D-11) |
| 카테고리 이름 중복 금지 (BR-04) | UNIQUE (`user_id`, `name`) | |
| '기본' 카테고리를 항상 가짐 (FR-01, BR-18) | 둘 이상은 UNIQUE가 막는다 | 가입 트랜잭션에서 함께 만들고, 삭제를 거부한다 |
| 종료는 시작보다 빠를 수 없음, 시간은 둘 다 지정하거나 비움 (BR-03) | CHECK | |
| 일정의 카테고리는 소유자의 것 (L-08) | 묶은 외래 키 | 대상이 없을 때와 같은 응답을 준다 |
| 공유하는 카테고리는 소유자의 것 (BR-09) | 묶은 외래 키 | 위와 같다 |
| 카테고리 삭제 시 일정 이동 또는 삭제 (BR-17) | 일정이 남아 있으면 삭제 거부 | 카테고리 행을 잠근 뒤 일정을 옮기거나 삭제하고 카테고리를 삭제한다 |
| 공유 중인 카테고리 삭제 (BR-23) | `ON DELETE CASCADE` | 삭제 전 안내 (Q44) |
| 일정 삭제 시 완료 기록 삭제 (BR-07) | `ON DELETE CASCADE` | |
| 주기 변경 시 완료 기록 초기화 (BR-07) | | 일정 수정과 같은 트랜잭션에서 삭제한다 |
| 존재하는 회차만 완료 (BR-05, BR-16) | 같은 회차의 중복은 기본 키가 막는다 | 일정 행을 잠그고 회차가 있는지 확인한 뒤 넣는다. 잠그지 않으면 동시에 바꾼 주기에 이전 순번이 남는다 |
| 자신에게 요청 금지 (BR-08) | CHECK | |
| 대기 중인 요청이 있으면 재요청 금지 (BR-08) | 부분 UNIQUE 인덱스 | |
| 진행 중인 공유가 있으면 재요청 금지 (BR-08) | | 같은 트랜잭션에서 요청을 **먼저 등록하고** 공유를 확인해, 있으면 되돌린다. 순서를 바꾸면 동시에 승인된 공유를 놓칠 수 있다 |
| 대기 중인 요청만 승인·거절, 1개 이상 선택 (BR-09) | | `status = 'pending'`을 조건으로 넣어 바꾸고, 바뀐 행이 있을 때만 공유 카테고리를 넣는다 |
| 승인 후 공유 카테고리 변경 금지 (Q7) | | 변경하는 기능을 두지 않는다 |
| 조회, 수정, 공유 종료의 권한 (3절(도메인), BR-24) | | SQL의 권한 조건 (L-06, L-07) |

**저장하지 않고 계산하는 것** (C-05)
- 회차 목록과 날짜, 진행 상태(지연, 진행중 등), 목록의 '미완료'와 '완료' (도메인 5.1, BR-22)
- 사용자 수와 평균 일정 수. `users`와 `schedules`의 행을 센다 (FR-19, PQ5)
- 공유의 진행 여부. `share_categories`에 행이 있으면 진행 중이다 (BR-10)

## 4. 확정한 결정

2026-12-30에 확정했다.

| 번호 | 주제 | 결정 | 이유와 바꿀 때의 영향 |
|---|---|---|---|
| E-01 | 이메일의 최대 길이 (PQ25) | 254자 | 제한이 없으면 지나치게 긴 값이 UNIQUE 인덱스의 한계를 넘어 저장 오류가 난다. 254자는 실제로 쓸 수 있는 이메일 주소의 최대 길이이다. 바꾸면 CHECK와 서버 검증만 고친다 |
| E-02 | 종료된 공유의 기록 (Q51) | 남기지 않는다 | 보여 주거나 쓰는 기능이 없다. 행을 삭제하면 종료된 공유가 권한 조건에 섞일 일도 없다. 남기려면 `shares` 테이블과 종료 시각이 필요하다. 이미 삭제된 기록은 되살릴 수 없다 |

D-05와 D-11은 프로젝트 구조 설계 원칙 7.1절에서 결정한다. 바뀌면 이 문서에서 해당 번호가 있는 곳을 함께 고친다.
