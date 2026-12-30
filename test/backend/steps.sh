# 시나리오의 단계. scenarios.sh가 읽는다. 단계 번호는 docs/3-user-scenario.md의 것이고 '예외 n'은 n단계의 예외·대안 흐름이다.

scenario US-01 '가입하고 카테고리를 준비한다' 2027-01-04T09:00
WHO=jimin
call GET /api/categories; want 1 '로그인하지 않으면 볼 수 없다' 401 b.message '"로그인이 필요합니다. 다시 로그인하세요."'
signup jimin 지민 plan2027; want '예외 2' '8자, 2종류 비밀번호는 거부' 400 b '{"fieldErrors":{"password":"8~11자 비밀번호에는 영문, 숫자, 특수문자를 모두 넣으세요."}}'
signup jimin ''; want '예외 2' '빈 표시 이름은 거부' 400 b '{"fieldErrors":{"displayName":"표시 이름을 1~20자로 입력하세요."}}'
signup jimin 가나다라마바사아자차카타파하가나다라마바사; want '예외 2' '21자 표시 이름은 거부' 400 b '{"fieldErrors":{"displayName":"표시 이름을 1~20자로 입력하세요."}}'
signup jimin 지민; want 2 '가입한다' 204 '' empty
signup jimin 지민; want '예외 2' '이미 가입된 이메일은 거부' 409 b '{"fieldErrors":{"email":"이미 가입된 이메일입니다. 로그인하거나 다른 이메일을 입력하세요."}}'
login jimin; want 3 '로그인한다' 200 'typeof b.accessToken' '"string"'
call GET /api/categories; want 3 "'기본'이 있다" 200 'b.map(c=>[c.name,c.isDefault])' '[["기본",true]]'
call POST /api/categories '{"name":"업무"}'; want 4 "'업무'를 추가한다" 201 b.name '"업무"'
call POST /api/categories '{"name":"개인"}'; want 4 "'개인'을 추가한다" 201 b.name '"개인"'
call POST /api/categories '{"name":" "}'; want '예외 4' '빈 이름은 거부' 400 'Object.keys(b.fieldErrors)' '["name"]'
call POST /api/categories '{"name":"가나다라마바사아자차카타파하가나다라마바사"}'; want '예외 4' '21자 이름은 거부' 400 'Object.keys(b.fieldErrors)' '["name"]'
call POST /api/categories '{"name":"업무"}'; want '예외 4' '이미 있는 이름은 거부' 409 b '{"fieldErrors":{"name":"이미 있는 카테고리입니다. 다른 이름을 입력하세요."}}'
call GET /api/categories; want 4 '세 카테고리를 보여 준다' 200 'b.map(c=>c.name)' '["기본","업무","개인"]'
join seojun 서준; call POST /api/categories '{"name":"업무"}'; want '예외 4' '다른 사용자는 같은 이름을 쓸 수 있다' 201 b.name '"업무"'

scenario US-02 '비밀번호를 바꾸고 다시 로그인한다' 2027-01-04T09:00
join jimin 지민
password() { call POST /api/account/password "{\"currentPassword\":\"$1\",\"newPassword\":\"$2\"}"; }
password wrong#2027 mcalendar2027; want '예외 1' '현재 비밀번호가 틀리면 거부' 400 b '{"fieldErrors":{"currentPassword":"현재 비밀번호가 맞지 않습니다. 다시 입력하세요."}}'
password 'plan#2027' mcalendar27; want '예외 1' '11자, 2종류 새 비밀번호는 거부' 400 'Object.keys(b.fieldErrors)' '["newPassword"]'
password 'plan#2027' 'mcalendar 2027'; want '예외 1' '공백이 있으면 거부' 400 'Object.keys(b.fieldErrors)' '["newPassword"]'
password 'plan#2027' '달력mcalendar2027'; want '예외 1' '한글이 있으면 거부' 400 'Object.keys(b.fieldErrors)' '["newPassword"]'
password 'plan#2027' "$(printf 'a1%.0s' {1..32})b"; want '예외 1' '65자는 거부' 400 'Object.keys(b.fieldErrors)' '["newPassword"]'
login jimin; want '예외 1' '거부된 뒤에는 이전 비밀번호가 그대로다' 200 'typeof b.accessToken' '"string"'
password 'plan#2027' mcalendar2027; want '1, 2' '비밀번호를 바꾼다' 204 '' empty
call POST /api/auth/refresh; want 3 '로그아웃하기 전에는 토큰이 갱신된다' 200 'typeof b.accessToken' '"string"'
call POST /api/auth/logout; want 3 '로그아웃한다' 204 '' empty
call POST /api/auth/refresh; want 3 '로그아웃하면 토큰을 갱신할 수 없다' 401 'Object.keys(b)' '["message"]'
TOKEN=; call GET /api/schedules; want 3 '다시 로그인하기 전에는 일정을 볼 수 없다' 401 'Object.keys(b)' '["message"]'
login jimin; want 4 '이전 비밀번호로는 로그인되지 않는다' 400 b '{"message":"이메일 또는 비밀번호가 맞지 않습니다. 확인하고 다시 입력하세요."}'
login jimin mcalendar2027; want 4 '새 비밀번호로 로그인한다' 200 'typeof b.accessToken' '"string"'

scenario US-03 '일정을 등록하고 완료할 때까지 관리한다' 2027-01-04T09:00
join jimin 지민; category 업무; work=$ID
schedule '제안서 작성' $work 01-05 01-07 10:00 18:00 none; proposal=$ID
want 1 '일정을 등록한다' 201 '[b.title,b.startDate,b.endDate,b.startTime,b.endTime,b.categoryName]' '["제안서 작성","2027-01-05","2027-01-07","10:00","18:00","업무"]'
call GET /api/schedules; want 2 "목록에 '미시작'으로 나온다" 200 'list(b)' '[["제안서 작성","01-05","01-07","notStarted"]]'
call GET "/api/calendar?$january"; want 2 "캘린더에 '미시작'으로 나온다" 200 'cal(b)' '[["제안서 작성",0,"01-05","notStarted"]]'
at 2027-01-05T09:59; call GET /api/schedules; want 3 "5일 09:59에는 '미시작'" 200 'b[0].status' '"notStarted"'
at 2027-01-05T10:00; call GET /api/schedules; want 3 "5일 10:00부터 '진행중'" 200 'b[0].status' '"inProgress"'
at 2027-01-07T18:01; call GET /api/schedules; want 3 "종료일 18:01에도 '진행중'" 200 'b[0].status' '"inProgress"'
at 2027-01-08T09:00; call GET /api/schedules; want 4 "8일에는 '지연'" 200 'b[0].status' '"overdue"'
call PUT /api/schedules/$proposal "$(fields '제안서 작성' $work 01-05 01-08 10:00 18:00 none)"; want 4 '종료일을 8일로 고친다' 200 b.endDate '"2027-01-08"'
call GET /api/schedules; want 4 "'진행중'이 된다" 200 'list(b)' '[["제안서 작성","01-05","01-08","inProgress"]]'
call PUT /api/schedules/$proposal/completions/0; want 5 '완료로 표시한다' 204 '' empty
call GET /api/schedules; want 5 "'완료'로 바뀐다" 200 'list(b)' '[["제안서 작성","01-05","01-08","done"]]'
call DELETE /api/schedules/$proposal/completions/0; want '예외 5' '8일에 완료를 취소한다' 204 '' empty
call GET /api/schedules; want '예외 5' "8일에 취소하면 '진행중'" 200 'b[0].status' '"inProgress"'
at 2027-01-09T09:00; call GET /api/schedules; want '예외 5' "9일에는 '지연'" 200 'b[0].status' '"overdue"'
at 2027-01-08T09:00
call POST /api/schedules '{"title":"자료 정리","startDate":"2027-01-08","endDate":"2027-01-08","recurrence":"none"}'; extra=$(pick b.id)
want '예외 1' "카테고리와 시간을 비우면 '기본'의 종일 일정" 201 '[b.categoryName,b.startTime,b.endTime]' '["기본",null,null]'
at 2027-01-08T00:00; call GET "/api/schedules/$extra"; want '예외 1' "종일 일정은 0시부터 '진행중'" 200 b.occurrence.status '"inProgress"'
at 2027-01-08T09:00
schedule '' $work 01-08 01-08 - - none; want '예외 1' '제목이 비면 거부' 400 b '{"fieldErrors":{"title":"제목을 1~100자로 입력하세요."}}'
schedule "$(printf '가%.0s' {1..101})" $work 01-08 01-08 - - none; want '예외 1' '제목이 101자면 거부' 400 b '{"fieldErrors":{"title":"제목을 1~100자로 입력하세요."}}'
call POST /api/schedules '{"title":"회의","startDate":"2027-01-08","endDate":"2027-01-08","startTime":"10:00","recurrence":"none"}'
want '예외 1' '시간을 하나만 넣으면 거부' 400 b '{"fieldErrors":{"endTime":"시작 시간과 종료 시간을 모두 입력하거나 모두 비우세요."}}'
schedule 회의 $work 01-08 01-07 - - none; want '예외 1' '종료가 시작보다 빠르면 거부' 400 b '{"fieldErrors":{"endDate":"종료가 시작보다 빠릅니다. 종료 날짜나 시간을 고치세요."}}'
schedule 회의 $work 01-08 01-08 10:00 11:00 none; want '예외 1' '시간이 겹쳐도 등록된다' 201 b.title '"회의"'
call DELETE /api/schedules/$proposal; want '예외' '필요 없어진 일정을 삭제한다' 204 '' empty
call GET /api/schedules; want '예외' '목록에서 사라진다' 200 'titles(b)' '["자료 정리","회의"]'
call GET "/api/calendar?$january"; want '예외' '캘린더에서 사라진다' 200 'titles(b)' '["자료 정리","회의"]'

scenario US-04 '반복 일정을 등록하고 회차별로 완료한다' 2027-01-04T09:00
join jimin 지민; category 업무; work=$ID
schedule '주간 보고' $work 01-04 01-04 09:00 10:00 weekly; report=$ID
want 1 '매주 일정을 등록한다' 201 b.recurrence '"weekly"'
call GET "/api/calendar?$january"; want 2 '1월 캘린더에 네 회차가 나온다' 200 'cal(b).map(o=>o.slice(1,3))' '[[0,"01-04"],[1,"01-11"],[2,"01-18"],[3,"01-25"]]'
call GET /api/schedules; want 2 '목록에는 한 건으로 나온다' 200 'titles(b)' '["주간 보고"]'
call PUT /api/schedules/$report/completions/0; want 3 '4일 회차를 완료한다' 204 '' empty
call GET "/api/calendar?$january"; want 3 '다른 회차는 그대로다' 200 'b.map(o=>o.status==="done")' '[true,false,false,false]'
at 2027-01-12T09:00
call GET "/api/schedules?$january"; want 4 "4일 날짜와 '미완료'로 한 건 나온다" 200 'list(b)' '[["주간 보고","01-04","01-04","incomplete"]]'
call GET "/api/schedules?$january&statuses=overdue"; want 5 "'지연'으로 좁혀도 같은 날짜와 표시" 200 'list(b)' '[["주간 보고","01-04","01-04","incomplete"]]'
call PUT /api/schedules/$report/completions/1; want 6 '11일 회차를 완료한다' 204 '' empty
call GET "/api/schedules?$january&statuses=overdue"; want 6 '지연 회차가 없어 나오지 않는다' 200 'list(b)' '[]'
call PUT /api/schedules/$report/completions/2; want 7 '18일 회차를 완료한다' 204 '' empty
call PUT /api/schedules/$report/completions/3; want 7 '25일 회차를 완료한다' 204 '' empty
call GET "/api/schedules?$january"; want 7 "1월은 '완료'" 200 'list(b)' '[["주간 보고","01-04","01-04","done"]]'
call GET /api/schedules; want '예외 4' "기간이 없으면 항상 '미완료'" 200 'b[0].status' '"incomplete"'
call GET '/api/calendar?from=2027-02-01&to=2027-02-01'; want 결과 '2월 1일 회차는 완료되지 않은 채 이어진다' 200 'cal(b)' '[["주간 보고",4,"02-01","notStarted"]]'
call DELETE /api/schedules/$report/completions/3; want '예외' '잘못 완료한 회차만 취소한다' 204 '' empty
call GET "/api/calendar?$january"; want '예외' '취소한 회차만 바뀐다' 200 'b.map(o=>o.status)' '["done","done","done","notStarted"]'
schedule '월말 정산' $work 01-31 01-31 - - monthly; monthly=$ID; ready
call GET '/api/calendar?from=2027-02-01&to=2027-02-28'; want '예외' '1월 31일 매월 일정은 2월을 건너뛴다' 200 "b.filter(o=>o.scheduleId===$monthly)" '[]'
call GET '/api/calendar?from=2027-03-01&to=2027-03-31'; want '예외' '다음 회차는 3월 31일이다' 200 "cal(b.filter(o=>o.scheduleId===$monthly))" '[["월말 정산",2,"03-31","notStarted"]]'

scenario US-05 '반복 일정의 주기를 바꾸거나 삭제한다' 2027-01-13T09:00
join jimin 지민; category 업무; work=$ID
schedule '주간 보고' $work 01-04 01-04 09:00 10:00 weekly; report=$ID; ready
for index in 0 1; do call PUT /api/schedules/$report/completions/$index; ready; done
edit() { call PUT /api/schedules/$report "$(fields "$1" $work 01-04 01-04 09:00 10:00 "$2" "${3-}")"; }
edit '정기 보고' weekly; want 1 '제목을 고친다' 200 b.title '"정기 보고"'
call GET "/api/calendar?$january"; want 1 '모든 회차의 제목이 바뀌고 완료 기록은 그대로다' 200 'cal(b)' '[["정기 보고",0,"01-04","done"],["정기 보고",1,"01-11","done"],["정기 보고",2,"01-18","notStarted"],["정기 보고",3,"01-25","notStarted"]]'
edit '정기 보고' monthly; want 2 '확인하지 않은 주기 변경은 거부' 409 b '{"message":"저장된 반복 주기와 다릅니다. 일정을 다시 열어 확인하세요."}'
call GET "/api/calendar?$january"; want '예외 3' '취소하면 주기와 완료 기록이 그대로다' 200 'b.map(o=>o.status)' '["done","done","notStarted","notStarted"]'
edit '정기 보고' monthly ',"confirmRecurrenceChange":true'; want 3 '확인하고 매월로 바꾼다' 200 b.recurrence '"monthly"'
call GET "/api/calendar?$january"; want '3, 4' "1월 4일 회차가 '지연'으로 보인다" 200 'cal(b)' '[["정기 보고",0,"01-04","overdue"]]'
call GET '/api/calendar?from=2027-02-01&to=2027-02-28'; want 3 '2월 4일 회차' 200 'cal(b)' '[["정기 보고",1,"02-04","notStarted"]]'
call GET '/api/calendar?from=2027-03-01&to=2027-03-31'; want 3 '3월 4일 회차' 200 'cal(b)' '[["정기 보고",2,"03-04","notStarted"]]'
call PUT /api/schedules/$report/completions/0; want 4 '1월 4일 회차를 다시 완료한다' 204 '' empty
call GET "/api/calendar?$january"; want 4 "'완료'로 보인다" 200 'cal(b)' '[["정기 보고",0,"01-04","done"]]'
edit '정기 보고' none; want '예외 2' "'반복 없음'으로 바꿀 때도 확인을 거친다" 409 'Object.keys(b)' '["message"]'
edit '정기 보고' none ',"confirmRecurrenceChange":true'; want '예외 2' "확인하고 '반복 없음'으로 바꾼다" 200 b.recurrence '"none"'
call GET /api/schedules; want '예외 2' '1월 4일의 일반 일정 한 건만 남는다' 200 'list(b)' '[["정기 보고","01-04","01-04","overdue"]]'
edit '정기 보고' weekly; want '예외 2' '일반 일정을 반복으로 바꿀 때도 확인을 거친다' 409 'Object.keys(b)' '["message"]'
edit '정기 보고' weekly ',"confirmRecurrenceChange":true'; ready; call PUT /api/schedules/$report/completions/0; ready
call DELETE /api/schedules/$report; want '예외' '반복 일정을 삭제한다' 204 '' empty
call GET /api/schedules; want '예외' '목록에서 사라진다' 200 b '[]'
call GET "/api/calendar?$january"; want '예외' '완료한 회차도 캘린더에서 사라진다' 200 b '[]'

scenario US-06 '캘린더에서 일정을 보고 옮긴다' 2027-01-06T09:00
join jimin 지민; category 업무; work=$ID
schedule '자료 정리' $work 01-13 01-14 - - none; data=$ID; ready
schedule '주간 보고' $work 01-04 01-04 09:00 10:00 weekly; report=$ID; ready
call PUT /api/schedules/$report/completions/0; ready
call GET "/api/calendar?$january"; want 1 '월 단위로 본다' 200 'b.map(o=>[o.title,o.startDate.slice(8),o.endDate.slice(8)])' '[["주간 보고","04","04"],["주간 보고","11","11"],["자료 정리","13","14"],["주간 보고","18","18"],["주간 보고","25","25"]]'
call GET '/api/calendar?from=2027-01-10&to=2027-01-16'; want 2 '주 단위로 본다' 200 'titles(b)' '["주간 보고","자료 정리"]'
call GET '/api/calendar?from=2027-01-14&to=2027-01-14'; want '1, 2' '일 단위로 14일을 봐도 나온다' 200 'titles(b)' '["자료 정리"]'
move() { call POST "/api/schedules/$1/move" "{\"occurrenceIndex\":$2,\"days\":$3}"; }
move $data 0 1; want 3 "'자료 정리'를 하루 뒤로 옮긴다" 200 b.startDate '"2027-01-14"'
move $report 2 1; want 4 "'주간 보고'의 18일 회차를 19일로 옮긴다" 200 b '{"startDate":"2027-01-05","droppedDate":"2027-01-19","hasOccurrence":true,"nextOccurrenceDate":"2027-01-26"}'
call GET "/api/calendar?$january"; want '3, 4' '길이가 유지되고 전체 회차가 옮겨지며 완료 기록은 5일에 남는다' 200 'b.map(o=>[o.title,o.startDate.slice(8),o.endDate.slice(8),o.status])' '[["주간 보고","05","05","done"],["주간 보고","12","12","notStarted"],["자료 정리","14","15","notStarted"],["주간 보고","19","19","notStarted"],["주간 보고","26","26","notStarted"]]'
call GET /api/schedules/$report; want '예외' '드래그해도 시각은 그대로다' 200 '[b.startTime,b.endTime]' '["09:00","10:00"]'
call GET /api/schedules; want 결과 '바뀐 날짜가 목록에 반영된다' 200 'b.map(i=>[i.title,i.startDate])' '[["주간 보고","2027-01-05"],["자료 정리","2027-01-14"]]'
schedule 결산 $work 01-28 01-28 - - monthly; monthly=$ID; ready; call PUT /api/schedules/$monthly/completions/1; ready
move $monthly 1 3; want '예외' '2월 28일 회차를 3월 3일로 옮기면 그날은 회차가 없고 다음은 3월 31일' 200 b '{"startDate":"2027-01-31","droppedDate":"2027-03-03","hasOccurrence":false,"nextOccurrenceDate":"2027-03-31"}'
only="b.filter(o=>o.scheduleId===$monthly)"
call GET '/api/calendar?from=2027-02-01&to=2027-03-03'; want '예외' '2월과 3월 3일에는 나타나지 않는다' 200 "$only" '[]'
move $monthly 0 -3; want '예외' '1월 31일 회차를 28일로 되돌린다' 200 b.startDate '"2027-01-28"'
call GET '/api/calendar?from=2027-02-01&to=2027-02-28'; want '예외' "2월 28일 회차가 다시 '완료'로 보인다" 200 "cal($only)" '[["결산",1,"02-28","done"]]'
join seojun 서준; share jimin seojun $work
as seojun; move $data 0 1; want '예외' '공유받은 일정은 옮길 수 없다' 404 'Object.keys(b)' '["message"]'

scenario US-07 '공유를 요청하고 승인받아 일정을 본다' 2027-01-08T09:00
join jimin 지민; defaultId; base=$ID; category 업무; work=$ID; category 개인; personal=$ID
schedule '제안서 작성' $work 01-05 01-07 10:00 18:00 none; proposal=$ID; ready
schedule '장보기' $base 01-09 01-09 - - none; ready
schedule '병원' $personal 01-10 01-10 - - none; private=$ID; ready
call PUT /api/schedules/$proposal/completions/0; ready
join seojun 서준; schedule '치과 예약' "$(call GET /api/categories; pick 'b[0].id')" 01-08 01-08 15:00 16:00 none; ready
ask() { call POST /api/share-requests "{\"email\":\"$1\",\"reason\":\"$2\"}"; }
reason='회의 날짜를 맞추고 싶습니다'
ask nobody@example.com "$reason"; want '예외 1' '없는 이메일은 거부' 400 b '{"fieldErrors":{"email":"가입하지 않은 이메일입니다. 주소를 확인하세요."}}'
ask seojun@example.com "$reason"; want '예외 1' '자신의 이메일은 거부' 400 b '{"fieldErrors":{"email":"자신에게는 요청할 수 없습니다. 상대의 이메일을 입력하세요."}}'
ask jimin@example.com ' '; want '예외 1' '이유가 비면 거부' 400 b '{"fieldErrors":{"reason":"이유를 1~200자로 입력하세요."}}'
ask jimin@example.com "$(printf '가%.0s' {1..201})"; want '예외 1' '이유가 201자면 거부' 400 b '{"fieldErrors":{"reason":"이유를 1~200자로 입력하세요."}}'
ask jimin@example.com "$reason"; want 1 '이유를 적어 요청한다' 204 '' empty
call GET /api/shares; want 2 "보낸 요청에 '대기'로 나온다" 200 'b.sentRequests.map(r=>[r.owner.displayName,r.reason,r.status])' '[["지민","회의 날짜를 맞추고 싶습니다","pending"]]'
ask jimin@example.com "$reason"; want '예외 1' '대기 중이면 다시 요청할 수 없다' 409 b '{"fieldErrors":{"email":"이 상대에게 보낸 요청이 대기 중입니다. 승인이나 거절을 기다리세요."}}'
as jimin; call GET /api/shares; request=$(pick 'b.receivedRequests[0].id')
want '2, 3' '받은 요청에서 누가 왜 요청했는지 본다' 200 'b.receivedRequests.map(r=>[r.subscriber,r.reason])' '[[{"displayName":"서준","email":"seojun@example.com"},"회의 날짜를 맞추고 싶습니다"]]'
call POST /api/share-requests/$request/approve '{"categoryIds":[]}'; want '예외 4' '카테고리를 고르지 않으면 승인되지 않는다' 400 b '{"fieldErrors":{"categoryIds":"공유할 카테고리를 하나 이상 고르세요."}}'
call POST /api/share-requests/$request/reject; want '예외 4' '거절한다' 204 '' empty
as seojun; call GET /api/shares; want '예외 4' "보낸 요청이 '거절'이 된다" 200 'b.sentRequests.map(r=>r.status)' '["rejected"]'
call GET /api/schedules; want '예외 4' '거절되면 일정이 보이지 않는다' 200 'titles(b)' '["치과 예약"]'
ask jimin@example.com "$reason"; want '예외 4' '거절된 뒤 다시 요청한다' 204 '' empty
as jimin; call GET /api/shares; request=$(pick 'b.receivedRequests[0].id')
call POST /api/share-requests/$request/approve "{\"categoryIds\":[$work]}"; want 4 "'업무'만 골라 승인한다" 204 '' empty
as seojun; call GET /api/shares; want 5 "보낸 요청이 '승인'이 된다" 200 'b.sentRequests.map(r=>r.status)' '["approved","rejected"]'
call GET /api/schedules; want 5 "지민의 '업무' 일정이 소유자, 카테고리, 완료 여부와 함께 보인다" 200 'b.map(i=>[i.title,i.owner.displayName,i.isMine,i.categoryName,i.status])' '[["제안서 작성","지민",false,"업무","done"],["치과 예약","서준",true,"기본","notStarted"]]'
call GET "/api/calendar?$january"; want 5 '캘린더에도 보인다' 200 'titles(b)' '["제안서 작성","치과 예약"]'
ask jimin@example.com "$reason"; want '예외 1' '공유 중이면 다시 요청할 수 없다' 409 'Object.keys(b.fieldErrors)' '["email"]'
as jimin; schedule '견적 회의' $work 01-12 01-12 - - none; want 6 "지민이 '업무'에 새 일정을 등록한다" 201 b.categoryName '"업무"'
as seojun; call GET /api/schedules; want 6 '새 일정도 보인다' 200 'titles(b)' '["제안서 작성","치과 예약","견적 회의"]'
call GET /api/schedules/$private; want 결과 "'개인' 일정은 볼 수 없다" 404 'Object.keys(b)' '["message"]'
call PUT /api/schedules/$proposal "$(fields 변경 $work 01-05 01-07 - - none)"; want '예외 5' '공유받은 일정은 수정할 수 없다' 404 'Object.keys(b)' '["message"]'
call DELETE /api/schedules/$proposal; want '예외 5' '공유받은 일정은 삭제할 수 없다' 404 'Object.keys(b)' '["message"]'
call DELETE /api/schedules/$proposal/completions/0; want '예외 5' '공유받은 일정의 완료를 바꿀 수 없다' 404 'Object.keys(b)' '["message"]'
as jimin; call GET /api/schedules; want '예외' '지민의 일정은 그대로이고 서준의 일정은 보이지 않는다' 200 'b.map(i=>[i.title,i.status])' '[["제안서 작성","done"],["장보기","notStarted"],["병원","notStarted"],["견적 회의","notStarted"]]'
join harin 하린; ask jimin@example.com "$reason"; ready
as jimin; call GET /api/shares; request=$(pick 'b.receivedRequests[0].id'); call POST /api/share-requests/$request/approve "{\"categoryIds\":[$base]}"; ready
call POST /api/schedules '{"title":"메모","startDate":"2027-01-20","endDate":"2027-01-20","recurrence":"none"}'; ready
as harin; call GET /api/schedules; want '예외 4' "'기본'을 공유하면 카테고리 없이 등록한 일정도 공유된다" 200 'titles(b)' '["장보기","메모"]'

scenario US-08 '내 일정과 공유받은 일정에서 필요한 것을 찾는다' 2027-01-08T09:00
join jimin 지민; category 업무; work=$ID
schedule '주간 보고' $work 01-04 01-04 09:00 10:00 weekly; ready; call PUT /api/schedules/$ID/completions/0; ready
schedule '제안서 작성' $work 01-05 01-07 10:00 18:00 none; ready
join seojun 서준; defaultId; base=$ID; category 업무; mine=$ID
schedule '견적서 검토' $mine 01-06 01-07 - - none; ready
schedule '발표 준비' $mine 01-08 01-11 - - none; ready
schedule '치과 예약' $base 01-08 01-08 15:00 16:00 none; ready
share jimin seojun $work; as seojun
call GET "/api/schedules?$january"; want 1 '시작일시 순으로 다섯 일정이 나온다' 200 'list(b)' '[["주간 보고","01-04","01-04","incomplete"],["제안서 작성","01-05","01-07","overdue"],["견적서 검토","01-06","01-07","overdue"],["발표 준비","01-08","01-11","inProgress"],["치과 예약","01-08","01-08","notStarted"]]'
call GET "/api/schedules?$january&sort=status"; want 2 '진행 상태로 정렬한다' 200 'titles(b)' '["제안서 작성","견적서 검토","발표 준비","치과 예약","주간 보고"]'
call GET /api/filters; want 3 '사용자와 카테고리를 고를 수 있다' 200 'b.map(o=>[o.owner.displayName,o.isMine,o.categories.map(c=>c.name)])' '[["서준",true,["기본","업무"]],["지민",false,["업무"]]]'
call GET "/api/schedules?$january&statuses=overdue&categoryIds=$base,$mine,$work"; want 3 "두 사람의 '지연'만 나온다" 200 'titles(b)' '["제안서 작성","견적서 검토"]'
call GET "/api/schedules?$january&categoryIds=$mine"; want 4 "자신의 '업무'만 나온다" 200 'titles(b)' '["견적서 검토","발표 준비"]'
call GET "/api/calendar?from=2026-12-27&to=2027-02-06&categoryIds=$base,$mine,$work"; want 5 '월 단위에서 두 사람의 일정이 구분된다' 200 'b.map(o=>[o.title,o.startDate.slice(5),o.isMine])' '[["주간 보고","01-04",false],["제안서 작성","01-05",false],["견적서 검토","01-06",true],["발표 준비","01-08",true],["치과 예약","01-08",true],["주간 보고","01-11",false],["주간 보고","01-18",false],["주간 보고","01-25",false],["주간 보고","02-01",false]]'
call GET '/api/calendar?from=2027-01-03&to=2027-01-09'; want 6 '주 단위로 본다' 200 'titles(b)' '["주간 보고","제안서 작성","견적서 검토","발표 준비","치과 예약"]'
call GET '/api/calendar?from=2027-01-12&to=2027-01-12'; want 6 '일 단위로 비는 날을 확인한다' 200 b '[]'
call GET '/api/schedules?from=2027-01-07&to=2027-01-31'; want '예외 1' "7일부터 조회하면 '주간 보고'는 11일이 되어 맨 뒤로 간다" 200 'b.map(i=>[i.title,i.startDate.slice(5)])' '[["제안서 작성","01-05"],["견적서 검토","01-06"],["발표 준비","01-08"],["치과 예약","01-08"],["주간 보고","01-11"]]'
call GET "/api/schedules?$january&sort=owner"; want '예외 2' '사용자로 정렬하면 내 일정이 먼저다' 200 'titles(b)' '["견적서 검토","발표 준비","치과 예약","주간 보고","제안서 작성"]'
call GET "/api/schedules?$january&sort=category"; want '예외 2' '카테고리로 정렬한다' 200 'titles(b)' '["치과 예약","주간 보고","제안서 작성","견적서 검토","발표 준비"]'

scenario US-09 '쓰지 않는 카테고리를 정리한다' 2027-01-08T09:00
join jimin 지민; defaultId; base=$ID; category 업무; work=$ID; category 개인; personal=$ID; category 취미; hobby=$ID
schedule '병원' $personal 01-10 01-10 - - none; ready
schedule '운동' $personal 01-11 01-11 - - none; ready
schedule '회의' $work 01-12 01-12 - - none; ready
schedule '독서' $hobby 01-13 01-13 - - none; ready
join seojun 서준; share jimin seojun $base,$work
seojun='{"displayName":"서준","email":"seojun@example.com"}'
as jimin; call GET /api/categories/$personal/deletion; want '1, 2' "일정 2건과 '기본'을 공유받는 상대를 미리 알린다" 200 b "{\"scheduleCount\":2,\"sharedWith\":[],\"endsShareWith\":[],\"defaultSharedWith\":[$seojun]}"
call DELETE /api/categories/$personal; want 1 '일정의 처리 방법을 고르지 않으면 거부' 400 b '{"message":"소속 일정의 처리 방법을 고르세요."}'
call GET /api/categories; want '예외 3' '진행하지 않으면 그대로다' 200 'b.map(c=>c.name)' '["기본","업무","개인","취미"]'
call DELETE "/api/categories/$personal?schedules=move"; want 3 '카테고리만 삭제한다' 204 '' empty
call GET /api/schedules; want 3 "일정 2건은 '기본'으로 옮겨진다" 200 'b.map(i=>[i.title,i.categoryName])' '[["병원","기본"],["운동","기본"],["회의","업무"],["독서","취미"]]'
as seojun; call GET /api/schedules; want 4 '서준에게 옮겨진 2건이 보인다' 200 'titles(b)' '["병원","운동","회의"]'
as jimin; call DELETE "/api/categories/$hobby?schedules=delete"; want '예외 2' '일정도 함께 삭제한다' 204 '' empty
call GET /api/schedules; want '예외 2' '카테고리의 일정이 사라진다' 200 'titles(b)' '["병원","운동","회의"]'
call GET /api/categories; want 결과 "'기본'과 '업무'만 남는다" 200 'b.map(c=>c.name)' '["기본","업무"]'
call DELETE "/api/categories/$base?schedules=move"; want '예외' "'기본'은 삭제할 수 없다" 409 b "{\"message\":\"'기본' 카테고리는 삭제할 수 없습니다.\"}"
call GET /api/categories/$work/deletion; want '예외' "'기본'이 남아 공유가 끝나지 않는다고 답한다" 200 '[b.sharedWith,b.endsShareWith]' "[[$seojun],[]]"
call DELETE "/api/categories/$work?schedules=move"; want '예외' "공유 중인 '업무'를 삭제한다" 204 '' empty
as seojun; call GET /api/schedules; want '예외' "공유가 이어지고 '기본'으로 옮긴 일정이 계속 보인다" 200 'b.map(i=>[i.title,i.categoryName])' '[["병원","기본"],["운동","기본"],["회의","기본"]]'
join harin 하린; category 업무; only=$ID; schedule '점검' $only 01-14 01-14 - - none; ready
share harin seojun $only
as harin; call GET /api/categories/$only/deletion; want '예외' '공유 카테고리가 하나뿐이면 공유가 끝난다고 알린다' 200 b.endsShareWith "[$seojun]"
call DELETE "/api/categories/$only?schedules=move"; want '예외' '마지막 공유 카테고리를 삭제한다' 204 '' empty
call GET /api/shares; want '예외' '공유가 종료된다' 200 b.subscribers '[]'
as seojun; call GET /api/schedules; want '예외' '하린의 일정이 보이지 않는다' 200 'titles(b)' '["병원","운동","회의"]'

scenario US-10 '공유를 끝내고 다시 공유한다' 2027-01-08T09:00
join jimin 지민; category 업무; work=$ID; category 개인; personal=$ID
schedule '회의' $work 01-12 01-12 - - none; ready
schedule '운동' $personal 01-11 01-11 - - none; ready
join seojun 서준; share jimin seojun $work
as jimin; call GET /api/shares; partner=$(pick 'b.subscribers[0].userId'); want 1 '공유 중인 상대와 카테고리를 확인한다' 200 'b.subscribers.map(s=>[s.displayName,s.categoryNames])' '[["서준",["업무"]]]'
call DELETE /api/shares/subscribers/$partner; want 1 '공유를 중지한다' 204 '' empty
call GET /api/schedules; want 2 '지민의 일정은 그대로다' 200 'titles(b)' '["운동","회의"]'
as seojun; call GET /api/schedules; want 2 '서준의 목록에서 사라진다' 200 b '[]'
call GET "/api/calendar?$january"; want 2 '서준의 캘린더에서 사라진다' 200 b '[]'
call GET /api/shares; want 2 "앞선 요청은 '승인'으로 남는다" 200 'b.sentRequests.map(r=>r.status)' '["approved"]'
call POST /api/share-requests '{"email":"jimin@example.com","reason":"다시 보고 싶습니다"}'; want 3 '새로 요청한다' 204 '' empty
as jimin; call GET /api/shares; request=$(pick 'b.receivedRequests[0].id'); want 4 '이유를 확인한다' 200 'b.receivedRequests.map(r=>r.reason)' '["다시 보고 싶습니다"]'
call POST /api/share-requests/$request/approve "{\"categoryIds\":[$work,$personal]}"; want 4 "'업무'와 '개인'을 골라 승인한다" 204 '' empty
as seojun; call GET /api/schedules; want 5 '두 카테고리의 일정이 보인다' 200 'b.map(i=>[i.title,i.categoryName])' '[["운동","개인"],["회의","업무"]]'
call GET /api/shares; owner=$(pick 'b.owners[0].userId'); want 결과 '새 공유가 성립했다' 200 'b.owners.map(o=>[o.displayName,o.categoryNames])' '[["지민",["업무","개인"]]]'
call DELETE /api/shares/owners/$owner; want '예외 1' '서준이 먼저 구독을 해제한다' 204 '' empty
call GET /api/schedules; want '예외 1' '중지했을 때와 결과가 같다' 200 b '[]'

scenario US-11 '서비스 통계를 확인한다' 2027-01-08T09:00
for person in 'seojun 서준' 'doyun 도윤' 'yuna 유나' 'harin 하린'; do join $person; done
join jimin 지민; category 업무; work=$ID
schedule '주간 보고' $work 01-04 01-04 - - weekly; private=$ID; ready
for number in {1..11}; do schedule "일정 $number" $work 01-12 01-12 - - none; ready; done
as harin; call GET /api/admin/stats; want '예외' '관리자로 지정하기 전에는 거부' 403 b '{"message":"관리자만 볼 수 있는 화면입니다."}'
# PQ14: 운영자가 데이터베이스에서 지정한다. API로는 할 수 없다
(cd "$backend" && node --env-file=.env.test --input-type=module -e "
  import pg from 'pg';
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await client.query(\"UPDATE users SET is_admin = true WHERE email = 'harin@example.com'\");
  await client.end();") || exit 2
call GET /api/account; want 1 '하린이 관리자이다' 200 b.isAdmin true
call GET /api/admin/stats; want 2 '5명, 평균 2.4개를 목표와 함께 본다' 200 b '{"userCount":5,"userCountTarget":1000,"averageScheduleCount":2.4,"averageScheduleCountTarget":10}'
share jimin seojun $work; as harin; call GET /api/admin/stats; want '예외' '공유만으로는 평균이 바뀌지 않는다' 200 b.averageScheduleCount 2.4
as jimin; schedule '새 일정' $work 01-13 01-13 - - none; want 3 '지민이 일정 1건을 등록한다' 201 b.title '"새 일정"'
as harin; call GET /api/admin/stats; want 3 '평균이 2.6개로 바뀐다' 200 '[b.userCount,b.averageScheduleCount]' '[5,2.6]'
as jimin; call GET /api/admin/stats; want '예외' '관리자가 아닌 지민은 거부' 403 b '{"message":"관리자만 볼 수 있는 화면입니다."}'
as harin; call GET /api/schedules; want '예외' '관리자도 다른 사용자의 일정을 목록에서 볼 수 없다' 200 b '[]'
call GET /api/schedules/$private; want '예외' '관리자도 다른 사용자의 일정 한 건을 볼 수 없다' 404 'Object.keys(b)' '["message"]'
