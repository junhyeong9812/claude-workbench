const FIRST = [..."ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"];
const MIDDLE = "ㅏ ㅐ ㅑ ㅒ ㅓ ㅔ ㅕ ㅖ ㅗ ㅗㅏ ㅗㅐ ㅗㅣ ㅛ ㅜ ㅜㅓ ㅜㅔ ㅜㅣ ㅠ ㅡ ㅡㅣ ㅣ".split(" ");
const LAST = ["", ..."ㄱ ㄲ ㄱㅅ ㄴ ㄴㅈ ㄴㅎ ㄷ ㄹ ㄹㄱ ㄹㅁ ㄹㅂ ㄹㅅ ㄹㅌ ㄹㅍ ㄹㅎ ㅁ ㅂ ㅂㅅ ㅅ ㅆ ㅇ ㅈ ㅊ ㅋ ㅌ ㅍ ㅎ".split(" ")];

/**
 * 글을 치는 차례의 낱자로 푼다. 빈칸과 대소문자는 가리지 않는다.
 * 이렇게 풀어 견주면 치는 중인 글자도 맞는다: "여우"를 치는 동안의 "영"은 ㅇㅕㅇ이라 ㅇㅕㅇㅜ의 앞부분이다.
 */
export const strokes = (text: string): string =>
  text.normalize("NFC").toLowerCase().replace(/\s/g, "").replace(/[가-힣]/g, (c) => {
    const n = c.charCodeAt(0) - 0xac00;
    return FIRST[Math.floor(n / 588)] + MIDDLE[Math.floor((n % 588) / 28)] + LAST[n % 28];
  });
