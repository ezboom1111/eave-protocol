# Eave Protocol (V4.1) — 원금은 국채에, 이자만 집값 기준선에 거는 주거 연동 저축

> **Busan Blockchain Hackathon 2026 · Track 2 (Solana Venture)**  
> Directly addressing **Solana Foundation RFS #1 (Onchain Housing Futures, Matty Taylor, Nov 2026)** — solving liquidation risk, one-sided skew deadlock, and oracle-latency arbitrage in one principal-preserving yield-sharing architecture.

---

## 1. 한 줄 요약 (One-Line Thesis)

**원금은 토큰화 국채에 두고, 발생하는 이자만 도시 주택가격 기준선(`K*`)에 따라 1:1로 나누며, 기준선은 공모주 밴드처럼 마감 때 시장이 정하는 청산 없는 주택지수 저축 프로토콜.**

- **왜 기존 주택 파생은 다 망했나?**
  - `Parcl` (Solana): 10배 레버리지·청산·펀딩비 구조 → TVL `$185.59M → $6,197` (**-99.9967%**, DefiLlama 2026.12).
  - `MacroShares (UMM/DMM, 2009)`: 고정 짝 트랜치의 한쪽 쏠림 데드락 → 출시 **6개월 만에 청산**.
  - `CME Case-Shiller Futures`: 증거금·베이시스·유동성 고갈 → 미결제약정 수십 계약 수준.
  - `Kalshi Housing`: 계약별 `$0 / $1` 전액 손실 이진 베팅 + 도시당 거래액 `$6K~$18K` 초저유동성.
- **Eave V4.1의 3대 구조 해답**:
  1. **원금이 아닌 이자만 공유** (`Call + Carry = 2 × r_net`, 발행사 방향 리스크 정확히 `0원`).
  2. **공모가 밴드식 기준선 단일가 마감** (`+0% ~ +4%` 밴드 안에서 최대 매칭 기준선 `K*` 확정 → 남는 쪽은 공모주처럼 비례 배정·즉시 환불 → 만기별 `K*` 연결 = **온체인 주택 선도곡선**).
  3. **Token-2022 `DefaultAccountState::Frozen` + `PausableConfig` (`O(1)`, ~1,683 CU)**로 관측월 시작 전 민트 전체 전송을 단일 트랜잭션으로 일시정지 → 느린 실거래가지수 선행 정보거래 봇 차단.

---

## 2. V4.1 상품 규칙 한 장 (Locked Specification)

1. **회차 & 기초자산**: 도시 단일 회차(데모: 부산 해운대구 아파트 실거래가격지수, 데모 값), 1년 만기, 정산은 **최초 확정 공표치 불변 스냅샷(First Confirmed Official Print Only — 후속 소급 수정 미반영)**.
2. **모집 전 공시**: 기준선 밴드(예: 예상 `+2.0%` 중심 `±2.0%p`, 즉 `+0.0% ~ +4.0%`), 정산 밴드 `B = ±10%`(한쪽 이자 0원 확률 약 `4.8%`), 프로토콜 수수료 = **발생 이자의 10%**, 최소 모집 규모.
3. **청약 규칙**: 방향(`오름` / `내림`)과 금액, 그리고 선택 토글(*"기준선이 X%를 넘으면/밑돌면 내 신청 자동 취소 · 전액 환불"*). **모집 중 철회 금지**.
4. **마감 & 안분 배정**: 밴드 안에서 1:1 매칭 금액이 최대인 기준선 `K*` 확정(동률 시 밴드 중앙 우선). 초과 측 신청액은 비례 배정하고 나머지는 즉시 환불. 작은 쪽이 최소 규모 미만이면 회차 취소 및 전액 환불.
5. **보존 정산 공식** (순이자율 $r_{\text{net}} = \max(0, r_{\text{gross}} \times 0.90)$, 예: 국채 `3.75%` → 순 `3.375%`):
   $$r_{\text{UP}}(R) = r_{\text{net}} \cdot \left(1 + \operatorname{clip}\!\left(\frac{R - K^*}{10\%},\,-1,\,1\right)\right), \qquad r_{\text{DOWN}}(R) = r_{\text{net}} \cdot \left(1 - \operatorname{clip}\!\left(\frac{R - K^*}{10\%},\,-1,\,1\right)\right)$$
   - 모든 $R, K^*$에서 $r_{\text{UP}} + r_{\text{DOWN}} = 2 r_{\text{net}}$ (총지급 오차 `0`, 이자 바닥 `0`).
   - *고지*: 만기에 원금을 돌려받는 구조이며 담보 국채·발행사 신용위험이 존재합니다(예금자보호 대상 아님 · 만기 전 중도상환 시 원금 손실 가능). 기대수익률은 국채 대비 이자의 10%만큼 낮을 수 있습니다(집값 연동 비용).
6. **일정**: 모집(2주) → 국채 운용 → **관측월 개시 전 `PausableConfig::Pause` 일시정지** → 최초 확정치 게시 → 이의제기 7일 → **`Resume` 재개** → 소각 및 정산.
7. **규제·관할 경계 (하지 않는 것 목록)**:
   - **솔라나 글로벌 레일**: **비미국·비한국 KYC 허용목록 지갑 전용**(`DefaultAccountState::Frozen` → KYC 통과 지갑만 해동). 미국인·한국 거주자·AMM DEX 제외.
   - **한국 사업화 경로 (2027~)**: 한국에는 퍼블릭 블록체인을 올리지 않고 **DB증권 원금지급형 DLB**로 발행하며, Eave는 솔라나에서 형성된 기준선 데이터와 화이트라벨 화면·정산 SW를 B2B 공급.

---

## 3. Solana Devnet 8단계 검증 스크립트 (Native Token-2022)

> **투명성 고지**: 해커톤 데모는 커스텀 온체인 Rust/Anchor 프로그램 없이 `@solana/spl-token` (`v0.4.15`) 네이티브 **Token-2022** 확장과 Memo Program, 운영자 서명 정산으로 8단계 상태 전이와 실패 TX 2종을 검증합니다. 메인넷 전환 전 감사받은 Anchor PDA 볼트 + Squads v4 멀티시그 + `sRFC 37 Token ACL`로 교체합니다.

1. 모의 담보 민트 `tUSDY` 생성 및 KYC 지갑 2곳(`UP` 40,000 / `DOWN` 30,000) + 국채이자 준비금(`2,250`) 세팅.
2. `eaveUP`, `eaveDOWN` Token-2022 민트 생성 (`DefaultAccountState::Frozen` + `PausableConfig`, `PermissionedBurn` 미사용).
3. KYC 지갑 해동 + **비KYC 지갑 발행 시도 → 온체인 실패 TX 기록 (`0x11 Account is frozen`)**.
4. 청약 예치 (`UP 40,000` · `DOWN 30,000` + 취소 조건 메모).
5. 기준선 확정(`K* = +2.3%`, `B = ±10%`) · 1:1 매칭(`30,000`씩) · 지분 발행 · 초과분 `10,000` 즉시 환불 + 입력 SHA-256 해시 기록.
6. 관측월 개시 전 **단일 트랜잭션 `O(1)` 일시정지 (`PausableConfig::Pause`, ~1,683 CU)** + **KYC 지갑 간 전송 시도 → 온체인 실패 TX 기록 (`0x43 Paused on this mint`)**.
7. 실거래가격지수 최초 확정치 메모 게시 (`R = +5.1%`, 이의제기 7일).
8. **`PausableConfig::Resume` 재개** → 지분 소각 → 보존 오차 0 정산 (`UP 31,296 [연 4.32%]` + `DOWN 30,729 [연 2.43%]` + `수수료 225 [이자의 10%]` = `62,250 tUSDY`).

---

## 4. 로컬 실행 및 Devnet 검증 방법

```bash
npm install
npm run dev           # http://localhost:3000

# Solana Devnet 8단계 실전 TX 실행
npm run devnet:init   # 4개 데브넷 테스트 지갑 생성 (.devnet-wallets.json, gitignored)
# https://faucet.solana.com/ 에서 operator 주소로 0.05+ Devnet SOL 수령 후:
npm run devnet:run    # 실제 Devnet TX 생성 및 src/lib/devnet-proofs.json 자동 갱신
```

## License

MIT
