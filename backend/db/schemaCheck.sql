-- schema.sql의 제약과 인덱스를 확인한다. 기대와 다르면 오류로 끝나고, 넣은 데이터는 모두 되돌린다.
-- 근거: docs/7-erd.md 2.8절과 3절
--
-- 비어 있는 시험용 데이터베이스에서 실행한다.
--   psql --set ON_ERROR_STOP=1 --dbname mcalendar_test --file backend/db/schemaCheck.sql

\encoding UTF8

BEGIN;

-- 정해진 오류 코드로 거부되는지 확인한다.
-- 23503 외래 키, 23505 UNIQUE와 기본 키, 23514 CHECK
CREATE FUNCTION pg_temp.rejects(label text, code text, statement text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE statement;
  EXCEPTION WHEN integrity_constraint_violation THEN
    IF SQLSTATE = code THEN RETURN; END IF;
    RAISE EXCEPTION '다른 이유로 거부됨: % (기대 %, 실제 % %)', label, code, SQLSTATE, SQLERRM;
  END;
  RAISE EXCEPTION '거부되지 않음: %', label USING ERRCODE = 'raise_exception';
END $$;

CREATE FUNCTION pg_temp.equals(label text, actual bigint, expected bigint) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN
    RAISE EXCEPTION '%: 기대 %, 실제 %', label, expected, actual;
  END IF;
END $$;

DO $$
DECLARE
  a integer; b integer; -- 사용자
  a_default integer; a_work integer; b_default integer; -- 카테고리
  s integer; -- 일정
  schedule text := 'INSERT INTO schedules (user_id, category_id, title, start_date, end_date, start_time, end_time, recurrence) VALUES (%s, %s, %L, %L, %L, %L, %L, %L)';
  request text := 'INSERT INTO share_requests (owner_id, subscriber_id, reason) VALUES (%s, %s, %L)';
BEGIN
  INSERT INTO users (email, display_name, password_hash) VALUES ('a@example.com', '가', 'x') RETURNING id INTO a;
  INSERT INTO users (email, display_name, password_hash) VALUES (repeat('b', 254), repeat('😀', 20), 'x') RETURNING id INTO b;
  INSERT INTO categories (user_id, name) VALUES (a, '기본') RETURNING id INTO a_default;
  INSERT INTO categories (user_id, name) VALUES (b, '기본') RETURNING id INTO b_default; -- 다른 사용자의 같은 이름은 허용
  INSERT INTO categories (user_id, name) VALUES (a, '업무') RETURNING id INTO a_work;

  -- 사용자 (FR-01)
  PERFORM pg_temp.rejects('같은 이메일', '23505', $q$INSERT INTO users (email, display_name, password_hash) VALUES ('a@example.com', '나', 'x')$q$);
  PERFORM pg_temp.rejects('빈 이메일', '23514', $q$INSERT INTO users (email, display_name, password_hash) VALUES ('', '나', 'x')$q$);
  PERFORM pg_temp.rejects('이메일 255자', '23514', format('INSERT INTO users (email, display_name, password_hash) VALUES (%L, %L, %L)', repeat('c', 255), '나', 'x'));
  PERFORM pg_temp.rejects('빈 표시 이름', '23514', $q$INSERT INTO users (email, display_name, password_hash) VALUES ('c', '', 'x')$q$);
  PERFORM pg_temp.rejects('표시 이름 21자', '23514', format('INSERT INTO users (email, display_name, password_hash) VALUES (%L, %L, %L)', 'c', repeat('가', 21), 'x'));

  -- 로그인 (O-17)
  PERFORM pg_temp.rejects('교체 시각만 있는 로그인', '23514', format('INSERT INTO logins (user_id, refresh_token_hash, rotated_at, expires_at) VALUES (%s, %L, now(), now())', a, 'h'));
  INSERT INTO logins (user_id, refresh_token_hash, expires_at) VALUES (a, 'h', now());
  PERFORM pg_temp.rejects('같은 갱신 토큰 해시', '23505', format('INSERT INTO logins (user_id, refresh_token_hash, expires_at) VALUES (%s, %L, now())', b, 'h'));
  PERFORM pg_temp.rejects('없는 사용자의 로그인', '23503', 'INSERT INTO logins (user_id, refresh_token_hash, expires_at) VALUES (0, ''i'', now())');

  -- 카테고리 (BR-04)
  PERFORM pg_temp.rejects('같은 사용자의 같은 카테고리 이름', '23505', format('INSERT INTO categories (user_id, name) VALUES (%s, %L)', a, '기본'));
  PERFORM pg_temp.rejects('빈 카테고리 이름', '23514', format('INSERT INTO categories (user_id, name) VALUES (%s, %L)', a, ''));
  PERFORM pg_temp.rejects('없는 사용자의 카테고리', '23503', format('INSERT INTO categories (user_id, name) VALUES (0, %L)', '기본'));
  INSERT INTO categories (user_id, name) VALUES (a, repeat('가', 20)), (a, repeat('😀', 20));
  PERFORM pg_temp.rejects('카테고리 이름 21자', '23514', format('INSERT INTO categories (user_id, name) VALUES (%s, %L)', a, repeat('가', 21)));
  PERFORM pg_temp.rejects('카테고리 이름 😀 21자', '23514', format('INSERT INTO categories (user_id, name) VALUES (%s, %L)', a, repeat('😀', 21)));

  -- 일정 (BR-03, BR-06, L-08, D-13)
  EXECUTE format(schedule, a, a_default, repeat('가', 100), '1900-01-01', '2100-12-31', NULL, NULL, 'none');
  EXECUTE format(schedule, a, a_default, repeat('😀', 100), '2027-01-04', '2027-01-04', '09:00', '09:00', 'daily'); -- 시작과 종료가 같아도 된다
  EXECUTE format(schedule, a, a_default, '밤샘', '2027-01-04', '2027-01-05', '22:00', '01:00', 'weekly');
  PERFORM pg_temp.rejects('빈 제목', '23514', format(schedule, a, a_default, '', '2027-01-04', '2027-01-04', NULL, NULL, 'none'));
  PERFORM pg_temp.rejects('제목 101자', '23514', format(schedule, a, a_default, repeat('가', 101), '2027-01-04', '2027-01-04', NULL, NULL, 'none'));
  PERFORM pg_temp.rejects('제목 😀 101자', '23514', format(schedule, a, a_default, repeat('😀', 101), '2027-01-04', '2027-01-04', NULL, NULL, 'none'));
  PERFORM pg_temp.rejects('다른 사용자의 카테고리를 쓰는 일정', '23503', format(schedule, a, b_default, 't', '2027-01-04', '2027-01-04', NULL, NULL, 'none'));
  PERFORM pg_temp.rejects('종료일이 빠른 일정', '23514', format(schedule, a, a_default, 't', '2027-01-04', '2027-01-03', NULL, NULL, 'none'));
  PERFORM pg_temp.rejects('종료 시각이 빠른 일정', '23514', format(schedule, a, a_default, 't', '2027-01-04', '2027-01-04', '09:00', '08:59', 'none'));
  PERFORM pg_temp.rejects('시작 시각만 있는 일정', '23514', format(schedule, a, a_default, 't', '2027-01-04', '2027-01-04', '09:00', NULL, 'none'));
  PERFORM pg_temp.rejects('종료 시각만 있는 일정', '23514', format(schedule, a, a_default, 't', '2027-01-04', '2027-01-04', NULL, '09:00', 'none'));
  PERFORM pg_temp.rejects('1899년의 일정', '23514', format(schedule, a, a_default, 't', '1899-12-31', '1900-01-01', NULL, NULL, 'none'));
  PERFORM pg_temp.rejects('2101년의 일정', '23514', format(schedule, a, a_default, 't', '2100-12-31', '2101-01-01', NULL, NULL, 'none'));
  PERFORM pg_temp.rejects('없는 반복 주기', '23514', format(schedule, a, a_default, 't', '2027-01-04', '2027-01-04', NULL, NULL, 'hourly'));

  -- 공유 요청 (BR-08)
  EXECUTE format(request, a, b, repeat('😀', 200));
  EXECUTE format(request, b, a, '반대 방향의 대기 요청');
  PERFORM pg_temp.rejects('같은 상대에게 두 번째 대기 요청', '23505', format(request, a, b, 'r'));
  PERFORM pg_temp.rejects('자신에게 보내는 요청', '23514', format(request, a, a, 'r'));
  PERFORM pg_temp.rejects('없는 사용자에게 보내는 요청', '23503', format(request, 0, b, 'r'));
  PERFORM pg_temp.rejects('없는 사용자가 보내는 요청', '23503', format(request, a, 0, 'r'));
  UPDATE share_requests SET status = 'rejected' WHERE owner_id = a;
  EXECUTE format(request, a, b, '거절된 뒤의 새 요청');
  PERFORM pg_temp.rejects('빈 이유', '23514', format(request, a, b, ''));
  PERFORM pg_temp.rejects('이유 201자', '23514', format(request, a, b, repeat('가', 201)));
  PERFORM pg_temp.rejects('없는 요청 상태', '23514', 'UPDATE share_requests SET status = ''done''');

  -- 공유 카테고리 (BR-09)
  INSERT INTO share_categories (category_id, subscriber_id, owner_id) VALUES (a_work, b, a);
  PERFORM pg_temp.rejects('소유자의 것이 아닌 카테고리 공유', '23503', format('INSERT INTO share_categories (category_id, subscriber_id, owner_id) VALUES (%s, %s, %s)', b_default, b, a));
  PERFORM pg_temp.rejects('자신에게 공유', '23514', format('INSERT INTO share_categories (category_id, subscriber_id, owner_id) VALUES (%s, %s, %s)', a_default, a, a));
  PERFORM pg_temp.rejects('같은 카테고리를 두 번 공유', '23505', format('INSERT INTO share_categories (category_id, subscriber_id, owner_id) VALUES (%s, %s, %s)', a_work, b, a));
  PERFORM pg_temp.rejects('없는 사용자에게 공유', '23503', format('INSERT INTO share_categories (category_id, subscriber_id, owner_id) VALUES (%s, %s, %s)', a_default, 0, a));

  -- 완료와 삭제 (BR-07, BR-16, BR-17, BR-23)
  INSERT INTO schedules (user_id, category_id, title, start_date, end_date, recurrence) VALUES (a, a_work, 't', '2027-01-04', '2027-01-04', 'daily') RETURNING id INTO s;
  INSERT INTO completions (schedule_id, occurrence_index) VALUES (s, 0), (s, 1);
  PERFORM pg_temp.rejects('같은 회차를 두 번 완료', '23505', format('INSERT INTO completions (schedule_id, occurrence_index) VALUES (%s, 0)', s));
  PERFORM pg_temp.rejects('음수 순번의 완료', '23514', format('INSERT INTO completions (schedule_id, occurrence_index) VALUES (%s, -1)', s));
  PERFORM pg_temp.rejects('일정이 남은 카테고리의 삭제', '23503', format('DELETE FROM categories WHERE id = %s', a_work));
  DELETE FROM schedules WHERE id = s;
  PERFORM pg_temp.equals('일정을 삭제한 뒤의 완료 기록', (SELECT count(*) FROM completions), 0);
  DELETE FROM categories WHERE id = a_work;
  PERFORM pg_temp.equals('카테고리를 삭제한 뒤의 공유 카테고리', (SELECT count(*) FROM share_categories), 0);

  -- 인덱스 (ERD 2.8절)
  PERFORM pg_temp.equals('ERD 2.8절의 인덱스 7개', (
    SELECT count(*) FROM (VALUES
      ('logins(user_id)'), ('schedules(user_id)'), ('schedules(category_id)'), ('share_requests(owner_id)'),
      ('share_requests(subscriber_id)'), ('share_categories(subscriber_id)'), ('share_categories(owner_id, subscriber_id)')
    ) AS expected (name)
    WHERE EXISTS (
      SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexdef LIKE 'CREATE INDEX %'
        AND tablename || substring(indexdef FROM '\(.*\)$') = name
    )
  ), 7);
  PERFORM pg_temp.equals('대기 요청의 부분 UNIQUE 인덱스', (
    SELECT count(*) FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'share_requests'
      AND indexdef LIKE 'CREATE UNIQUE INDEX % (owner_id, subscriber_id) WHERE %pending%'
  ), 1);
END $$;

ROLLBACK;
