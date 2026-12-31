# MCalendar 기술 아키텍처 다이어그램

## 버전 및 변경 이력

**현재 버전: 0.1** (2026-12-30)

| 버전 | 일자 | 변경 내용 | 관련 항목 |
|---|---|---|---|
| 0.1 | 2026-12-30 | 초안 작성 | 전체 |

> **기준 문서**: `docs/2-prd.md` 버전 0.18, `docs/5-project-principle.md` 버전 0.27. 그림과 다르면 기준 문서를 따른다.
>
> **표기**: `NFR`, `PQ`는 PRD, `C`, `L`, `O`는 프로젝트 구조 설계 원칙의 번호이다.
>
> **백엔드 내부 구조**: 레이어와 의존 방향의 그림은 [프로젝트 구조 설계 원칙 2.1절](5-project-principle.md#21-백엔드)에 있다.

## 1. 전체 구조

```mermaid
flowchart LR
  browser["브라우저<br/>React 화면"]
  web["프론트엔드 호스트<br/>웹 서버"]
  api["백엔드 호스트<br/>Express API"]
  db[("PostgreSQL")]

  browser -->|"화면 파일 요청"| web
  browser -->|"API 요청"| api
  api -->|"SQL"| db
```

- 화살표는 요청하는 방향이다. 브라우저가 두 호스트를 각각 부르며, 두 호스트끼리는 통신하지 않는다. (C-01, O-14)
- 운영 환경에서는 브라우저와 두 호스트 사이에 HTTPS를 쓴다. (NFR-07)
- PostgreSQL을 어느 호스트에 둘지는 아직 정하지 않았다. (PQ8)

## 2. 로그인과 토큰 갱신

```mermaid
sequenceDiagram
  participant browser as 브라우저
  participant api as 백엔드
  participant db as PostgreSQL

  Note over browser,db: 로그인
  browser->>api: 이메일, 비밀번호
  api->>db: 비밀번호 확인, 갱신 토큰 해시 저장
  api-->>browser: 액세스 토큰, 갱신 토큰 쿠키

  Note over browser,db: 액세스 토큰이 만료되면
  browser->>api: API 요청 (만료된 액세스 토큰)
  api-->>browser: 401
  browser->>api: 갱신 요청 (갱신 토큰 쿠키)
  api->>db: 갱신 토큰 확인과 교체
  api-->>browser: 새 액세스 토큰, 새 갱신 토큰 쿠키
  browser->>api: 같은 API 다시 요청 (새 액세스 토큰)
```

- 평소의 API 요청은 액세스 토큰으로 확인하고, 갱신 토큰은 새 액세스 토큰을 받을 때만 쓴다. (L-13, PQ24)
- 화면을 새로 열 때도 같은 방법으로 갱신한다. 갱신도 401이면 로그인 화면으로 간다. (L-13)
- 토큰의 유효기간과 보관 위치는 원칙 5.3절, 재사용된 갱신 토큰의 처리는 O-17을 따른다.
