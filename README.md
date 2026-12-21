# 자동 회의록 (PWA)

휴대폰 녹음 파일을 올리면 한국어로 받아쓰고 참석자(화자)를 나눈 뒤, 날짜·시간이 표기된 회의록을 자동으로 만들어 주는 웹앱입니다. 노트북과 휴대폰 브라우저에서 모두 쓰고, 휴대폰에서는 홈 화면에 앱처럼 설치할 수 있습니다.

## 흐름
1. 녹음 파일 업로드 → 회의 시작 시각은 파일 이름(예: `음성 261221_143005.m4a`)이나 파일 저장 시각에서 자동으로 채움
2. AssemblyAI가 한국어 받아쓰기 + 화자 구분(A, B, C…)
3. 화자별 대표 발언을 보고 이름 지정
4. Claude(기본 Opus 5.5)가 회의록 작성: 일시, 참석자, 요약, 안건별 논의(발언자·시각), 결정사항, 할 일(담당자·기한), 미결 사항
5. 복사, Word(.docx), 텍스트(.md), 인쇄·PDF로 내보내기. 대화록은 .txt로 저장

## 필요한 것
- AssemblyAI API 키: https://www.assemblyai.com/dashboard/signup
- Claude API 키: https://console.anthropic.com/settings/keys
- 키와 회의 기록은 그 기기의 브라우저(IndexedDB)에만 저장됩니다. 서버가 없습니다.

## 개발
```bash
npm install
npm run dev      # 개발 서버
npm run build    # dist/ 에 배포용 정적 파일 생성
```
`dist/` 폴더를 아무 정적 호스팅(GitHub Pages, Netlify 등)에 올리면 됩니다. PWA 설치와 녹음 파일 처리에는 https 주소가 필요합니다.
