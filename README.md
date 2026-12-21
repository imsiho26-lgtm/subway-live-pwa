# 수도권 지하철 도착 (PWA)

수도권 전철 실시간 도착 정보와 지도 위 꼬마 열차를 보여 주는 설치형 웹 앱입니다.
Vercel에 올리면 정적 PWA(`index.html`, `manifest.webmanifest`, `sw.js`, 아이콘)와
서울 열린데이터광장을 호출하는 서버리스 API(`api/arrivals.js`, `api/trains.js`)가 함께 동작합니다.

## 파일 구성

- `index.html` — 앱 본체 (M1 버전)
- `manifest.webmanifest` — PWA 매니페스트 (앱 이름, 아이콘, 테마 색)
- `sw.js` — 정적 파일 캐시용 서비스 워커 (`api/` 요청은 네트워크로 직행)
- `icon.svg`, `icon-192.png`, `icon-512.png` — 앱 아이콘
- `api/arrivals.js` — `GET /api/arrivals?station=대곡` 실시간 도착 정보
- `api/trains.js` — `GET /api/trains?stations=대곡,정발산` 지도 위 열차용 도착 정보
- `lib/seoul.js` — 서울 열린데이터광장 호출·정규화·캐시(90초, 장애 시 최대 30분 스테일 폴백) 공용 코드
- `vercel.json` — Vercel 헤더 설정

## Vercel 배포와 `SEOUL_SUBWAY_KEY`

1. Vercel에서 이 저장소를 Import 합니다. 프레임워크 프리셋은 **Other**, 루트 디렉터리는 저장소 루트(`/`)로 두면 됩니다.
2. 프로젝트 **Settings → Environment Variables** 에
   `SEOUL_SUBWAY_KEY` 를 추가합니다.
   - 값: [서울 열린데이터광장](https://data.seoul.go.kr) 에서 무료로 발급받은 인증키
   - 환경: Production(및 Preview)
3. 저장 후 **Redeploy** 합니다.

`SEOUL_SUBWAY_KEY` 를 설정하지 않으면 코드가 공개 테스트용 `sample` 키로 동작합니다.
`sample` 키는 **`서울` 역 등 일부 역의 데이터만** 조회할 수 있어서, 기본 화면인 **대곡역** 등 다른 역은
"sample 키로는 '서울' 역 등 일부 역만 조회돼요" 안내가 나옵니다.
모든 역의 실시간 도착과 꼬마 열차를 보려면 반드시 본인 인증키를 환경변수에 넣어 주세요.

## 로컬 확인

```bash
# Vercel CLI 사용 시
vercel dev
```

또는 Vercel에 배포한 뒤 `https://<프로젝트>.vercel.app/api/arrivals?station=서울` 로 응답을 확인할 수 있습니다.
