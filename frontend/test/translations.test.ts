import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test, type TestContext } from 'node:test';
import { formatColumn, formatDate, formatDateRange, formatMonth, formatMonthDay, formatPeriod } from '../src/dates.ts';
import { en, enErrors } from '../src/en.ts';
import { ja, jaErrors } from '../src/ja.ts';
import { ko, PASSWORD_MISMATCH, type Texts } from '../src/ko.ts';
import { categoryText } from '../src/labels.ts';
import { errorText, setLanguage, t } from '../src/settings.ts';

afterEach(() => setLanguage('ko'));

const HANGUL = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;

// 백엔드 소스에서 마침표로 끝나는 한글 문구를 모은다. 로그에만 남는 new Error(…)는 뺀다
function serverMessages(): string[] {
  const backend = join(import.meta.dirname, '../../backend/src');
  const found = new Set<string>();
  for (const file of globSync('{app.ts,{domain,application,infrastructure,presentation}/**/*.ts}', { cwd: backend })) {
    for (const line of readFileSync(join(backend, file), 'utf8').split('\n')) {
      if (/^\s*(\/\/|\*)/.test(line) || /new Error\(/.test(line)) continue;
      for (const [, , text] of line.matchAll(/(['"`])((?:\\.|(?!\1).)*)\1/g)) {
        const message = text.replace(/\\(['"])/g, '$1');
        if (HANGUL.test(message) && message.endsWith('.')) found.add(message);
      }
    }
  }
  return [...found].sort();
}

test('FR-21 서버의 오류 문구가 번역 표의 열쇠와 같다', () => {
  const messages = serverMessages();
  assert.equal(messages.length, 40);
  for (const errors of [enErrors, jaErrors]) {
    assert.deepEqual(Object.keys(errors).filter((key) => key !== PASSWORD_MISMATCH).sort(), messages);
    assert.ok(errors[PASSWORD_MISMATCH]);
    for (const text of Object.values(errors)) assert.doesNotMatch(text, HANGUL);
  }
});

// 함수는 날짜 자리에 날짜를, 나머지에 숫자나 글자를 넣어 부른다. 받은 글자는 그대로 나온다
const parts = { year: 2027, month: 1, day: 8, weekday: 5 };
function textsOf(texts: Texts): string[] {
  const { date, calendar, list, schedule, my, share, admin, filterName, ...rest } = texts;
  const words = (value: unknown): string[] =>
    typeof value === 'string' ? [value] : typeof value === 'object' ? Object.values(value!).flatMap(words) : [];
  return [
    ...words([rest, date, calendar, list, schedule, my, share, admin]),
    filterName(true), filterName(false),
    date.short(null, parts), date.short(2027, parts), date.monthDay(null, parts), date.monthDay(2027, parts),
    date.month(2027, 1), date.column(parts), date.full(parts), date.times('09:00', '10:00'), date.range('a', 'b'),
    date.week(parts, parts), date.week(parts, { ...parts, month: 2 }), date.week(parts, { ...parts, year: 2028 }),
    date.from('09:00'), date.until('10:00'),
    calendar.more(2), calendar.moreLabel(2), calendar.moved('T', 1), calendar.moved('T', -2),
    calendar.movedAway('monthly', 1, 31, 'a', 'b'), calendar.movedAway('yearly', 2, 29, 'a', null),
    list.markDone('T'), schedule.recurrenceWarning('T'), schedule.askDelete('T'),
    my.askDelete('C'), my.sharedWith('C', 'P'), my.endsShare('P', 'P'), my.scheduleCount(1), my.scheduleCount(2),
    my.defaultSharedWith('P'), my.deleteSchedules(1), my.deleteSchedules(2),
    share.reason('R'), share.categories('C'), share.reasonCount(1), share.askStop('P', 'P'), share.stopWarning('P'),
    share.askUnsubscribe('P'), share.unsubscribeWarning('P'),
    admin.users(1), admin.users(9), admin.schedules(2.5), admin.schedulesTarget(3),
  ];
}

test('FR-21 영어와 일본어 문구에 한글과 빈 글자가 없다', () => {
  for (const texts of [en, ja]) {
    for (const text of textsOf(texts)) {
      assert.doesNotMatch(text, HANGUL);
      assert.notEqual(text, '');
    }
    assert.equal(textsOf(texts).length, textsOf(ko).length);
  }
});

test('FR-21 영어는 한 건과 여러 건을 구분한다', () => {
  assert.equal(en.my.scheduleCount(1), 'It contains 1 event.');
  assert.equal(en.my.scheduleCount(2), 'It contains 2 events.');
  assert.equal(en.my.deleteSchedules(1), 'Also delete 1 event');
  assert.equal(en.my.deleteSchedules(2), 'Also delete 2 events');
  assert.match(en.calendar.moved('Report', 1), /1 day later/);
  assert.match(en.calendar.moved('Report', -3), /3 days earlier/);
  assert.equal(en.calendar.more(2), '+2');
  assert.equal(en.calendar.moreLabel(2), '2 more');
});

test("BR-18 BR-14 '기본'은 화면의 언어로 보이고 만든 카테고리는 그대로이다", () => {
  const seen = (['ko', 'en', 'ja'] as const).map((language) => {
    setLanguage(language);
    return [categoryText('기본'), categoryText('업무')];
  });
  assert.deepEqual(seen, [['기본', '업무'], ['Default', '업무'], ['デフォルト', '업무']]);
});

test('L-18 오류 문구는 화면의 언어로 바꾸고, 모르는 문구는 그대로 둔다', () => {
  assert.equal(errorText('이미 처리한 요청입니다.'), '이미 처리한 요청입니다.');
  setLanguage('en');
  assert.equal(errorText('이미 처리한 요청입니다.'), 'This request has already been answered.');
  assert.equal(errorText('모르는 문구'), '모르는 문구');
  assert.equal(errorText('constructor'), 'constructor');
  assert.equal(t.cancel, 'Cancel');
  setLanguage('ja');
  assert.equal(errorText(PASSWORD_MISMATCH), jaErrors[PASSWORD_MISMATCH]);
});

const inKorea2027 = (context: TestContext) => context.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-08T00:00:00Z') });
const period = (startDate: string, endDate: string, startTime: string | null = null, endTime: string | null = null) =>
  ({ startDate, endDate, startTime, endTime });
const dates = () => [
  formatDate('2027-01-04'), formatDate('2026-12-30'), formatMonthDay('2027-03-03'), formatMonthDay('2028-02-29'),
  formatMonth('2027-01'), formatColumn('2027-01-03'), formatDateRange('2027-01-08', '2027-01-08'),
  formatDateRange('2027-01-03', '2027-01-09'), formatDateRange('2027-01-31', '2027-02-06'), formatDateRange('2027-12-26', '2028-01-01'),
  formatPeriod(period('2027-01-04', '2027-01-04', '09:00', '10:00')),
  formatPeriod(period('2027-01-05', '2027-01-07', '10:00', '18:00')),
  formatPeriod(period('2027-01-06', '2027-01-07')),
];

test('FR-21 영어 날짜', (context) => {
  inKorea2027(context);
  setLanguage('en');
  assert.deepEqual(dates(), [
    'Mon, Jan 4', 'Wed, Dec 30, 2026', 'Mar 3', 'Feb 29, 2028',
    'January 2027', 'Sun 3', 'Fri, Jan 8, 2027',
    'Jan 3 – 9, 2027', 'Jan 31 – Feb 6, 2027', 'Dec 26, 2027 – Jan 1, 2028',
    'Mon, Jan 4 09:00–10:00', 'Tue, Jan 5 10:00 – Thu, Jan 7 18:00', 'Wed, Jan 6 – Thu, Jan 7',
  ]);
});

test('FR-21 일본어 날짜', (context) => {
  inKorea2027(context);
  setLanguage('ja');
  assert.deepEqual(dates(), [
    '1/4(月)', '2026/12/30(水)', '3月3日', '2028年2月29日',
    '2027年1月', '3(日)', '2027年1月8日(金)',
    '2027年1月3日(日)～9日(土)', '2027年1月31日(日)～2月6日(土)', '2027年12月26日(日)～2028年1月1日(土)',
    '1/4(月) 09:00～10:00', '1/5(火) 10:00～1/7(木) 18:00', '1/6(水)～1/7(木)',
  ]);
});
