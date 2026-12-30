-- MCalendar 데이터베이스 스키마 (PostgreSQL 17)
-- 근거: docs/7-erd.md. 괄호 안은 도메인 정의서(BR, Q), PRD(PQ), ERD(E), 설계 원칙(O, D)의 번호이다.
--
-- 빈 데이터베이스에 한 번만 실행한다. 중간에 실패하면 아무것도 만들어지지 않는다.
--   createdb --encoding=UTF8 --template=template0 mcalendar
--   psql --set ON_ERROR_STOP=1 --dbname mcalendar --file backend/db/schema.sql

BEGIN;

CREATE TABLE users (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email         text    NOT NULL UNIQUE CHECK (char_length(email) BETWEEN 1 AND 254), -- 소문자로 저장 (D-11, E-01)
  display_name  text    NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 20),
  password_hash text    NOT NULL,
  is_admin      boolean NOT NULL DEFAULT false -- 운영자가 직접 바꾼다 (PQ14)
);

-- 기기별 로그인 하나에 한 행 (PQ24)
CREATE TABLE logins (
  id                          integer     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id                     integer     NOT NULL REFERENCES users,
  refresh_token_hash          text        NOT NULL UNIQUE,
  previous_refresh_token_hash text,        -- 다시 쓰인 토큰을 찾는다 (O-17)
  rotated_at                  timestamptz,
  expires_at                  timestamptz NOT NULL,
  CHECK ((previous_refresh_token_hash IS NULL) = (rotated_at IS NULL))
);

CREATE TABLE categories (
  id      integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users,
  name    text    NOT NULL CHECK (char_length(name) BETWEEN 1 AND 20),
  UNIQUE (user_id, name),
  UNIQUE (id, user_id) -- schedules와 share_categories가 소유자까지 묶어 참조한다
);

-- 반복 일정도 한 행이며, 날짜는 첫 회차의 기간이다 (BR-06)
CREATE TABLE schedules (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     integer NOT NULL,
  category_id integer NOT NULL,
  title       text    NOT NULL CHECK (char_length(title) BETWEEN 1 AND 100),
  start_date  date    NOT NULL CHECK (start_date >= '1900-01-01'), -- (D-13)
  end_date    date    NOT NULL CHECK (end_date <= '2100-12-31'),
  start_time  time,    -- 시각이 둘 다 NULL이면 종일 일정 (Q23)
  end_time    time,
  recurrence  text    NOT NULL CHECK (recurrence IN ('none', 'daily', 'weekly', 'monthly', 'yearly')),
  -- 다른 사용자의 카테고리를 막는다. 일정이 남은 카테고리는 삭제되지 않는다 (BR-17)
  FOREIGN KEY (category_id, user_id) REFERENCES categories (id, user_id),
  CHECK (end_date >= start_date),
  CHECK ((start_time IS NULL) = (end_time IS NULL)),
  CHECK (end_date + end_time >= start_date + start_time) -- 종일 일정은 NULL이 되어 통과한다
);

-- 행이 있으면 완료한 회차이다 (BR-16)
CREATE TABLE completions (
  schedule_id      integer NOT NULL REFERENCES schedules ON DELETE CASCADE,
  occurrence_index integer NOT NULL CHECK (occurrence_index >= 0), -- 첫 회차가 0. 건너뛴 달과 해도 센다 (BR-15)
  PRIMARY KEY (schedule_id, occurrence_index)
);

CREATE TABLE share_requests (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id      integer NOT NULL REFERENCES users, -- 요청받은 사람
  subscriber_id integer NOT NULL REFERENCES users, -- 요청한 사람
  reason        text    NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 200),
  status        text    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  CHECK (owner_id <> subscriber_id)
);

-- 소유자와 구독자가 같은 행의 묶음이 진행 중인 공유 1건이다. 종료하면 행을 삭제한다 (BR-10, E-02)
CREATE TABLE share_categories (
  category_id   integer NOT NULL,
  subscriber_id integer NOT NULL REFERENCES users,
  owner_id      integer NOT NULL,
  PRIMARY KEY (category_id, subscriber_id),
  FOREIGN KEY (category_id, owner_id) REFERENCES categories (id, user_id) ON DELETE CASCADE, -- (BR-23)
  CHECK (owner_id <> subscriber_id)
);

-- 같은 상대에게 대기 중인 요청은 하나뿐이다 (Q27)
CREATE UNIQUE INDEX share_requests_pending_key ON share_requests (owner_id, subscriber_id) WHERE status = 'pending';

-- 외래 키에는 인덱스가 저절로 생기지 않는다 (ERD 2.8절)
CREATE INDEX ON logins (user_id);
CREATE INDEX ON schedules (user_id);
CREATE INDEX ON schedules (category_id);
CREATE INDEX ON share_requests (owner_id);
CREATE INDEX ON share_requests (subscriber_id);
CREATE INDEX ON share_categories (subscriber_id);
CREATE INDEX ON share_categories (owner_id, subscriber_id);

COMMIT;
