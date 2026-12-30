# 백엔드 API 시나리오 시험 결과

- **실행 시각**: 2026-12-30 17:43 (한국 시간)
- **실행 방법**: `bash test/backend/scenarios.sh`. 모든 요청을 `curl`로 보낸다
- **기준 문서**: `docs/3-user-scenario.md`의 US-01~US-11, `backend/swagger.yaml`
- **환경**: 시험 데이터베이스(`mcalendar_test`). 서버의 시계를 시나리오의 날짜로 맞추고, 액세스 토큰의 유효기간을 늘렸다
- **결과**: 확인 176개 중 통과 176개, 실패 0개

## 읽는 법

- 목록은 `[제목, 시작일, 종료일, 상태]`, 캘린더는 `[제목, 순번, 시작일, 상태]`로 줄여 비교한다. 연도 2027은 뺐다.
- 상태: `notStarted` 미시작, `inProgress` 진행중, `overdue` 지연, `done` 완료, `incomplete` 미완료(반복 일정)
- 비밀번호가 들어간 요청은 본문을 적지 않는다. 준비로만 보낸 요청은 표에 없다.
- 화면에서만 확인할 수 있는 것(비밀번호 확인 칸, 색과 첫 글자, 확인 창, 드래그와 터치)은 넣지 않았다.

## 결과

### US-01 가입하고 카테고리를 준비한다

| 단계 | 확인한 것 | 요청 | 기대 | 결과 | 판정 |
|---|---|---|---|---|---|
| 1 | 로그인하지 않으면 볼 수 없다 | `GET /api/categories` | 401 `"로그인이 필요합니다. 다시 로그인하세요."` | 같음 | 통과 |
| 예외 2 | 8자, 2종류 비밀번호는 거부 | `POST /api/auth/signup` | 400 `{"fieldErrors":{"password":"8~11자 비밀번호에는 영문, 숫자, 특수문자를 모두 넣으세요."}}` | 같음 | 통과 |
| 예외 2 | 빈 표시 이름은 거부 | `POST /api/auth/signup` | 400 `{"fieldErrors":{"displayName":"표시 이름을 1~20자로 입력하세요."}}` | 같음 | 통과 |
| 예외 2 | 21자 표시 이름은 거부 | `POST /api/auth/signup` | 400 `{"fieldErrors":{"displayName":"표시 이름을 1~20자로 입력하세요."}}` | 같음 | 통과 |
| 2 | 가입한다 | `POST /api/auth/signup` | 204 | 같음 | 통과 |
| 예외 2 | 이미 가입된 이메일은 거부 | `POST /api/auth/signup` | 409 `{"fieldErrors":{"email":"이미 가입된 이메일입니다. 로그인하거나 다른 이메일을 입력하세요."}}` | 같음 | 통과 |
| 3 | 로그인한다 | `POST /api/auth/login` | 200 `"string"` | 같음 | 통과 |
| 3 | '기본'이 있다 | `GET /api/categories` | 200 `[["기본",true]]` | 같음 | 통과 |
| 4 | '업무'를 추가한다 | `POST /api/categories {"name":"업무"}` | 201 `"업무"` | 같음 | 통과 |
| 4 | '개인'을 추가한다 | `POST /api/categories {"name":"개인"}` | 201 `"개인"` | 같음 | 통과 |
| 예외 4 | 빈 이름은 거부 | `POST /api/categories {"name":" "}` | 400 `["name"]` | 같음 | 통과 |
| 예외 4 | 21자 이름은 거부 | `POST /api/categories {"name":"가나다라마바사아자차카타파하가나다라마바사"}` | 400 `["name"]` | 같음 | 통과 |
| 예외 4 | 이미 있는 이름은 거부 | `POST /api/categories {"name":"업무"}` | 409 `{"fieldErrors":{"name":"이미 있는 카테고리입니다. 다른 이름을 입력하세요."}}` | 같음 | 통과 |
| 4 | 세 카테고리를 보여 준다 | `GET /api/categories` | 200 `["기본","업무","개인"]` | 같음 | 통과 |
| 예외 4 | 다른 사용자는 같은 이름을 쓸 수 있다 | `POST /api/categories {"name":"업무"}` | 201 `"업무"` | 같음 | 통과 |

### US-02 비밀번호를 바꾸고 다시 로그인한다

| 단계 | 확인한 것 | 요청 | 기대 | 결과 | 판정 |
|---|---|---|---|---|---|
| 예외 1 | 현재 비밀번호가 틀리면 거부 | `POST /api/account/password` | 400 `{"fieldErrors":{"currentPassword":"현재 비밀번호가 맞지 않습니다. 다시 입력하세요."}}` | 같음 | 통과 |
| 예외 1 | 11자, 2종류 새 비밀번호는 거부 | `POST /api/account/password` | 400 `["newPassword"]` | 같음 | 통과 |
| 예외 1 | 공백이 있으면 거부 | `POST /api/account/password` | 400 `["newPassword"]` | 같음 | 통과 |
| 예외 1 | 한글이 있으면 거부 | `POST /api/account/password` | 400 `["newPassword"]` | 같음 | 통과 |
| 예외 1 | 65자는 거부 | `POST /api/account/password` | 400 `["newPassword"]` | 같음 | 통과 |
| 예외 1 | 거부된 뒤에는 이전 비밀번호가 그대로다 | `POST /api/auth/login` | 200 `"string"` | 같음 | 통과 |
| 1, 2 | 비밀번호를 바꾼다 | `POST /api/account/password` | 204 | 같음 | 통과 |
| 3 | 로그아웃하기 전에는 토큰이 갱신된다 | `POST /api/auth/refresh` | 200 `"string"` | 같음 | 통과 |
| 3 | 로그아웃한다 | `POST /api/auth/logout` | 204 | 같음 | 통과 |
| 3 | 로그아웃하면 토큰을 갱신할 수 없다 | `POST /api/auth/refresh` | 401 `["message"]` | 같음 | 통과 |
| 3 | 다시 로그인하기 전에는 일정을 볼 수 없다 | `GET /api/schedules` | 401 `["message"]` | 같음 | 통과 |
| 4 | 이전 비밀번호로는 로그인되지 않는다 | `POST /api/auth/login` | 400 `{"message":"이메일 또는 비밀번호가 맞지 않습니다. 확인하고 다시 입력하세요."}` | 같음 | 통과 |
| 4 | 새 비밀번호로 로그인한다 | `POST /api/auth/login` | 200 `"string"` | 같음 | 통과 |

### US-03 일정을 등록하고 완료할 때까지 관리한다

| 단계 | 확인한 것 | 요청 | 기대 | 결과 | 판정 |
|---|---|---|---|---|---|
| 1 | 일정을 등록한다 | `POST /api/schedules {"title":"제안서 작성","categoryId":8260,"startDate":"2027-01-05","endDate":"2027-01-07","startTime":"10:00","endTime":"18:00","recurrence":"none"}` | 201 `["제안서 작성","2027-01-05","2027-01-07","10:00","18:00","업무"]` | 같음 | 통과 |
| 2 | 목록에 '미시작'으로 나온다 | `GET /api/schedules` | 200 `[["제안서 작성","01-05","01-07","notStarted"]]` | 같음 | 통과 |
| 2 | 캘린더에 '미시작'으로 나온다 | `GET /api/calendar?from=2027-01-01&to=2027-01-31` | 200 `[["제안서 작성",0,"01-05","notStarted"]]` | 같음 | 통과 |
| 3 | 5일 09:59에는 '미시작' | `GET /api/schedules` | 200 `"notStarted"` | 같음 | 통과 |
| 3 | 5일 10:00부터 '진행중' | `GET /api/schedules` | 200 `"inProgress"` | 같음 | 통과 |
| 3 | 종료일 18:01에도 '진행중' | `GET /api/schedules` | 200 `"inProgress"` | 같음 | 통과 |
| 4 | 8일에는 '지연' | `GET /api/schedules` | 200 `"overdue"` | 같음 | 통과 |
| 4 | 종료일을 8일로 고친다 | `PUT /api/schedules/6451 {"title":"제안서 작성","categoryId":8260,"startDate":"2027-01-05","endDate":"2027-01-08","startTime":"10:00","endTime":"18:00","recurrence":"none"}` | 200 `"2027-01-08"` | 같음 | 통과 |
| 4 | '진행중'이 된다 | `GET /api/schedules` | 200 `[["제안서 작성","01-05","01-08","inProgress"]]` | 같음 | 통과 |
| 5 | 완료로 표시한다 | `PUT /api/schedules/6451/completions/0` | 204 | 같음 | 통과 |
| 5 | '완료'로 바뀐다 | `GET /api/schedules` | 200 `[["제안서 작성","01-05","01-08","done"]]` | 같음 | 통과 |
| 예외 5 | 8일에 완료를 취소한다 | `DELETE /api/schedules/6451/completions/0` | 204 | 같음 | 통과 |
| 예외 5 | 8일에 취소하면 '진행중' | `GET /api/schedules` | 200 `"inProgress"` | 같음 | 통과 |
| 예외 5 | 9일에는 '지연' | `GET /api/schedules` | 200 `"overdue"` | 같음 | 통과 |
| 예외 1 | 카테고리와 시간을 비우면 '기본'의 종일 일정 | `POST /api/schedules {"title":"자료 정리","startDate":"2027-01-08","endDate":"2027-01-08","recurrence":"none"}` | 201 `["기본",null,null]` | 같음 | 통과 |
| 예외 1 | 종일 일정은 0시부터 '진행중' | `GET /api/schedules/6452` | 200 `"inProgress"` | 같음 | 통과 |
| 예외 1 | 제목이 비면 거부 | `POST /api/schedules {"title":"","categoryId":8260,"startDate":"2027-01-08","endDate":"2027-01-08","recurrence":"none"}` | 400 `{"fieldErrors":{"title":"제목을 1~100자로 입력하세요."}}` | 같음 | 통과 |
| 예외 1 | 제목이 101자면 거부 | `POST /api/schedules {"title":"가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가","categoryId":8260,"startDate":"2027-01-08","endDate":"2027-01-08","recurrence":"none"}` | 400 `{"fieldErrors":{"title":"제목을 1~100자로 입력하세요."}}` | 같음 | 통과 |
| 예외 1 | 시간을 하나만 넣으면 거부 | `POST /api/schedules {"title":"회의","startDate":"2027-01-08","endDate":"2027-01-08","startTime":"10:00","recurrence":"none"}` | 400 `{"fieldErrors":{"endTime":"시작 시간과 종료 시간을 모두 입력하거나 모두 비우세요."}}` | 같음 | 통과 |
| 예외 1 | 종료가 시작보다 빠르면 거부 | `POST /api/schedules {"title":"회의","categoryId":8260,"startDate":"2027-01-08","endDate":"2027-01-07","recurrence":"none"}` | 400 `{"fieldErrors":{"endDate":"종료가 시작보다 빠릅니다. 종료 날짜나 시간을 고치세요."}}` | 같음 | 통과 |
| 예외 1 | 시간이 겹쳐도 등록된다 | `POST /api/schedules {"title":"회의","categoryId":8260,"startDate":"2027-01-08","endDate":"2027-01-08","startTime":"10:00","endTime":"11:00","recurrence":"none"}` | 201 `"회의"` | 같음 | 통과 |
| 예외 | 필요 없어진 일정을 삭제한다 | `DELETE /api/schedules/6451` | 204 | 같음 | 통과 |
| 예외 | 목록에서 사라진다 | `GET /api/schedules` | 200 `["자료 정리","회의"]` | 같음 | 통과 |
| 예외 | 캘린더에서 사라진다 | `GET /api/calendar?from=2027-01-01&to=2027-01-31` | 200 `["자료 정리","회의"]` | 같음 | 통과 |

### US-04 반복 일정을 등록하고 회차별로 완료한다

| 단계 | 확인한 것 | 요청 | 기대 | 결과 | 판정 |
|---|---|---|---|---|---|
| 1 | 매주 일정을 등록한다 | `POST /api/schedules {"title":"주간 보고","categoryId":8262,"startDate":"2027-01-04","endDate":"2027-01-04","startTime":"09:00","endTime":"10:00","recurrence":"weekly"}` | 201 `"weekly"` | 같음 | 통과 |
| 2 | 1월 캘린더에 네 회차가 나온다 | `GET /api/calendar?from=2027-01-01&to=2027-01-31` | 200 `[[0,"01-04"],[1,"01-11"],[2,"01-18"],[3,"01-25"]]` | 같음 | 통과 |
| 2 | 목록에는 한 건으로 나온다 | `GET /api/schedules` | 200 `["주간 보고"]` | 같음 | 통과 |
| 3 | 4일 회차를 완료한다 | `PUT /api/schedules/6454/completions/0` | 204 | 같음 | 통과 |
| 3 | 다른 회차는 그대로다 | `GET /api/calendar?from=2027-01-01&to=2027-01-31` | 200 `[true,false,false,false]` | 같음 | 통과 |
| 4 | 4일 날짜와 '미완료'로 한 건 나온다 | `GET /api/schedules?from=2027-01-01&to=2027-01-31` | 200 `[["주간 보고","01-04","01-04","incomplete"]]` | 같음 | 통과 |
| 5 | '지연'으로 좁혀도 같은 날짜와 표시 | `GET /api/schedules?from=2027-01-01&to=2027-01-31&statuses=overdue` | 200 `[["주간 보고","01-04","01-04","incomplete"]]` | 같음 | 통과 |
| 6 | 11일 회차를 완료한다 | `PUT /api/schedules/6454/completions/1` | 204 | 같음 | 통과 |
| 6 | 지연 회차가 없어 나오지 않는다 | `GET /api/schedules?from=2027-01-01&to=2027-01-31&statuses=overdue` | 200 `[]` | 같음 | 통과 |
| 7 | 18일 회차를 완료한다 | `PUT /api/schedules/6454/completions/2` | 204 | 같음 | 통과 |
| 7 | 25일 회차를 완료한다 | `PUT /api/schedules/6454/completions/3` | 204 | 같음 | 통과 |
| 7 | 1월은 '완료' | `GET /api/schedules?from=2027-01-01&to=2027-01-31` | 200 `[["주간 보고","01-04","01-04","done"]]` | 같음 | 통과 |
| 예외 4 | 기간이 없으면 항상 '미완료' | `GET /api/schedules` | 200 `"incomplete"` | 같음 | 통과 |
| 결과 | 2월 1일 회차는 완료되지 않은 채 이어진다 | `GET /api/calendar?from=2027-02-01&to=2027-02-01` | 200 `[["주간 보고",4,"02-01","notStarted"]]` | 같음 | 통과 |
| 예외 | 잘못 완료한 회차만 취소한다 | `DELETE /api/schedules/6454/completions/3` | 204 | 같음 | 통과 |
| 예외 | 취소한 회차만 바뀐다 | `GET /api/calendar?from=2027-01-01&to=2027-01-31` | 200 `["done","done","done","notStarted"]` | 같음 | 통과 |
| 예외 | 1월 31일 매월 일정은 2월을 건너뛴다 | `GET /api/calendar?from=2027-02-01&to=2027-02-28` | 200 `[]` | 같음 | 통과 |
| 예외 | 다음 회차는 3월 31일이다 | `GET /api/calendar?from=2027-03-01&to=2027-03-31` | 200 `[["월말 정산",2,"03-31","notStarted"]]` | 같음 | 통과 |

### US-05 반복 일정의 주기를 바꾸거나 삭제한다

| 단계 | 확인한 것 | 요청 | 기대 | 결과 | 판정 |
|---|---|---|---|---|---|
| 1 | 제목을 고친다 | `PUT /api/schedules/6456 {"title":"정기 보고","categoryId":8264,"startDate":"2027-01-04","endDate":"2027-01-04","startTime":"09:00","endTime":"10:00","recurrence":"weekly"}` | 200 `"정기 보고"` | 같음 | 통과 |
| 1 | 모든 회차의 제목이 바뀌고 완료 기록은 그대로다 | `GET /api/calendar?from=2027-01-01&to=2027-01-31` | 200 `[["정기 보고",0,"01-04","done"],["정기 보고",1,"01-11","done"],["정기 보고",2,"01-18","notStarted"],["정기 보고",3,"01-25","notStarted"]]` | 같음 | 통과 |
| 2 | 확인하지 않은 주기 변경은 거부 | `PUT /api/schedules/6456 {"title":"정기 보고","categoryId":8264,"startDate":"2027-01-04","endDate":"2027-01-04","startTime":"09:00","endTime":"10:00","recurrence":"monthly"}` | 409 `{"message":"저장된 반복 주기와 다릅니다. 일정을 다시 열어 확인하세요."}` | 같음 | 통과 |
| 예외 3 | 취소하면 주기와 완료 기록이 그대로다 | `GET /api/calendar?from=2027-01-01&to=2027-01-31` | 200 `["done","done","notStarted","notStarted"]` | 같음 | 통과 |
| 3 | 확인하고 매월로 바꾼다 | `PUT /api/schedules/6456 {"title":"정기 보고","categoryId":8264,"startDate":"2027-01-04","endDate":"2027-01-04","startTime":"09:00","endTime":"10:00","recurrence":"monthly","confirmRecurrenceChange":true}` | 200 `"monthly"` | 같음 | 통과 |
| 3, 4 | 1월 4일 회차가 '지연'으로 보인다 | `GET /api/calendar?from=2027-01-01&to=2027-01-31` | 200 `[["정기 보고",0,"01-04","overdue"]]` | 같음 | 통과 |
| 3 | 2월 4일 회차 | `GET /api/calendar?from=2027-02-01&to=2027-02-28` | 200 `[["정기 보고",1,"02-04","notStarted"]]` | 같음 | 통과 |
| 3 | 3월 4일 회차 | `GET /api/calendar?from=2027-03-01&to=2027-03-31` | 200 `[["정기 보고",2,"03-04","notStarted"]]` | 같음 | 통과 |
| 4 | 1월 4일 회차를 다시 완료한다 | `PUT /api/schedules/6456/completions/0` | 204 | 같음 | 통과 |
| 4 | '완료'로 보인다 | `GET /api/calendar?from=2027-01-01&to=2027-01-31` | 200 `[["정기 보고",0,"01-04","done"]]` | 같음 | 통과 |
| 예외 2 | '반복 없음'으로 바꿀 때도 확인을 거친다 | `PUT /api/schedules/6456 {"title":"정기 보고","categoryId":8264,"startDate":"2027-01-04","endDate":"2027-01-04","startTime":"09:00","endTime":"10:00","recurrence":"none"}` | 409 `["message"]` | 같음 | 통과 |
| 예외 2 | 확인하고 '반복 없음'으로 바꾼다 | `PUT /api/schedules/6456 {"title":"정기 보고","categoryId":8264,"startDate":"2027-01-04","endDate":"2027-01-04","startTime":"09:00","endTime":"10:00","recurrence":"none","confirmRecurrenceChange":true}` | 200 `"none"` | 같음 | 통과 |
| 예외 2 | 1월 4일의 일반 일정 한 건만 남는다 | `GET /api/schedules` | 200 `[["정기 보고","01-04","01-04","overdue"]]` | 같음 | 통과 |
| 예외 2 | 일반 일정을 반복으로 바꿀 때도 확인을 거친다 | `PUT /api/schedules/6456 {"title":"정기 보고","categoryId":8264,"startDate":"2027-01-04","endDate":"2027-01-04","startTime":"09:00","endTime":"10:00","recurrence":"weekly"}` | 409 `["message"]` | 같음 | 통과 |
| 예외 | 반복 일정을 삭제한다 | `DELETE /api/schedules/6456` | 204 | 같음 | 통과 |
| 예외 | 목록에서 사라진다 | `GET /api/schedules` | 200 `[]` | 같음 | 통과 |
| 예외 | 완료한 회차도 캘린더에서 사라진다 | `GET /api/calendar?from=2027-01-01&to=2027-01-31` | 200 `[]` | 같음 | 통과 |

### US-06 캘린더에서 일정을 보고 옮긴다

| 단계 | 확인한 것 | 요청 | 기대 | 결과 | 판정 |
|---|---|---|---|---|---|
| 1 | 월 단위로 본다 | `GET /api/calendar?from=2027-01-01&to=2027-01-31` | 200 `[["주간 보고","04","04"],["주간 보고","11","11"],["자료 정리","13","14"],["주간 보고","18","18"],["주간 보고","25","25"]]` | 같음 | 통과 |
| 2 | 주 단위로 본다 | `GET /api/calendar?from=2027-01-10&to=2027-01-16` | 200 `["주간 보고","자료 정리"]` | 같음 | 통과 |
| 1, 2 | 일 단위로 14일을 봐도 나온다 | `GET /api/calendar?from=2027-01-14&to=2027-01-14` | 200 `["자료 정리"]` | 같음 | 통과 |
| 3 | '자료 정리'를 하루 뒤로 옮긴다 | `POST /api/schedules/6457/move {"occurrenceIndex":0,"days":1}` | 200 `"2027-01-14"` | 같음 | 통과 |
| 4 | '주간 보고'의 18일 회차를 19일로 옮긴다 | `POST /api/schedules/6458/move {"occurrenceIndex":2,"days":1}` | 200 `{"startDate":"2027-01-05","droppedDate":"2027-01-19","hasOccurrence":true,"nextOccurrenceDate":"2027-01-26"}` | 같음 | 통과 |
| 3, 4 | 길이가 유지되고 전체 회차가 옮겨지며 완료 기록은 5일에 남는다 | `GET /api/calendar?from=2027-01-01&to=2027-01-31` | 200 `[["주간 보고","05","05","done"],["주간 보고","12","12","notStarted"],["자료 정리","14","15","notStarted"],["주간 보고","19","19","notStarted"],["주간 보고","26","26","notStarted"]]` | 같음 | 통과 |
| 예외 | 드래그해도 시각은 그대로다 | `GET /api/schedules/6458` | 200 `["09:00","10:00"]` | 같음 | 통과 |
| 결과 | 바뀐 날짜가 목록에 반영된다 | `GET /api/schedules` | 200 `[["주간 보고","2027-01-05"],["자료 정리","2027-01-14"]]` | 같음 | 통과 |
| 예외 | 2월 28일 회차를 3월 3일로 옮기면 그날은 회차가 없고 다음은 3월 31일 | `POST /api/schedules/6459/move {"occurrenceIndex":1,"days":3}` | 200 `{"startDate":"2027-01-31","droppedDate":"2027-03-03","hasOccurrence":false,"nextOccurrenceDate":"2027-03-31"}` | 같음 | 통과 |
| 예외 | 2월과 3월 3일에는 나타나지 않는다 | `GET /api/calendar?from=2027-02-01&to=2027-03-03` | 200 `[]` | 같음 | 통과 |
| 예외 | 1월 31일 회차를 28일로 되돌린다 | `POST /api/schedules/6459/move {"occurrenceIndex":0,"days":-3}` | 200 `"2027-01-28"` | 같음 | 통과 |
| 예외 | 2월 28일 회차가 다시 '완료'로 보인다 | `GET /api/calendar?from=2027-02-01&to=2027-02-28` | 200 `[["결산",1,"02-28","done"]]` | 같음 | 통과 |
| 예외 | 공유받은 일정은 옮길 수 없다 | `POST /api/schedules/6457/move {"occurrenceIndex":0,"days":1}` | 404 `["message"]` | 같음 | 통과 |

### US-07 공유를 요청하고 승인받아 일정을 본다

| 단계 | 확인한 것 | 요청 | 기대 | 결과 | 판정 |
|---|---|---|---|---|---|
| 예외 1 | 없는 이메일은 거부 | `POST /api/share-requests {"email":"nobody@example.com","reason":"회의 날짜를 맞추고 싶습니다"}` | 400 `{"fieldErrors":{"email":"가입하지 않은 이메일입니다. 주소를 확인하세요."}}` | 같음 | 통과 |
| 예외 1 | 자신의 이메일은 거부 | `POST /api/share-requests {"email":"seojun@example.com","reason":"회의 날짜를 맞추고 싶습니다"}` | 400 `{"fieldErrors":{"email":"자신에게는 요청할 수 없습니다. 상대의 이메일을 입력하세요."}}` | 같음 | 통과 |
| 예외 1 | 이유가 비면 거부 | `POST /api/share-requests {"email":"jimin@example.com","reason":" "}` | 400 `{"fieldErrors":{"reason":"이유를 1~200자로 입력하세요."}}` | 같음 | 통과 |
| 예외 1 | 이유가 201자면 거부 | `POST /api/share-requests {"email":"jimin@example.com","reason":"가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가가"}` | 400 `{"fieldErrors":{"reason":"이유를 1~200자로 입력하세요."}}` | 같음 | 통과 |
| 1 | 이유를 적어 요청한다 | `POST /api/share-requests {"email":"jimin@example.com","reason":"회의 날짜를 맞추고 싶습니다"}` | 204 | 같음 | 통과 |
| 2 | 보낸 요청에 '대기'로 나온다 | `GET /api/shares` | 200 `[["지민","회의 날짜를 맞추고 싶습니다","pending"]]` | 같음 | 통과 |
| 예외 1 | 대기 중이면 다시 요청할 수 없다 | `POST /api/share-requests {"email":"jimin@example.com","reason":"회의 날짜를 맞추고 싶습니다"}` | 409 `{"fieldErrors":{"email":"이 상대에게 보낸 요청이 대기 중입니다. 승인이나 거절을 기다리세요."}}` | 같음 | 통과 |
| 2, 3 | 받은 요청에서 누가 왜 요청했는지 본다 | `GET /api/shares` | 200 `[[{"displayName":"서준","email":"seojun@example.com"},"회의 날짜를 맞추고 싶습니다"]]` | 같음 | 통과 |
| 예외 4 | 카테고리를 고르지 않으면 승인되지 않는다 | `POST /api/share-requests/1565/approve {"categoryIds":[]}` | 400 `{"fieldErrors":{"categoryIds":"공유할 카테고리를 하나 이상 고르세요."}}` | 같음 | 통과 |
| 예외 4 | 거절한다 | `POST /api/share-requests/1565/reject` | 204 | 같음 | 통과 |
| 예외 4 | 보낸 요청이 '거절'이 된다 | `GET /api/shares` | 200 `["rejected"]` | 같음 | 통과 |
| 예외 4 | 거절되면 일정이 보이지 않는다 | `GET /api/schedules` | 200 `["치과 예약"]` | 같음 | 통과 |
| 예외 4 | 거절된 뒤 다시 요청한다 | `POST /api/share-requests {"email":"jimin@example.com","reason":"회의 날짜를 맞추고 싶습니다"}` | 204 | 같음 | 통과 |
| 4 | '업무'만 골라 승인한다 | `POST /api/share-requests/1567/approve {"categoryIds":[8269]}` | 204 | 같음 | 통과 |
| 5 | 보낸 요청이 '승인'이 된다 | `GET /api/shares` | 200 `["approved","rejected"]` | 같음 | 통과 |
| 5 | 지민의 '업무' 일정이 소유자, 카테고리, 완료 여부와 함께 보인다 | `GET /api/schedules` | 200 `[["제안서 작성","지민",false,"업무","done"],["치과 예약","서준",true,"기본","notStarted"]]` | 같음 | 통과 |
| 5 | 캘린더에도 보인다 | `GET /api/calendar?from=2027-01-01&to=2027-01-31` | 200 `["제안서 작성","치과 예약"]` | 같음 | 통과 |
| 예외 1 | 공유 중이면 다시 요청할 수 없다 | `POST /api/share-requests {"email":"jimin@example.com","reason":"회의 날짜를 맞추고 싶습니다"}` | 409 `["email"]` | 같음 | 통과 |
| 6 | 지민이 '업무'에 새 일정을 등록한다 | `POST /api/schedules {"title":"견적 회의","categoryId":8269,"startDate":"2027-01-12","endDate":"2027-01-12","recurrence":"none"}` | 201 `"업무"` | 같음 | 통과 |
| 6 | 새 일정도 보인다 | `GET /api/schedules` | 200 `["제안서 작성","치과 예약","견적 회의"]` | 같음 | 통과 |
| 결과 | '개인' 일정은 볼 수 없다 | `GET /api/schedules/6462` | 404 `["message"]` | 같음 | 통과 |
| 예외 5 | 공유받은 일정은 수정할 수 없다 | `PUT /api/schedules/6460 {"title":"변경","categoryId":8269,"startDate":"2027-01-05","endDate":"2027-01-07","recurrence":"none"}` | 404 `["message"]` | 같음 | 통과 |
| 예외 5 | 공유받은 일정은 삭제할 수 없다 | `DELETE /api/schedules/6460` | 404 `["message"]` | 같음 | 통과 |
| 예외 5 | 공유받은 일정의 완료를 바꿀 수 없다 | `DELETE /api/schedules/6460/completions/0` | 404 `["message"]` | 같음 | 통과 |
| 예외 | 지민의 일정은 그대로이고 서준의 일정은 보이지 않는다 | `GET /api/schedules` | 200 `[["제안서 작성","done"],["장보기","notStarted"],["병원","notStarted"],["견적 회의","notStarted"]]` | 같음 | 통과 |
| 예외 4 | '기본'을 공유하면 카테고리 없이 등록한 일정도 공유된다 | `GET /api/schedules` | 200 `["장보기","메모"]` | 같음 | 통과 |

### US-08 내 일정과 공유받은 일정에서 필요한 것을 찾는다

| 단계 | 확인한 것 | 요청 | 기대 | 결과 | 판정 |
|---|---|---|---|---|---|
| 1 | 시작일시 순으로 다섯 일정이 나온다 | `GET /api/schedules?from=2027-01-01&to=2027-01-31` | 200 `[["주간 보고","01-04","01-04","incomplete"],["제안서 작성","01-05","01-07","overdue"],["견적서 검토","01-06","01-07","overdue"],["발표 준비","01-08","01-11","inProgress"],["치과 예약","01-08","01-08","notStarted"]]` | 같음 | 통과 |
| 2 | 진행 상태로 정렬한다 | `GET /api/schedules?from=2027-01-01&to=2027-01-31&sort=status` | 200 `["제안서 작성","견적서 검토","발표 준비","치과 예약","주간 보고"]` | 같음 | 통과 |
| 3 | 사용자와 카테고리를 고를 수 있다 | `GET /api/filters` | 200 `[["서준",true,["기본","업무"]],["지민",false,["업무"]]]` | 같음 | 통과 |
| 3 | 두 사람의 '지연'만 나온다 | `GET /api/schedules?from=2027-01-01&to=2027-01-31&statuses=overdue&categoryIds=8275,8276,8274` | 200 `["제안서 작성","견적서 검토"]` | 같음 | 통과 |
| 4 | 자신의 '업무'만 나온다 | `GET /api/schedules?from=2027-01-01&to=2027-01-31&categoryIds=8276` | 200 `["견적서 검토","발표 준비"]` | 같음 | 통과 |
| 5 | 월 단위에서 두 사람의 일정이 구분된다 | `GET /api/calendar?from=2026-12-27&to=2027-02-06&categoryIds=8275,8276,8274` | 200 `[["주간 보고","01-04",false],["제안서 작성","01-05",false],["견적서 검토","01-06",true],["발표 준비","01-08",true],["치과 예약","01-08",true],["주간 보고","01-11",false],["주간 보고","01-18",false],["주간 보고","01-25",false],["주간 보고","02-01",false]]` | 같음 | 통과 |
| 6 | 주 단위로 본다 | `GET /api/calendar?from=2027-01-03&to=2027-01-09` | 200 `["주간 보고","제안서 작성","견적서 검토","발표 준비","치과 예약"]` | 같음 | 통과 |
| 6 | 일 단위로 비는 날을 확인한다 | `GET /api/calendar?from=2027-01-12&to=2027-01-12` | 200 `[]` | 같음 | 통과 |
| 예외 1 | 7일부터 조회하면 '주간 보고'는 11일이 되어 맨 뒤로 간다 | `GET /api/schedules?from=2027-01-07&to=2027-01-31` | 200 `[["제안서 작성","01-05"],["견적서 검토","01-06"],["발표 준비","01-08"],["치과 예약","01-08"],["주간 보고","01-11"]]` | 같음 | 통과 |
| 예외 2 | 사용자로 정렬하면 내 일정이 먼저다 | `GET /api/schedules?from=2027-01-01&to=2027-01-31&sort=owner` | 200 `["견적서 검토","발표 준비","치과 예약","주간 보고","제안서 작성"]` | 같음 | 통과 |
| 예외 2 | 카테고리로 정렬한다 | `GET /api/schedules?from=2027-01-01&to=2027-01-31&sort=category` | 200 `["치과 예약","주간 보고","제안서 작성","견적서 검토","발표 준비"]` | 같음 | 통과 |

### US-09 쓰지 않는 카테고리를 정리한다

| 단계 | 확인한 것 | 요청 | 기대 | 결과 | 판정 |
|---|---|---|---|---|---|
| 1, 2 | 일정 2건과 '기본'을 공유받는 상대를 미리 알린다 | `GET /api/categories/8279/deletion` | 200 `{"scheduleCount":2,"sharedWith":[],"endsShareWith":[],"defaultSharedWith":[{"displayName":"서준","email":"seojun@example.com"}]}` | 같음 | 통과 |
| 1 | 일정의 처리 방법을 고르지 않으면 거부 | `DELETE /api/categories/8279` | 400 `{"message":"소속 일정의 처리 방법을 고르세요."}` | 같음 | 통과 |
| 예외 3 | 진행하지 않으면 그대로다 | `GET /api/categories` | 200 `["기본","업무","개인","취미"]` | 같음 | 통과 |
| 3 | 카테고리만 삭제한다 | `DELETE /api/categories/8279?schedules=move` | 204 | 같음 | 통과 |
| 3 | 일정 2건은 '기본'으로 옮겨진다 | `GET /api/schedules` | 200 `[["병원","기본"],["운동","기본"],["회의","업무"],["독서","취미"]]` | 같음 | 통과 |
| 4 | 서준에게 옮겨진 2건이 보인다 | `GET /api/schedules` | 200 `["병원","운동","회의"]` | 같음 | 통과 |
| 예외 2 | 일정도 함께 삭제한다 | `DELETE /api/categories/8280?schedules=delete` | 204 | 같음 | 통과 |
| 예외 2 | 카테고리의 일정이 사라진다 | `GET /api/schedules` | 200 `["병원","운동","회의"]` | 같음 | 통과 |
| 결과 | '기본'과 '업무'만 남는다 | `GET /api/categories` | 200 `["기본","업무"]` | 같음 | 통과 |
| 예외 | '기본'은 삭제할 수 없다 | `DELETE /api/categories/8277?schedules=move` | 409 `{"message":"'기본' 카테고리는 삭제할 수 없습니다."}` | 같음 | 통과 |
| 예외 | '기본'이 남아 공유가 끝나지 않는다고 답한다 | `GET /api/categories/8278/deletion` | 200 `[[{"displayName":"서준","email":"seojun@example.com"}],[]]` | 같음 | 통과 |
| 예외 | 공유 중인 '업무'를 삭제한다 | `DELETE /api/categories/8278?schedules=move` | 204 | 같음 | 통과 |
| 예외 | 공유가 이어지고 '기본'으로 옮긴 일정이 계속 보인다 | `GET /api/schedules` | 200 `[["병원","기본"],["운동","기본"],["회의","기본"]]` | 같음 | 통과 |
| 예외 | 공유 카테고리가 하나뿐이면 공유가 끝난다고 알린다 | `GET /api/categories/8283/deletion` | 200 `[{"displayName":"서준","email":"seojun@example.com"}]` | 같음 | 통과 |
| 예외 | 마지막 공유 카테고리를 삭제한다 | `DELETE /api/categories/8283?schedules=move` | 204 | 같음 | 통과 |
| 예외 | 공유가 종료된다 | `GET /api/shares` | 200 `[]` | 같음 | 통과 |
| 예외 | 하린의 일정이 보이지 않는다 | `GET /api/schedules` | 200 `["병원","운동","회의"]` | 같음 | 통과 |

### US-10 공유를 끝내고 다시 공유한다

| 단계 | 확인한 것 | 요청 | 기대 | 결과 | 판정 |
|---|---|---|---|---|---|
| 1 | 공유 중인 상대와 카테고리를 확인한다 | `GET /api/shares` | 200 `[["서준",["업무"]]]` | 같음 | 통과 |
| 1 | 공유를 중지한다 | `DELETE /api/shares/subscribers/6362` | 204 | 같음 | 통과 |
| 2 | 지민의 일정은 그대로다 | `GET /api/schedules` | 200 `["운동","회의"]` | 같음 | 통과 |
| 2 | 서준의 목록에서 사라진다 | `GET /api/schedules` | 200 `[]` | 같음 | 통과 |
| 2 | 서준의 캘린더에서 사라진다 | `GET /api/calendar?from=2027-01-01&to=2027-01-31` | 200 `[]` | 같음 | 통과 |
| 2 | 앞선 요청은 '승인'으로 남는다 | `GET /api/shares` | 200 `["approved"]` | 같음 | 통과 |
| 3 | 새로 요청한다 | `POST /api/share-requests {"email":"jimin@example.com","reason":"다시 보고 싶습니다"}` | 204 | 같음 | 통과 |
| 4 | 이유를 확인한다 | `GET /api/shares` | 200 `["다시 보고 싶습니다"]` | 같음 | 통과 |
| 4 | '업무'와 '개인'을 골라 승인한다 | `POST /api/share-requests/1574/approve {"categoryIds":[8285,8286]}` | 204 | 같음 | 통과 |
| 5 | 두 카테고리의 일정이 보인다 | `GET /api/schedules` | 200 `[["운동","개인"],["회의","업무"]]` | 같음 | 통과 |
| 결과 | 새 공유가 성립했다 | `GET /api/shares` | 200 `[["지민",["업무","개인"]]]` | 같음 | 통과 |
| 예외 1 | 서준이 먼저 구독을 해제한다 | `DELETE /api/shares/owners/6361` | 204 | 같음 | 통과 |
| 예외 1 | 중지했을 때와 결과가 같다 | `GET /api/schedules` | 200 `[]` | 같음 | 통과 |

### US-11 서비스 통계를 확인한다

| 단계 | 확인한 것 | 요청 | 기대 | 결과 | 판정 |
|---|---|---|---|---|---|
| 예외 | 관리자로 지정하기 전에는 거부 | `GET /api/admin/stats` | 403 `{"message":"관리자만 볼 수 있는 화면입니다."}` | 같음 | 통과 |
| 1 | 하린이 관리자이다 | `GET /api/account` | 200 `true` | 같음 | 통과 |
| 2 | 5명, 평균 2.4개를 목표와 함께 본다 | `GET /api/admin/stats` | 200 `{"userCount":5,"userCountTarget":1000,"averageScheduleCount":2.4,"averageScheduleCountTarget":10}` | 같음 | 통과 |
| 예외 | 공유만으로는 평균이 바뀌지 않는다 | `GET /api/admin/stats` | 200 `2.4` | 같음 | 통과 |
| 3 | 지민이 일정 1건을 등록한다 | `POST /api/schedules {"title":"새 일정","categoryId":8293,"startDate":"2027-01-13","endDate":"2027-01-13","recurrence":"none"}` | 201 `"새 일정"` | 같음 | 통과 |
| 3 | 평균이 2.6개로 바뀐다 | `GET /api/admin/stats` | 200 `[5,2.6]` | 같음 | 통과 |
| 예외 | 관리자가 아닌 지민은 거부 | `GET /api/admin/stats` | 403 `{"message":"관리자만 볼 수 있는 화면입니다."}` | 같음 | 통과 |
| 예외 | 관리자도 다른 사용자의 일정을 목록에서 볼 수 없다 | `GET /api/schedules` | 200 `[]` | 같음 | 통과 |
| 예외 | 관리자도 다른 사용자의 일정 한 건을 볼 수 없다 | `GET /api/schedules/6478` | 404 `["message"]` | 같음 | 통과 |
