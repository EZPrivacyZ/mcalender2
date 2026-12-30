// FR-01, PQ13, PQ15: 처음 걸린 문구 하나를 돌려주고, 문제가 없으면 undefined이다.
export function findPasswordProblem(password: string): string | undefined {
  const length = [...password].length;
  if (length < 8 || length > 64) return '비밀번호는 8~64자로 입력하세요.';
  // 공백을 뺀 ASCII 출력 문자
  if (!/^[!-~]+$/.test(password)) {
    return '영문, 숫자, 키보드 특수문자만 쓸 수 있습니다. 공백과 한글을 빼고 입력하세요.';
  }
  const kindCount = [/[A-Za-z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((kind) => kind.test(password)).length;
  if (length < 12) {
    return kindCount < 3 ? '8~11자 비밀번호에는 영문, 숫자, 특수문자를 모두 넣으세요.' : undefined;
  }
  return kindCount < 2 ? '영문, 숫자, 특수문자 중 2종류 이상을 넣으세요.' : undefined;
}
