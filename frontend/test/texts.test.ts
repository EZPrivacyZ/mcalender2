import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { ko } from '../src/ko.ts';

const src = join(import.meta.dirname, '../src');
const HANGUL = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;

test('N-04 화면 문구는 사전과 api.ts에만 있다', () => {
  const found = globSync('**/*.{ts,tsx}', { cwd: src })
    .filter((file) => !['ko.ts', 'en.ts', 'ja.ts', 'api.ts'].includes(basename(file)))
    .flatMap((file) =>
      readFileSync(join(src, file), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ''))
        .split('\n')
        .map((line, i) => [`${file}:${i + 1}`, line.replace(/\/\/.*/, '')])
        .filter(([, line]) => HANGUL.test(line))
        .map(([place, line]) => `${place} ${line.trim()}`),
    );
  assert.deepEqual(found, []);
});

test('BR-22 FR-05 한국어 상태와 반복의 이름', () => {
  assert.deepEqual(ko.status, { overdue: '지연', inProgress: '진행중', notStarted: '미시작', incomplete: '미완료', done: '완료' });
  assert.deepEqual(ko.recurrence, { none: '반복 없음', daily: '매일', weekly: '매주', monthly: '매월', yearly: '매년' });
});

test('N-04 변수가 들어가는 한국어 문구', () => {
  const { calendar, list, schedule, my, share, admin } = ko;
  assert.equal(ko.filterName(false), '필터');
  assert.equal(ko.filterName(true), '필터 (적용 중)');
  assert.equal(calendar.more(2), '+2건');
  assert.equal(calendar.moved('정기 보고', 1), "'정기 보고'의 모든 회차를 하루 뒤로 옮겼습니다.");
  assert.equal(calendar.moved('정기 보고', -3), "'정기 보고'의 모든 회차를 3일 앞으로 옮겼습니다.");
  assert.equal(
    calendar.movedAway('monthly', 1, 31, '2월 3일', '3월 31일'),
    '매월 31일 일정이 되어 2월 3일에는 나타나지 않습니다. 다음 회차는 3월 31일입니다.',
  );
  assert.equal(calendar.movedAway('yearly', 2, 29, '3월 1일', null), '매년 2월 29일 일정이 되어 3월 1일에는 나타나지 않습니다.');
  assert.equal(list.markDone('보고'), '보고 완료');
  assert.equal(schedule.askDelete('정기 보고'), "'정기 보고'를 삭제할까요?");
  assert.equal(schedule.askDelete('제안서 작성'), "'제안서 작성'을 삭제할까요?");
  assert.equal(schedule.recurrenceWarning('보고'), "'보고'의 완료 기록이 모두 초기화되며 되돌릴 수 없습니다.");
  assert.equal(my.askDelete('업무'), "'업무' 카테고리를 삭제할까요?");
  assert.equal(my.sharedWith('업무', '서준, 지우'), "'업무'는 서준, 지우에게 공유 중입니다. 삭제하면 공유 대상에서 빠집니다.");
  assert.equal(my.endsShare('지우 (jiu@example.com)', '지우'), '삭제하면 지우 (jiu@example.com)와의 공유가 종료됩니다.');
  assert.equal(my.scheduleCount(1), '일정 1건이 있습니다.');
  assert.equal(my.defaultSharedWith('서준'), "'기본'은 서준에게 공유 중입니다. 옮긴 일정도 공유됩니다.");
  assert.equal(my.deleteSchedules(3), '일정 3건도 함께 삭제하기');
  assert.equal(share.reason('함께 일정 조율'), '이유: 함께 일정 조율');
  assert.equal(share.categories('업무, 개인'), '카테고리: 업무, 개인');
  assert.equal(share.reasonCount(12), '12/200자');
  assert.equal(share.askStop('서준', '서준'), '서준과의 공유를 중지할까요?');
  assert.equal(share.stopWarning('서준'), '서준에게 내 일정이 보이지 않게 됩니다. 다시 공유하려면 새 요청을 받아 승인해야 합니다.');
  assert.equal(share.askUnsubscribe('지민'), '지민의 일정 구독을 해제할까요?');
  assert.equal(share.unsubscribeWarning('지민'), '목록과 캘린더에서 지민의 일정이 사라집니다. 다시 보려면 새로 요청해 승인받아야 합니다.');
  assert.deepEqual([admin.users(9), admin.schedules(2.5), admin.schedulesTarget(3)], ['9명', '2.5개', '3개 이상']);
});
