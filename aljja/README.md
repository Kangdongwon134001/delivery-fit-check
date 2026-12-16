# 알짜 배송 일자리

공고 검색 구조와 운영 점검은 [운영 메모](OPERATIONS.md)를 참고하세요.

알짜는 배송 관련 채용 공고를 둘러보고 찜하거나 비교함에 담아 보수와 본인 부담 비용을 확인하는 웹 앱입니다.

## 실행

GitHub Pages에 공개된 [알짜](https://kangdongwon134001.github.io/delivery-fit-check/aljja/)를 열거나 이 폴더를 정적 웹 서버로 제공하세요. 앱 설치와 오프라인 사용은 HTTPS 또는 localhost에서 서비스 워커가 활성화된 뒤 지원 브라우저에서 사용할 수 있습니다.

## 사용 흐름

**공고 둘러보기**에서 검색하거나 종류별로 공고를 고릅니다. 상세 화면에서 원문을 열고 찜하거나 비교함에 담을 수 있습니다. **비교함**에서 누락된 보수·근무·비용을 확인하면 월 잔액과 시간당 잔액을 비교합니다. 첫 공고의 시간당 잔액에 맞추려면 두 번째 공고에 필요한 보수도 표시합니다. 비용이 같은 경우 B에서 같은 비용을 선택할 수 있습니다. 찜과 비교 조건은 이 기기에 저장되고 공고 본문은 저장하지 않습니다.

실제 공고 목록에서는 **A에 담기** 또는 **B에 담기**로 조건을 가져올 수 있습니다. 비교 화면의 **월 유류비 계산기**에서 주행거리, 연비, 단가를 입력하고 계산값을 월 유류비에 반영하세요. 오피넷 조회를 설정한 서버에서는 전국 평균 단가를 선택할 수 있습니다.

GitHub Pages의 **게시된 평균가 불러오기**는 한국석유공사 오피넷에서 조회한 공시일 기준 자료를 사용합니다. 게시 자료는 자동 갱신되지 않으며 날짜를 확인해야 합니다. 실시간 조회는 인증키가 설정된 서버에서 사용할 수 있습니다.

**가상 예시 보기**로 기능을 시험할 수 있습니다. 조사값이 적용된 기록에는 가정 표시를 유지합니다.

## 한 공고 분석

1. **사용 안내 → 직접 분석 시작**을 누르고 공고 문구를 붙여 넣습니다. 예시도 선택할 수 있습니다.
2. **조건 확인하기**를 눌러 원문 후보와 지급 방식, 단가, 물량, 근무일, 시간을 확인합니다.
3. 월 유류비, 차량비, 기타 비용을 입력합니다. 직접 부담하지 않는다고 확인한 항목만 체크합니다.
4. 결과에서 예상 잔액과 확인 질문을 살펴봅니다. 필요하면 기록 이름을 적고 저장합니다.
5. **저장한 기록**에서 다시 열거나 삭제할 수 있습니다.

## 실제 공고 조회

첫 화면은 나라일터의 공개 채용 검색 화면에서 기사·집배 직무를 정기 검색한 링크를 표시합니다. 검색은 GitHub Actions의 `update-public-notices.yml`에서 매일 두 번 실행합니다. 공고 본문은 저장하지 않습니다. 목록에는 검색 기준 시각과 마감일이 표시되며, 실제 접수 일정과 보수는 원문에서 확인합니다. GitHub Pages는 검색 프로그램을 직접 실행할 수 없어 공개된 검색 결과를 불러옵니다. 민간 공고는 사람인·잡코리아·고용24 검색 링크를 이용할 수 있습니다.

검색 프로그램은 `python search-public-notices.py`로 실행합니다. [나라일터 채용 검색](https://www.gojobs.go.kr/apmList.do)의 공개 검색 양식과 robots.txt를 확인하며, 결과에는 제목·기관·게시일·마감일·원문 링크만 남깁니다. 검색 실패 시 이전 목록을 유지합니다. 운영·모니터링과 합격자 발표 공고는 제외합니다. 검색 대상과 페이지 수는 스크립트에서 조정할 수 있습니다.

Windows에서 `./start-aljja.ps1` 또는 `python work24-server.py`를 실행하면 인증키 없이도 로컬 앱을 열 수 있습니다. 로컬 앱에서는 검색어를 입력한 뒤 **나라일터에서 찾기**를 눌러 공개 검색을 실행합니다. 한 번에 첫 검색 페이지를 조회하고 같은 검색어는 10분 동안 캐시합니다. GitHub Pages에서는 서버 검색 버튼이 표시되지 않으며 공개된 정기 검색 결과만 불러옵니다. 실시간 검색을 Pages와 함께 쓰려면 별도의 HTTPS 서버가 필요합니다.

고용24는 기사 공고 검색에 더 적합하지만 승인된 이용기관의 인증키가 필요합니다. 상용직과 일용직을 나누어 조회할 수 있습니다. 오피넷 전국 평균 유가도 인증키가 필요합니다. 인증 서버가 없는 GitHub Pages에서는 고용24 조회와 유가 자동 조회가 비활성화되고, 공개 채용 조회와 수동 유류비 계산은 계속 사용할 수 있습니다.

1. 고용24의 [API 신청 안내](https://www.work24.go.kr/cm/e/a/0110/selectOpenApiIntro.do)와 오피넷의 [API 신청 안내](https://www.opinet.co.kr/user/custapi/custApiInfo.do)를 확인합니다. 고용24는 기업회원 승인과 이용 범위 확인이 필요합니다.
2. 이 폴더에서 PowerShell을 열고 발급받은 키를 환경변수로 설정합니다. 필요한 키만 설정해도 됩니다. 키를 코드나 GitHub에 넣지 마세요.

```powershell
$secret = Read-Host "승인된 고용24 인증키" -AsSecureString
$env:WORK24_AUTH_KEY = [System.Net.NetworkCredential]::new("", $secret).Password
$secret = Read-Host "오피넷 인증키" -AsSecureString
$env:OPINET_API_KEY = [System.Net.NetworkCredential]::new("", $secret).Password
python work24-server.py
```

3. 표시된 `http://127.0.0.1:8765/`에서 **실제 공고 → 고용24** 또는 **공고 비교 → 월 유류비 계산기**를 이용합니다. 종료 후 `Remove-Item Env:WORK24_AUTH_KEY, Env:OPINET_API_KEY`로 환경변수를 지웁니다.

Windows에서 해당 사용자 계정의 `%LOCALAPPDATA%\Aljja\opinet-key.dpapi`에 오피넷 키를 보관했다면 이 폴더에서 `./start-aljja.ps1`로 실행할 수 있습니다. Windows DPAPI로 보호된 키를 실행 중에만 읽습니다. `./start-aljja.ps1 -RefreshFuelSnapshot`은 키 없이 공개할 수 있는 가격과 공시일만 `fuel-prices.json`에 갱신합니다. 갱신 파일을 Pages에 다시 배포해야 공개 자료가 바뀝니다.

서버는 키를 요청에만 사용하고 브라우저에는 전달하지 않습니다. 공고는 60초, 유가는 30분 동안 서버 메모리에 캐시합니다. 공식 [채용정보 API 명세](https://www.work24.go.kr/cm/e/a/0110/selectOpenApiSvcInfo.do?fullApiSvcId=000000000000000000000000000000), [공공데이터 이용허락범위](https://www.data.go.kr/data/3038225/openapi.do), [오피넷 평균가 명세](https://www.opinet.co.kr/user/custapi/openApiInfoDtl.do?apiId=4)를 확인하세요. 고용24 공공데이터는 비영리·변경금지 조건이 안내되어 있어 상업화 전 별도 이용 권한을 확인해야 합니다.

### GitHub Pages에서 인증 API 사용

HTTPS 서버를 별도로 운영할 권한과 키가 있다면 이 폴더의 `Dockerfile` 또는 `python work24-server.py`로 API 서버를 배포할 수 있습니다. 서버 환경변수에 `WORK24_AUTH_KEY`, `OPINET_API_KEY` 중 발급받은 키를 설정합니다. `ALJJA_ALLOWED_ORIGIN`에는 `https://kangdongwon134001.github.io`처럼 Pages의 출처만, `ALJJA_PUBLIC_HOST`에는 HTTPS API 서버의 호스트명만 입력합니다. 호스팅 환경의 `PORT`도 사용합니다. `/healthz`는 상태 확인 경로입니다.

서버가 준비되면 `runtime-config.js`의 `ALJJA_API_BASE`에 API 서버의 HTTPS 주소를 넣습니다. 나라일터 검색에는 `ALJJA_PUBLIC_SEARCH_ENABLED`를, 키를 설정한 서비스에는 `ALJJA_WORK24_ENABLED`, `ALJJA_OPINET_ENABLED`를 `true`로 바꿔 Pages에 배포합니다. 키는 이 파일에 넣지 않습니다. 서버는 지정 출처만 허용하고 외부 호출량과 동시 요청을 제한합니다. 출처 제한은 인증 수단이 아니므로 공개 운영 시 별도의 인증, 지속적인 호출량 모니터링과 제공기관 이용 조건 검토가 필요합니다.

## 누락 조건 조사

공고 조건이 빠지면 택배차주·배달대행·퀵서비스의 2025년 조사 평균을 표시합니다. 출처는 국토교통부·한국교통연구원의 [2025 생활물류 서비스 보고서](https://www.koti.re.kr/user/bbs/pBookView.do?bbs_no=74696) 24·27·55~58·70~71쪽입니다. 조사 수입은 비용 차감 전 금액이며 개별 공고의 급여나 건당 단가로 자동 입력하지 않습니다.

출처 사이트는 공공누리 제4유형을 안내합니다. 교육용 MVP 이후 상업화할 때는 데이터 이용 조건과 별도 허가 필요 여부를 확인해야 합니다.

빈 근무일과 시간은 사용자가 확인 대화상자에서 선택하면 시나리오 가정으로 적용합니다. 월 근무일은 정수로 반올림하고 결과와 저장 기록에 가정을 표시합니다. 이미 입력된 값은 덮어쓰지 않습니다. 고용24 검색 링크는 직무별 검색어를 사용합니다. 승인 키가 설정된 로컬 서버에서는 유사 공고도 조회하며, GitHub Pages에서는 실시간 고용24 API 조회를 제공하지 않습니다.

## 저장과 계산

- 직접 입력한 공고 원문은 브라우저 메모리에서 처리하며 서버로 전송하거나 저장하지 않습니다. 실제 공고 조회 시 선택한 API에 조회 요청을 보냅니다.
- 저장 버튼을 누르면 기록 이름, 입력 조건과 날짜가 해당 브라우저의 로컬 저장 공간에 남습니다. 다른 기기와 동기화하지 않습니다.
- 조건 확인 뒤 작성 중인 값은 현재 브라우저 세션에 임시 보관합니다. 원문은 임시 보관과 기록 저장에 포함하지 않습니다.
- 조건 후보는 브라우저 안의 규칙으로 추출합니다. 별도의 생성형 AI API는 호출하지 않습니다.
- 필요한 조건이나 비용이 빠지면 잔액 계산을 보류합니다. 결과는 입력 조건에 따른 세금 전 추정치입니다.

## 배포 파일

index.html, styles.css, app.js, jobs.js, research.js, compare.js, runtime-config.js, manifest.webmanifest, sw.js, public-notices.json과 아이콘 파일을 같은 폴더에 배치합니다. GitHub Pages에서는 별도 빌드 없이 실행됩니다. 화면 소스를 수정한 뒤에는 `python build-market.py`로 jobs.js와 styles.css를 다시 만듭니다. 편집할 원본은 jobs-core.js, market.js, styles-core.css, market.css입니다. make-icons.py는 아이콘을 다시 만들 때 사용하는 개발용 파일입니다.

