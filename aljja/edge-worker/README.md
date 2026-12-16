# 검색 서버 구성

GitHub Pages는 화면을 제공하고 [검색 서버](https://aljja-delivery-live.chalky-hill-8230.chatgpt.site/)는 검색 요청을 처리합니다. 서버는 나라일터의 공개 검색을 먼저 시도합니다. 연결 실패나 접근 제한이 있으면 GitHub Actions가 만든 색인에서 검색합니다. 응답의 `mode`는 `source` 또는 `index`이며 `checkedAt`에 자료 기준 시각이 들어갑니다.

2026년 12월 17일 공개 브라우저 점검에서는 서버의 나라일터 직접 연결이 실패했고, 색인 검색은 정상 작동했습니다. 원문 연결이 항상 성공한다고 가정하지 않습니다. 사이트의 검색 화면에 색인 기준 시각을 표시합니다.

## 빌드 및 시험

```sh
node build.mjs
node --test test.mjs
```

`dist/index.js`는 정적 화면 파일을 포함한 Worker ES 모듈입니다. `/api/status`와 `/api/public-notices?mode=latest`, `/api/public-notices?keyword=집배원`을 처리합니다. 사이트의 공개 검색 응답만 제공하며 인증키는 사용하지 않습니다. 검색 출처와 요청량 제한은 `index.js`에 있습니다. 제한은 Worker 인스턴스 단위여서 상용 운영 전 별도 모니터링과 지속적인 요청 제한이 필요합니다.

사람인과 고용24 API는 승인된 서버 환경변수를 설정한 경우에만 연결합니다. 신청 절차와 제한은 [API 신청 안내](../API-APPLICATION.md)를 확인하세요.

## 오피넷 유가 조회

검색 서버의 `/api/opinet/prices`는 `OPINET_API_KEY` 비밀 환경변수로 전국 평균가를 조회한다. 직접 조회가 실패하면 GitHub Actions가 6시간마다 갱신을 시도하는 게시 자료를 사용한다. 키는 응답과 저장소에 포함하지 않는다. 응답의 `mode`로 조회 자료와 게시 자료를 구분한다.
