#!/usr/bin/env bash
# 사용자 시나리오(US-01~US-11)를 curl로 이어서 실행하고 결과를 result.md에 저장한다.
# 실행: bash test/backend/scenarios.sh
# backend/.env.test의 시험 데이터베이스를 비우므로 npm test와 동시에 돌리지 않는다.
set -uo pipefail
cd "$(dirname "$0")"
here=$(pwd -W 2>/dev/null || pwd) # Windows의 node가 읽을 수 있는 경로
backend="$here/../../backend"
temp=$(mktemp -d "$here/.work-XXXXXX")
rows="$temp/rows.md"; body="$temp/body.json"; now="$temp/now"; log="$temp/server.log"
passed=0; failed=0; server=; TOKEN=; declare -A tokens

stop() { [ -n "$server" ] && kill "$server" 2>/dev/null && wait "$server" 2>/dev/null; server=; }
trap 'stop; rm -rf "$temp"' EXIT

# scenario 번호 제목 시각: 데이터베이스를 비우고 서버를 새로 켠다
scenario() {
  stop; US=$1; TOKEN=; tokens=(); at "$3"
  printf '\n### %s %s\n\n| 단계 | 확인한 것 | 요청 | 기대 | 결과 | 판정 |\n|---|---|---|---|---|---|\n' "$1" "$2" >> "$rows"
  echo "$1 $2"
  : > "$log"
  NOW_FILE="$now" node --env-file="$backend/.env.test" server.mts > "$log" 2>&1 & server=$!
  for _ in $(seq 100); do grep -q '^ready' "$log" && break; kill -0 "$server" 2>/dev/null || break; sleep 0.1; done
  read -r _ URL ORIGIN < <(grep '^ready' "$log") || { cat "$log"; echo '서버를 켜지 못했습니다.'; exit 2; }
}
at() { printf '%s' "$1" > "$now"; } # 한국 시각

# call 메서드 경로 [본문]: STATUS와 $body에 응답을 담는다. 본문은 한글이 깨지지 않게 표준 입력으로 보낸다
call() {
  METHOD=$1; REQPATH=$2; DATA=${3-}
  local args=(-sS --max-time 10 -o "$body" -w '%{http_code}' -X "$1" -H "Origin: $ORIGIN" -b "$temp/$WHO.jar" -c "$temp/$WHO.jar")
  : > "$body"
  [ -n "$TOKEN" ] && args+=(-H "Authorization: Bearer $TOKEN")
  if [ -n "$DATA" ]; then
    STATUS=$(printf '%s' "$DATA" | curl "${args[@]}" -H 'Content-Type: application/json' --data-binary @- "$URL$2")
  else STATUS=$(curl "${args[@]}" "$URL$2"); fi
}
# want 단계 설명 상태코드 [식 기대값]: 직전 응답을 확인한다. 비밀번호가 있는 본문은 표에 적지 않는다
want() {
  local shown="$METHOD $REQPATH"
  [[ -n $DATA && $DATA != *assword* ]] && shown+=" $DATA"
  if node check.mjs "$body" "$rows" "$1" "$2" "$shown" "$3" "$STATUS" "${4-}" "${5-}"; then passed=$((passed + 1)); else failed=$((failed + 1)); fi
}
pick() { node -p "const b=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));$1" "$body"; }

as() { WHO=$1; TOKEN=${tokens[$1]-}; }
signup() { WHO=$1; TOKEN=; call POST /api/auth/signup "{\"email\":\"$1@example.com\",\"displayName\":\"$2\",\"password\":\"${3-plan#2027}\"}"; }
login() { WHO=$1; TOKEN=; call POST /api/auth/login "{\"email\":\"$1@example.com\",\"password\":\"${2-plan#2027}\"}"; [ "$STATUS" = 200 ] && tokens[$1]=$(pick b.accessToken); as "$1"; }
# 준비: 실패하면 뒤의 확인이 뜻이 없으므로 멈춘다
ready() { [[ $STATUS == 2* ]] || { echo "준비 실패: $METHOD $REQPATH $STATUS $(cat "$body")"; exit 2; }; }
join() { signup "$1" "$2"; ready; login "$1"; ready; }
category() { call POST /api/categories "{\"name\":\"$1\"}"; ready; ID=$(pick b.id); }
defaultId() { call GET /api/categories; ready; ID=$(pick 'b[0].id'); }
# schedule 제목 카테고리ID 시작일 종료일 시작시간 종료시간 반복. 시간은 종일이면 -
fields() {
  local time=; [ "$5" != - ] && time=",\"startTime\":\"$5\",\"endTime\":\"$6\""
  echo "{\"title\":\"$1\",\"categoryId\":$2,\"startDate\":\"2027-$3\",\"endDate\":\"2027-$4\"$time,\"recurrence\":\"$7\"${8-}}"
}
schedule() { call POST /api/schedules "$(fields "$@")"; ID=$(pick b.id 2>/dev/null); }
january='from=2027-01-01&to=2027-01-31'
# share 소유자 구독자 카테고리ID들
share() {
  as "$2"; call POST /api/share-requests "{\"email\":\"$1@example.com\",\"reason\":\"일정을 맞추고 싶습니다\"}"; ready
  as "$1"; call GET /api/shares; local request; request=$(pick 'b.receivedRequests[0].id')
  call POST "/api/share-requests/$request/approve" "{\"categoryIds\":[$3]}"; ready
}

source ./steps.sh
stop
{
  echo '# 백엔드 API 시나리오 시험 결과'
  echo
  echo "- **실행 시각**: $(node -p "new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }).slice(0, 16)") (한국 시간)"
  echo '- **실행 방법**: `bash test/backend/scenarios.sh`. 모든 요청을 `curl`로 보낸다'
  echo '- **기준 문서**: `docs/3-user-scenario.md`의 US-01~US-11, `backend/swagger.yaml`'
  echo '- **환경**: 시험 데이터베이스(`mcalendar_test`). 서버의 시계를 시나리오의 날짜로 맞추고, 액세스 토큰의 유효기간을 늘렸다'
  echo "- **결과**: 확인 $((passed + failed))개 중 통과 $passed개, 실패 $failed개"
  echo
  echo '## 읽는 법'
  echo
  echo '- 목록은 `[제목, 시작일, 종료일, 상태]`, 캘린더는 `[제목, 순번, 시작일, 상태]`로 줄여 비교한다. 연도 2027은 뺐다.'
  echo '- 상태: `notStarted` 미시작, `inProgress` 진행중, `overdue` 지연, `done` 완료, `incomplete` 미완료(반복 일정)'
  echo '- 비밀번호가 들어간 요청은 본문을 적지 않는다. 준비로만 보낸 요청은 표에 없다.'
  echo '- 화면에서만 확인할 수 있는 것(비밀번호 확인 칸, 색과 첫 글자, 확인 창, 드래그와 터치)은 넣지 않았다.'
  echo
  echo '## 결과'
  cat "$rows"
} > result.md
echo "확인 $((passed + failed))개: 통과 $passed, 실패 $failed. 결과: test/backend/result.md"
[ "$failed" -eq 0 ]
