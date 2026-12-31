import assert from 'node:assert/strict';
import { test } from 'node:test';
import { particle } from '../src/ko.ts';
import { categoryText, nameOf } from '../src/labels.ts';

test('BR-18 categoryText는 한국어에서 저장된 이름 그대로이다', () => {
  assert.equal(categoryText('기본'), '기본');
  assert.equal(categoryText('업무'), '업무');
});

const jimin = { displayName: '지민', email: 'jimin@example.com' };
const otherJimin = { displayName: '지민', email: 'jimin2@example.com' };
const seojun = { displayName: '서준', email: 'seojun@example.com' };

test('FR-10 nameOf는 표시 이름이 같고 이메일이 다른 사람이 보일 때만 이메일을 붙인다', () => {
  assert.equal(nameOf(jimin, []), '지민');
  assert.equal(nameOf(jimin, [seojun]), '지민');
  // 자기 자신은 같은 이름의 다른 사람이 아니다. 두 번 들어 있어도 그렇다
  assert.equal(nameOf(jimin, [jimin, { ...jimin }, seojun]), '지민');
  assert.equal(nameOf(jimin, [jimin, otherJimin]), '지민 (jimin@example.com)');
  assert.equal(nameOf(otherJimin, [jimin, otherJimin]), '지민 (jimin2@example.com)');
  assert.equal(nameOf(seojun, [jimin, otherJimin, seojun]), '서준');
});

const particles = [
  ['정기 보고', '을', '를', '를'],
  ['제안서 작성', '을', '를', '을'],
  ['서준', '과', '와', '과'],
  ['지우', '과', '와', '와'],
  ['업무', '은', '는', '는'],
  ['개인', '은', '는', '은'],
  ['가', '을', '를', '를'],
  ['힣', '을', '를', '을'],
  ['team', '을', '를', '을(를)'],
  ['2027', '은', '는', '은(는)'],
  ['회의!', '과', '와', '과(와)'],
  // 이메일이 붙은 이름은 표시 이름으로 고른다
  ['서준 (seojun@example.com)', '과', '와', '과'],
  ['지우 (jiu@example.com)', '과', '와', '와'],
] as const;

test('FR-12 particle은 마지막 글자의 받침으로 조사만 돌려준다', () => {
  for (const [word, withFinal, withoutFinal, expected] of particles) {
    assert.equal(particle(word, withFinal, withoutFinal), expected, word);
  }
});
