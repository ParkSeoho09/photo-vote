# 사진 투표

사진을 **1명 / 2~5명 / 6명 이상 / 기타(사람 없음)** 카테고리로 나눠 보여주고, 개수 제한 없이 골라 제출하면 모두의 투표로 정한 **1위~30위**를 보여주는 사이트입니다.

- 투표는 서버(Cloudflare Workers)의 **D1 데이터베이스**에 저장됩니다.
- 순위는 서버에서 계산합니다. 표가 같으면 **번호가 앞인 사진**이 더 높은 순위이고, 같은 순위에 두 장이 오는 일은 없습니다.
- 한 번 제출할 때 같은 사진은 1표로만 셉니다. 여러 명이 동시에 투표해도 표가 사라지지 않도록 한 트랜잭션으로 저장합니다.

## 구조

```
src/worker.js        서버 (API, 순위 계산)
wrangler.jsonc       Cloudflare 설정 (정적 파일 + D1)
public/index.html    화면
public/app.js        카테고리, 선택, 제출, 순위 표시
public/style.css
public/photos.json   사진 목록과 카테고리
public/photos/       사진 (긴 변 1600px)
public/thumbs/       썸네일 (긴 변 520px)
```

## API

| 메서드 | 경로 | 설명 |
| --- | --- | --- |
| GET | `/api/photos` | 사진 목록 |
| POST | `/api/vote` | `{"ids":[1,5,40]}` 투표, 갱신된 TOP 30 반환 |
| GET | `/api/ranking` | 현재 TOP 30 |

## 로컬 실행

```
npm install
npm run dev
```

`http://localhost:8787` 에서 열립니다.

## 배포

Cloudflare 대시보드 → Workers & Pages → Create → Import a repository → 이 저장소를 고르면 됩니다.
D1 데이터베이스(`photo-vote-db`)는 처음 배포할 때 자동으로 만들어지고, 표는 첫 요청 때 생성됩니다.
