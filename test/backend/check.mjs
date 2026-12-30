// 응답 하나를 기대값과 비교해 결과 표의 한 줄을 쓴다. 다르면 종료 코드 1
import { appendFileSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

const [, , bodyFile, rowsFile, step, name, request, wantedStatus, status, expression, wanted] = process.argv;
const text = readFileSync(bodyFile, 'utf8');
const day = (date) => date?.slice(5);
const helpers = {
  // 목록: 제목, 시작일, 종료일, 상태
  list: (items) => items.map((i) => [i.title, day(i.startDate), day(i.endDate), i.status]),
  // 캘린더: 제목, 순번, 시작일, 상태
  cal: (items) => items.map((o) => [o.title, o.occurrenceIndex, day(o.startDate), o.status]),
  titles: (items) => items.map((i) => i.title),
};
let actual;
let ok = status === wantedStatus;
if (expression) {
  try {
    actual = new Function('b', ...Object.keys(helpers), `return (${expression})`)(JSON.parse(text), ...Object.values(helpers));
    ok &&= isDeepStrictEqual(actual, JSON.parse(wanted));
  } catch (error) {
    actual = String(error);
    ok = false;
  }
} else if (wanted === 'empty') ok &&= text === '';
const cell = (value) => String(value).replaceAll('|', '\\|').replaceAll('\n', ' ');
const expected = expression ? `${wantedStatus} \`${cell(wanted)}\`` : wantedStatus;
const result = ok ? '같음' : `${status} \`${cell(expression ? JSON.stringify(actual) : text)}\``;
appendFileSync(rowsFile, `| ${step} | ${cell(name)} | \`${cell(request)}\` | ${expected} | ${result} | ${ok ? '통과' : '**실패**'} |\n`);
console.log(`${ok ? '  통과' : '✖ 실패'} ${step} ${name}${ok ? '' : ` — ${result}`}`);
process.exit(ok ? 0 : 1);
