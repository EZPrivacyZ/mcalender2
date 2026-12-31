// 화면 문구의 원본. en.ts와 ja.ts는 이 모양(Texts)을 따른다 (D-15)
export type DateParts = { year: number; month: number; day: number; weekday: number };

// 비밀번호 확인이 다를 때. 서버의 오류처럼 en.ts와 ja.ts의 오류 표로 번역한다
export const PASSWORD_MISMATCH = '비밀번호가 서로 다릅니다. 다시 입력하세요.';

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

// 마지막 글자의 받침으로 조사를 고른다. 한글이 아니면 '을(를)'처럼 둘 다 적는다. nameOf가 붙인 이메일은 빼고 본다
export function particle(word: string, withFinal: string, withoutFinal: string): string {
  const code = word.replace(/ \(.+@.+\)$/, '').slice(-1).charCodeAt(0) - 0xac00; // '가'
  if (code >= 0 && code <= 11171) return code % 28 > 0 ? withFinal : withoutFinal;
  return `${withFinal}(${withoutFinal})`;
}

const pad = (value: number) => String(value).padStart(2, '0');
const fullDate = ({ year, month, day, weekday }: DateParts) => `${year}년 ${month}월 ${day}일(${WEEKDAYS[weekday]})`;
const topic = (name: string) => `'${name}'${particle(name, '은', '는')}`;

export const ko = {
  languageName: '한국어',
  defaultCategory: '기본', // 서버에 저장된 이름과 같다 (BR-18)
  me: '나',
  category: '카테고리',
  period: '기간',
  user: '사용자',
  state: '상태',
  remove: '삭제',
  cancel: '취소',
  close: '닫기',
  noSchedules: '일정 없음',
  addSchedule: '일정 등록',
  noCategorySelected: '선택한 카테고리가 없습니다. 볼 카테고리를 고르세요.',
  filterName: (isFiltered: boolean): string => (isFiltered ? '필터 (적용 중)' : '필터'),
  status: { overdue: '지연', inProgress: '진행중', notStarted: '미시작', incomplete: '미완료', done: '완료' },
  recurrence: { none: '반복 없음', daily: '매일', weekly: '매주', monthly: '매월', yearly: '매년' },
  weekdays: WEEKDAYS,
  // year가 null이면 올해라서 적지 않는다
  date: {
    short: (year: number | null, { month, day, weekday }: DateParts) =>
      `${year === null ? '' : `${year}-`}${pad(month)}-${pad(day)}(${WEEKDAYS[weekday]})`,
    monthDay: (year: number | null, { month, day }: DateParts) => `${year === null ? '' : `${year}년 `}${month}월 ${day}일`,
    month: (year: number, month: number) => `${year}년 ${month}월`,
    column: ({ day, weekday }: DateParts) => `${day}(${WEEKDAYS[weekday]})`,
    full: fullDate,
    // 앞 날짜와 같은 연도와 달은 뒤 날짜에서 뺀다
    week: (from: DateParts, to: DateParts) => {
      const last = `${to.day}일(${WEEKDAYS[to.weekday]})`;
      const end = from.year !== to.year ? fullDate(to) : from.month !== to.month ? `${to.month}월 ${last}` : last;
      return `${fullDate(from)} ~ ${end}`;
    },
    times: (from: string, to: string) => `${from}~${to}`,
    range: (from: string, to: string) => `${from} ~ ${to}`,
    allDay: '종일',
    from: (time: string) => `${time}부터`,
    until: (time: string) => `${time}까지`,
    continues: '계속',
  },
  load: {
    loading: '불러오는 중입니다.',
    failed: '불러오지 못했습니다. 연결을 확인하고 다시 시도하세요.',
    retry: '다시 시도',
  },
  menu: { calendar: '캘린더', list: '목록', share: '공유', my: '마이페이지', admin: '관리자', logOut: '로그아웃' },
  settings: {
    title: '화면 설정',
    language: '언어 (Language)',
    theme: '테마',
    themes: { system: '시스템 설정', light: '밝게', dark: '어둡게' },
  },
  login: {
    logIn: '로그인',
    signUp: '회원가입',
    submitSignUp: '가입',
    signedUp: '가입했습니다. 로그인하세요.',
    loginLost: '로그인이 필요합니다. 다시 로그인하세요.',
    noAccount: '계정이 없으면',
    hasAccount: '이미 가입했으면',
    email: '이메일',
    displayName: '표시 이름 (20자까지, 공유 상대에게 보입니다)',
  },
  password: {
    label: '비밀번호',
    confirmation: '비밀번호 확인',
    current: '현재 비밀번호',
    new: '새 비밀번호',
    newConfirmation: '새 비밀번호 확인',
    reset: '비밀번호 재설정',
    changed: '비밀번호를 바꿨습니다.',
    ruleShort: '8~11자: 영문, 숫자, 특수문자를 모두 포함',
    ruleLong: '12~64자: 이 중 2종류 이상 포함',
    ruleForbidden: '공백과 한글은 쓸 수 없습니다',
  },
  calendar: {
    units: { month: '월', week: '주', day: '일' },
    previous: '이전',
    next: '다음',
    view: '보기',
    today: '오늘',
    topLabel: ['종일,', '여러날'],
    more: (count: number) => `+${count}건`,
    moreLabel: (count: number) => `+${count}건`,
    moveFailed: '옮기지 못해 원래 날짜로 되돌렸습니다. 연결을 확인하고 다시 시도하세요.',
    moved: (title: string, days: number) =>
      `'${title}'의 모든 회차를 ${Math.abs(days) === 1 ? '하루' : `${Math.abs(days)}일`} ${days > 0 ? '뒤로' : '앞으로'} 옮겼습니다.`,
    movedAway: (recurrence: 'monthly' | 'yearly', month: number, day: number, dropped: string, next: string | null) =>
      `${recurrence === 'yearly' ? `매년 ${month}월 ${day}일` : `매월 ${day}일`} 일정이 되어 ${dropped}에는 나타나지 않습니다.` +
      (next === null ? '' : ` 다음 회차는 ${next}입니다.`),
  },
  filter: { manage: '카테고리 관리' },
  list: {
    sort: '정렬',
    sorts: { start: '시작일시', owner: '사용자', category: '카테고리', status: '진행 상태' },
    reset: '초기화',
    periodFrom: '기간 시작일',
    periodTo: '기간 종료일',
    usersAndCategories: '사용자/카테고리',
    status: '진행 상태',
    done: '완료',
    title: '제목',
    noStatusSelected: '선택한 진행 상태가 없습니다. 볼 상태를 고르세요.',
    noMatch: '조건에 맞는 일정이 없습니다. 기간을 넓히거나 필터를 초기화하세요.',
    empty: '일정이 없습니다. [일정 등록]을 눌러 추가하세요.',
    periodIncomplete: '기간의 시작일과 종료일을 모두 입력하세요.',
    periodOutOfRange: '날짜를 1900년부터 2100년 사이로 고르세요.',
    periodReversed: '기간의 종료일을 시작일 이후로 고치세요.',
    markDone: (title: string) => `${title} 완료`,
  },
  schedule: {
    newTitle: '일정 등록',
    editTitle: '일정 수정',
    viewTitle: '일정 보기',
    owner: '소유자',
    recurrence: '반복',
    readOnly: '공유받은 일정은 보기만 할 수 있습니다.',
    thisOccurrence: '이 회차',
    markDone: '완료로 표시',
    markNotDone: '완료 취소',
    completionHint: '완료는 캘린더에서 회차별로 표시합니다.',
    allOccurrences: '수정과 삭제는 모든 회차에 적용됩니다.',
    title: '제목',
    start: '시작',
    startDate: '시작일',
    startTime: '시작 시간',
    end: '종료',
    endDate: '종료일',
    endTime: '종료 시간',
    firstOccurrence: '첫 회차의 날짜입니다. 바꾸면 모든 회차가 옮겨집니다.',
    allDayHint: '시간을 모두 비우면 종일 일정입니다.',
    save: '저장',
    askRecurrence: '반복 주기를 바꿀까요?',
    recurrenceWarning: (title: string) => `'${title}'의 완료 기록이 모두 초기화되며 되돌릴 수 없습니다.`,
    changeRecurrence: '주기 변경',
    askDelete: (title: string) => `'${title}'${particle(title, '을', '를')} 삭제할까요?`,
    deleteAllWarning: '완료한 회차를 포함해 모든 회차가 삭제되며 되돌릴 수 없습니다.',
    deleteWarning: '삭제한 일정은 되돌릴 수 없습니다.',
  },
  my: {
    categories: '카테고리',
    newCategory: '새 카테고리 이름 (20자까지)',
    add: '추가',
    cannotDelete: '삭제할 수 없음',
    askDelete: (name: string) => `'${name}' 카테고리를 삭제할까요?`,
    sharedWith: (name: string, people: string) => `${topic(name)} ${people}에게 공유 중입니다. 삭제하면 공유 대상에서 빠집니다.`,
    // 조사는 이메일을 덧붙인 글이 아니라 마지막 사람의 이름에 맞춘다
    endsShare: (people: string, lastName: string) => `삭제하면 ${people}${particle(lastName, '과', '와')}의 공유가 종료됩니다.`,
    scheduleCount: (count: number) => `일정 ${count}건이 있습니다.`,
    moveSchedules: "카테고리만 삭제하고 일정은 '기본'으로 옮기기",
    defaultSharedWith: (people: string) => `${topic('기본')} ${people}에게 공유 중입니다. 옮긴 일정도 공유됩니다.`,
    deleteSchedules: (count: number) => `일정 ${count}건도 함께 삭제하기`,
    deleteWarning: '삭제는 되돌릴 수 없습니다.',
  },
  share: {
    mine: '내 일정 보여 주기',
    others: '상대 일정 보기',
    received: '받은 요청',
    noReceived: '대기 중인 요청이 없습니다.',
    subscribers: '내가 공유 중인 상대',
    noSubscribers: '공유 중인 상대가 없습니다. 받은 요청을 승인하면 여기에 나옵니다.',
    sent: '보낸 요청',
    noSent: '보낸 요청이 없습니다.',
    owners: '내가 공유받는 상대',
    noOwners: '공유받는 일정이 없습니다. 요청이 승인되면 여기에 나옵니다.',
    status: { pending: '대기', approved: '승인', rejected: '거절' },
    reason: (reason: string) => `이유: ${reason}`,
    categories: (names: string) => `카테고리: ${names}`,
    chooseCategories: '공유할 카테고리',
    defaultHint: '카테고리를 지정하지 않은 일정도 공유됩니다.',
    futureHint: '이후 이 카테고리에 추가하는 일정도 공유됩니다.',
    fixedHint: '승인한 뒤에는 카테고리를 바꿀 수 없습니다.',
    approve: '승인',
    reject: '거절',
    request: '공유 요청',
    email: '상대 이메일',
    reasonLabel: '이유',
    reasonCount: (count: number) => `${count}/200자`,
    send: '요청 보내기',
    stop: '공유 중지',
    unsubscribe: '구독 해제',
    askStop: (name: string, displayName: string) => `${name}${particle(displayName, '과', '와')}의 공유를 중지할까요?`,
    stopWarning: (name: string) => `${name}에게 내 일정이 보이지 않게 됩니다. 다시 공유하려면 새 요청을 받아 승인해야 합니다.`,
    askUnsubscribe: (name: string) => `${name}의 일정 구독을 해제할까요?`,
    unsubscribeWarning: (name: string) => `목록과 캘린더에서 ${name}의 일정이 사라집니다. 다시 보려면 새로 요청해 승인받아야 합니다.`,
  },
  admin: {
    metric: '지표',
    current: '현재',
    target: '목표',
    userCount: '사용자 수',
    averageSchedules: '사용자당 평균 일정 수',
    users: (count: number) => `${count}명`,
    schedules: (count: number) => `${count}개`,
    schedulesTarget: (count: number) => `${count}개 이상`,
  },
};

export type Texts = typeof ko;
