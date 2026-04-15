> **Navigation**: [Index](00-index.md) | [Overview](01-overview.md) | [Runtime](02-runtime-orchestrator.md) | [Agents](03-agent-system.md) | [LLM](04-llm-backend.md) | [Database](05-database.md) | [API](06-api.md) | **Frontend** | [Ops](08-operations.md) | [Impl](09-implementation.md)

## 2D 오피스 엔진 통합

### 캐릭터 스프라이트 엔진 (pixel-agents-main 분석)

- **프로젝트 경로**: `D:\나만의회사\pixel-agents-main\pixel-agents-main`
- **원래 용도**: VS Code 익스텐션 (Claude Code 에이전트 시각화)
- **기존 엔진 기술 스택**: 순수 Canvas API (PixiJS/Phaser 미사용, 직접 픽셀 드로잉)
- **기존 엔진 언어**: TypeScript
- **주요 구조**:
  - `webview-ui/src/office/engine/` — 게임 루프, 렌더러, 캐릭터 상태머신
  - `webview-ui/src/office/sprites/` — 스프라이트 데이터, 캐싱
  - `webview-ui/src/office/layout/` — 타일맵, 가구, 경로찾기(BFS)
  - `webview-ui/src/office/colorize.ts` — HSV 팔레트 스왑
  - `public/assets/` — PNG 스프라이트 에셋 (캐릭터, 가구, 바닥, 벽)

### 재사용 범위

원칙: 렌더링 코드만 Canvas API → PixiJS로 재작성. 순수 로직/데이터 구조/에셋은 최대한 재사용.

| 기능 | 재사용 | 새로 구현 | 비고 |
|------|--------|----------|------|
| Canvas 렌더링 | - | PixiJS로 전면 재작성 | Canvas API → PixiJS 씬 그래프 전환 |
| 캐릭터 스프라이트 에셋 | **에셋 재사용** | 로더만 새로 | PNG 에셋 그대로, PixiJS 로더로 교체 |
| HSV 색상 변환 | **로직 그대로** | - | `colorize.ts` 순수 수학 연산 |
| 가구 카탈로그 시스템 | **구조 + 에셋** | - | manifest.json 포맷, 회전 그룹, 미러 변형 |
| 레이아웃 직렬화 포맷 | **구조 그대로** | - | OfficeLayout 타입 재사용 (아래 버전 마이그레이션 참조) |
| 캐릭터 이동/길찾기 | **로직 그대로** | 래퍼만 새로 | BFS 알고리즘 렌더러 무관 |
| 의자 할당 로직 | **로직 그대로** | - | 좌석 매핑, 점유 상태 순수 로직 |
| 상태별 애니메이션 | **상태머신 참고** | PixiJS 애니메이션으로 | IDLE/WALK/TYPE 상태 구조 참고 |
| 애니메이션 타이밍 상수 | **값 그대로** | - | 타이핑 0.3초, 걷기 0.15초, 방황 1~3초 |
| 에디터 모드 | **UX 패턴 참고** | PixiJS UI로 | 타일 페인팅, 가구 배치/삭제/회전 |
| 말풍선/이펙트 | **디자인 참고** | PixiJS로 새로 | PixiJS 파티클/필터로 구현 |
| 회의실 시스템 | - | 새로 구현 | 기존에 없음. 미팅 시 에이전트 회의실 이동 로직 신규 |

> **OfficeLayout 스키마 버전 마이그레이션 전략**:
> `OfficeLayout.version` 필드를 활용하여 레이아웃 파일의 하위/상위 호환성을 관리한다.
> - **마이그레이션 함수 체인**: `migrate_v1_to_v2()`, `migrate_v2_to_v3()` 등 순차 변환 함수를 정의하고, 서버 시작 시 로드된 레이아웃의 `version`이 현재 코드의 `CURRENT_LAYOUT_VERSION`보다 낮으면 자동으로 순차 마이그레이션을 적용한다.
> - **마이그레이션 적용 시점**: 서버 시작 시 `office-layout.json` 로드 직후, 메모리 캐싱 전에 수행. 마이그레이션 성공 시 파일을 새 버전으로 덮어쓴다.
> - **백업**: 마이그레이션 전 기존 파일을 `office-layout.v{N}.backup.json`으로 복사하여 롤백 가능하게 한다.
> - **마이그레이션 실패 처리**: 마이그레이션 함수에서 예외 발생 시:
>   1. 백업 파일(`office-layout.v{N}.backup.json`)에서 원본 복원
>   2. Pino 에러 로그: "Office layout migration failed from v{N} to v{N+1}: {error}"
>   3. 서버 시작을 차단하지 않고, 기존 버전 레이아웃으로 계속 구동 (기능 저하 모드)
>   4. `system:layout_migration_failed` 이벤트 발행 → 사용자에게 "레이아웃 업데이트가 실패했습니다" 알림
> - **필드 추가**: 새 필드는 기본값을 필수로 지정하여 기존 레이아웃이 새 스키마에서도 유효하게 유지한다 (하위 호환).

### 캔버스 렌더링 성능

| 항목 | 목표 | 비고 |
|------|------|------|
| FPS | 30fps 이상 (에이전트 12명 동시 렌더링) | PixiJS WebGL 렌더러 기본 성능 |
| 스프라이트시트 | 단일 텍스처 아틀라스로 통합 (드로우콜 최소화) | PixiJS Spritesheet 로더 사용 |
| 애니메이션 | requestAnimationFrame 기반 게임 루프 | pixel-agents-main 패턴 유지 |
| 메모리 | 텍스처 캐싱 + 미사용 텍스처 자동 해제 | PixiJS Assets 캐시 API |
| 오프스크린 최적화 | 뷰포트 밖 에이전트 업데이트 주기 감소 (1/4 빈도) | 가시 영역 판정 후 틱 스킵 |

- 에이전트 12명이 기본 상한 (좌석 수 기반) — 성능 문제 발생 시 좌석 추가를 제한
- WebSocket 이벤트 고빈도 구간 (`task:progress` 연속 발생): 프론트에서 **100ms 디바운스** 적용하여 렌더링 부하 방지

#### WebGL 렌더링 최적화 전략

**1. 드로우콜 최소화 (스프라이트시트 아틀라스)**

```
빌드 타임:
  texturepacker (또는 free-tex-packer-core)
    → 개별 PNG 스프라이트들을 단일 텍스처 아틀라스로 통합
    → 출력: characters.png (2048x2048) + characters.json (프레임 좌표)
    → 출력: furniture.png (2048x2048) + furniture.json

런타임:
  Assets.load("characters.json")
    → PixiJS가 단일 텍스처에서 프레임별로 잘라서 사용
    → 같은 텍스처를 공유하는 스프라이트는 1회 드로우콜로 배칭 렌더링
```

- **배칭 조건**: 같은 텍스처 + 같은 블렌드 모드 + 같은 셰이더 → 자동 배칭
- **목표**: 총 드로우콜 **10~15회** 이하
  - 내역: 바닥 타일 아틀라스 1회 + 벽/가구 아틀라스 1회 + 캐릭터 아틀라스 1회 (12명 배칭) + 이펙트/말풍선 ~2-3회 + UI 오버레이 ~2-3회 + 이름표 Text 배칭 ~2회 = 약 10~13회
  - 캐릭터 12명이 동일 텍스처 아틀라스를 공유하므로 1회 드로우콜로 배칭 렌더링됨
- 텍스처 아틀라스 최대 크기: 2048x2048 (모바일 호환) — 초과 시 2장으로 분리
- **앵커 포인트 일관성**: 모든 캐릭터 스프라이트 프레임은 동일한 앵커(pivot) 좌표를 사용해야 한다. 텍스처 팩커에서 `trimMode`를 사용할 경우, 트리밍으로 인해 프레임별 오프셋이 달라질 수 있으므로 PixiJS `Spritesheet` JSON의 `pivot` 또는 `anchor` 필드로 보정한다. 캐릭터 스프라이트의 기본 앵커는 `(0.5, 1.0)` (하단 중앙 — 발 위치 기준)으로 통일하여 타일 좌표와의 정렬을 보장한다.

**2. 오프스크린 에이전트 틱 스킵**

```typescript
// features/office/engine/VisibilityManager.ts
const viewportBounds = app.renderer.screen; // 현재 뷰포트 영역

function updateAgents(agents: AgentSprite[], frameCount: number) {
  for (const agent of agents) {
    const inViewport = viewportBounds.contains(agent.x, agent.y);

    if (inViewport) {
      agent.update();            // 매 프레임 업데이트 (애니메이션, 이동)
    } else if (frameCount % 4 === 0) {
      agent.updatePosition();    // 4프레임마다 위치만 업데이트 (애니메이션 스킵)
      agent.visible = false;     // PixiJS 렌더링 트리에서 제외
    }
  }
}
```

- 뷰포트 밖 에이전트: `visible = false`로 렌더링 트리 자체에서 제외 → GPU 부하 0
- 위치 업데이트는 1/4 빈도로 유지 (뷰포트에 진입할 때 자연스러운 위치 보장)

**3. 텍스처 메모리 관리**

```
에셋 로딩 시:
  Assets.load() → PixiJS 내부 캐시에 저장 (TexturePool)

에셋 해제 시 (씬 전환, 에이전트 삭제):
  Assets.unload("removed-agent-skin.json")
  → GPU 텍스처 메모리 즉시 해제

메모리 감시:
  PixiJS TextureGCSystem (기본 활성)
    → 60초 이상 미사용 텍스처 자동 GC
    → textureGCActive: true, textureGCMaxIdle: 60
```

- 에이전트 12명 기준 텍스처 메모리: ~20-30MB (2048x2048 아틀라스 2~3장)
- `app.renderer.textureGC.run()`: 수동 GC 트리거 (메모리 경고 시)

> **텍스처 GC 운용 가이드**:
> - **명시적 GC 호출 시점**: 에이전트 삭제/교체 시, 에셋 핫 리로드 후, 에디터 모드 ↔ 뷰어 모드 전환 시 반드시 `app.renderer.textureGC.run()` 을 호출하여 미사용 텍스처를 즉시 해제한다.
> - **최소 여유 메모리 임계값**: `performance.memory` API(Chrome 한정)를 통해 힙 사용률을 모니터링하고, `usedJSHeapSize / jsHeapSizeLimit > 0.85` (85% 초과) 시 수동 GC를 트리거한다. `performance.memory`를 지원하지 않는 브라우저에서는 TextureGCSystem의 자동 GC(`textureGCMaxIdle: 60`)에 의존한다.
> - **GC 설정 튜닝**: 모바일 환경에서는 `textureGCMaxIdle`을 30초로 낮추어 메모리 회수를 더 적극적으로 수행한다.
> ```typescript
> // 텍스처 GC 수동 트리거 예시
> function checkMemoryAndGC(app: Application) {
>   const mem = (performance as any).memory;
>   if (mem && mem.usedJSHeapSize / mem.jsHeapSizeLimit > 0.85) {
>     app.renderer.textureGC.run();
>     console.warn('[TextureGC] 메모리 85% 초과 — 수동 GC 실행');
>   }
> }
> ```

**4. 게임 루프 최적화**

```
PixiJS Ticker (requestAnimationFrame 기반)
  │
  ├─ 위치 업데이트: deltaTime 기반 보간 (프레임 독립적 이동)
  ├─ 애니메이션: AnimatedSprite.play() — PixiJS 내부에서 프레임 자동 전환
  ├─ 정렬: y좌표 기반 zIndex 재정렬 (프레임마다 X, dirty flag로 변경 시에만)
  └─ 렌더: app.render() — PixiJS 자동 호출
```

- `Ticker.maxFPS = 30`: 30fps 상한 설정 (불필요한 GPU 사용 방지)
- zIndex 정렬: 매 프레임 전체 정렬 대신 dirty flag 패턴 — 에이전트 y좌표 변경 시에만 `sortChildren()` 호출

### React + PixiJS 통합 아키텍처

#### SPA 레이아웃 구조

```
+----------------------------------------------------------+
| Header (프로젝트 선택, 시스템 상태, 설정)                   |
+------------------+---------------------+-----------------+
| Chat Panel       | 2D Office Canvas    | Dashboard       |
| (React)          | (PixiJS)            | (React)         |
|                  |                     |                 |
| - Direct Chat    | - Agent Characters  | - Agent Cards   |
| - Auto-Routed    | - Desks, Rooms      | - Task Progress |
| - Message List   | - Animations        | - Metrics       |
| - Input Box      | - Meeting Visuals   | - Alerts        |
+------------------+---------------------+-----------------+
```

- **반응형 레이아웃**: CSS Grid 기반, 3패널 (Chat / Canvas / Dashboard)
- **패널 리사이즈**: 드래그로 패널 크기 조절 가능 (CSS `resize` 또는 `react-resizable-panels`)
- **모바일 대응**: 단일 패널 전환 (탭 방식), Canvas는 축소 뷰
  - **모바일 레이아웃 우선순위**: 채팅 패널이 기본(primary) 뷰로 표시됨 (에이전트와의 상호작용이 핵심 기능이므로)
  - **탭 구조**: 하단 탭 바 3개 — `[Chat]` (기본 활성) | `[Office]` (2D 캔버스) | `[Dashboard]` (모니터링)
  - **Canvas 탭 동작**: Office 탭 전환 시 PixiJS 렌더링 활성화 (비활성 탭에서는 `Ticker.stop()`으로 렌더링 일시정지하여 배터리 절약)
  - **브레이크포인트**: `768px` 이하에서 모바일 탭 레이아웃 전환 (CSS `@media` + Zustand `useSystemStore.isMobile` 상태)

#### PixiJS 캔버스 임베딩

```typescript
// React 컴포넌트 내 PixiJS 앱 초기화
// React 라이프사이클과 분리: useRef + useEffect로 PixiJS 인스턴스 관리

function OfficeCanvas() {
  const containerRef = useRef<HTMLDivElement>(null);
  const appRef = useRef<Application | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let destroyed = false;
    const app = new Application();

    (async () => {
      await app.init({ resizeTo: container });
      if (destroyed) { app.destroy(true); return; }
      container.appendChild(app.canvas);
      appRef.current = app;
      // PixiJS 씬 초기화 (아래 씬 그래프 참조)
    })();

    return () => {
      destroyed = true;
      if (appRef.current) appRef.current.destroy(true, { children: true, texture: true, textureSource: true });
      // destroy(true): removeView=true (DOM에서 canvas 제거)
      // children: 모든 자식 DisplayObject 재귀 파괴
      // texture/textureSource: 텍스처 GPU 메모리 즉시 해제
    };
  }, []);

  return <div ref={containerRef} style={{ width: '100%', height: '100%' }} />;
}
```

- PixiJS `Application`은 React 외부에서 관리 (DOM ref 기반)
- React 리렌더링이 PixiJS 캔버스에 영향 주지 않음 (분리된 렌더링 루프)
- 캔버스 크기 변경: `ResizeObserver`로 컨테이너 크기 감시 → `app.renderer.resize()` 호출

#### PixiJS 씬 그래프 구조

```
Application (PixiJS)
├── Stage
│   ├── FloorLayer (Container)       — 바닥 타일, 카펫
│   ├── WallLayer (Container)        — 벽, 문
│   ├── FurnitureLayer (Container)   — 가구 (책상, 의자, 식물 등)
│   ├── CharacterLayer (Container)   — 에이전트 캐릭터 스프라이트
│   │   ├── AgentSprite #1           — AnimatedSprite + 이름표 + 상태 아이콘
│   │   ├── AgentSprite #2
│   │   └── ...
│   ├── EffectLayer (Container)      — 말풍선, 파티클, 이펙트
│   └── UILayer (Container)          — 캔버스 내 오버레이 UI (줌 컨트롤 등)
```

- 레이어 순서 = z-index (FloorLayer가 최하단, UILayer가 최상단)
- 각 AgentSprite는 독립 Container: 스프라이트 + 이름 Text + 상태 아이콘 + 말풍선

#### Zustand 스토어 연동

전체 10개 Zustand 스토어 정의 → [프론트엔드 상태 관리](02-runtime-orchestrator.md#프론트엔드-상태-관리-zustand-스토어)

| 스토어 | 연동 대상 | 비고 |
|--------|----------|------|
| `useAgentStore` | PixiJS 캔버스 (Bridge 패턴) + Agent 카드 | 상태 변경 → 캐릭터 애니메이션 |
| `useOfficeStore` | PixiJS 캔버스 전용 | `useAgentStore` subscribe로 파생 상태 |
| `useChatStore` | Chat Panel (React) | 메시지 리스트, 타이핑 상태 |
| `useTaskStore` | Dashboard (React) | 작업 진행률, 이벤트 이력 |
| `useMeetingStore` | PixiJS (회의실 이동) + Dashboard | 미팅 transcript, 결정사항 |
| `useProjectStore` | Header + Dashboard | 프로젝트 목록, 활성 프로젝트 |
| `useTeamStore` | Dashboard | 팀 멤버, 리드 정보 |
| `useBudgetStore` | Dashboard | 예산 사용량, 잔여 예산 |
| `useSystemStore` | Header (연결 상태 표시) | 큐 상태, 프로바이더 상태, isMobile: boolean — 768px 미만 브레이크포인트 감지 (window.matchMedia) |
| `useAuthStore` | 로그인 화면, API 클라이언트 | JWT 토큰 관리 |

#### Zustand → PixiJS 데이터 흐름

```
[WebSocket 이벤트 수신]
       │
       ▼
[Zustand Store 업데이트]     (React 상태 관리)
  useAgentStore.setState()
       │
       ├──→ [React UI 리렌더링]  (Chat Panel, Dashboard 자동 업데이트)
       │
       └──→ [PixiJS Bridge]     (Zustand subscribe → PixiJS 명령 변환)
              │
              ▼
         [PixiJS 씬 업데이트]   (스프라이트 이동, 애니메이션 전환)
```

- **Bridge 패턴**: `useAgentStore.subscribe()`로 상태 변경 감지 → PixiJS 객체 직접 조작
- React의 선언적 렌더링과 PixiJS의 명령형 API를 분리하여 성능 최적화
- Bridge는 React 컴포넌트가 아닌 순수 클래스/함수로 구현 (렌더링 루프 내)
- **이벤트 순서 보장**: WebSocket 이벤트가 빠르게 연속 도착할 때 Zustand 상태 업데이트 → Bridge 반영 사이에 순서가 뒤바뀔 수 있음. Bridge는 각 에이전트별로 마지막 수신한 `seq`를 추적하여 stale 이벤트를 무시하고, `requestAnimationFrame` 콜백 내에서 배치 업데이트를 적용하여 프레임 간 일관성을 보장

#### 에셋 로딩 파이프라인

```
앱 시작
  │
  ├──→ [1] PixiJS Assets.load() — 스프라이트시트 (characters.json, furniture.json)
  ├──→ [2] GET /api/system/bootstrap — 에이전트, 오피스 레이아웃
  │
  ▼ (둘 다 완료)
  [3] 씬 구성 — 레이아웃 기반 타일맵 + 가구 배치 + 에이전트 캐릭터 생성
  │
  ▼
  [4] WebSocket 연결 — 이후 증분 업데이트 수신
  │
  ▼
  [5] 로딩 화면 해제 → 인터랙션 활성화
```

- 스프라이트시트는 빌드 타임에 `texturepacker` 등으로 아틀라스 통합 (단일 PNG + JSON manifest)
- 에셋 로딩 실패 시: 재시도 3회 → 실패 시 "에셋 로드 실패" 에러 화면 표시

### 엔진-백엔드 통신

- **인터페이스 방식**: 이벤트 기반
  - 기존: VS Code 메시지 API → 우리: WebSocket 이벤트
  - 에이전트 상태 변경, 작업 진행, 미팅 시작/종료 등을 WebSocket으로 프론트에 푸시
- **상태 동기화 주기**: 변경 시에만 (폴링 없음, 이벤트 드리븐)

#### WebSocket 이벤트 → 캔버스 반응 매핑

| WebSocket 이벤트 | 캔버스 반응 |
|------------------|-----------|
| `agent:status_changed` (→ working) | 캐릭터 타이핑 애니메이션 시작, 모니터 글로우 |
| `agent:status_changed` (→ idle) | 캐릭터 아이들 모션 복귀 |
| `agent:status_changed` (→ offline) | 캐릭터 반투명 처리 또는 숨김 |
| `meeting:started` | 참여 캐릭터들 회의실로 이동 (BFS 경로) |
| `meeting:ended` | 참여 캐릭터들 자기 책상으로 복귀 |
| `task:progress` | 해당 에이전트 말풍선에 진행률 표시 (100ms 디바운스) |
| `agent:level_up` | 축하 파티클 이펙트 + 캐릭터 시각 업그레이드 |
| `chat:agent_typing` | 에이전트 머리 위 "..." 말풍선 + 채팅 패널에서 스트리밍 렌더링 |

> **시퀀스 번호 래핑 참고**: WebSocket 이벤트의 `seq` 필드(Redis INCR 기반)는 이론적으로 JavaScript `Number.MAX_SAFE_INTEGER` (2^53 - 1 ≈ 9×10^15)까지 증가 가능하다. 초당 1,000 이벤트를 발생시켜도 약 2.85억 년이 걸리므로 오버플로우는 사실상 발생하지 않으며, 허용 가능한 위험으로 간주한다. 만약 추가 안전장치가 필요하다면 서버의 일일 예산 리셋 시점에 `event_seq:*` Redis 키를 초기화하는 전략을 적용할 수 있다. 상세 스키마는 [WebSocket 이벤트](06-api.md#실시간-이벤트-목록) 참조.
>
> **`ws:seq` Redis 키 정리 전략**: `ws:seq` 키는 단일 글로벌 시퀀스이므로 삭제하면 안 됨 (클라이언트의 lastSeq와 불일치 발생). 대신 `ws:event_buffer` (이벤트 버퍼 LIST)는 BullMQ repeat job이 매 10분 LTRIM으로 1시간 초과 항목을 정리. 서버 재시작 시에도 `ws:seq`는 Redis에서 이전 값을 이어서 사용 (메모리 카운터 미사용). `ws:seq` 키의 TTL은 설정하지 않음 (영구 유지).

→ [기술 스택](01-overview.md#기술-스택) | [캐릭터-에이전트 바인딩](03-agent-system.md#에이전트-캐릭터-바인딩) | [WebSocket 이벤트](06-api.md#실시간-이벤트-목록) | [Zustand 스토어](02-runtime-orchestrator.md#프론트엔드-상태-관리-zustand-스토어)

---

## React UI 컴포넌트 설계

### 로그인 화면

```
+----------------------------------------------------------+
|                                                           |
|              🏢 AI Agent Office                           |
|                                                           |
|          +------------------------------+                 |
|          |  Access Code                 |                 |
|          |  [••••••••••••]              |                 |
|          |  [       Login        ]      |                 |
|          +------------------------------+                 |
|                                                           |
|          ❌ 접근 코드가 올바르지 않습니다.                     |
|                                                           |
+----------------------------------------------------------+
```

- **경로**: `features/auth/LoginPage.tsx`
- **동작**: Access Code 입력 → `POST /api/auth/login` → JWT 저장 (`useAuthStore`) → 메인 화면 이동
- **에러 표시**: 잘못된 코드 → 인라인 에러 메시지, Rate Limit 초과 → "잠시 후 다시 시도해주세요" + 남은 시간 표시
- **자동 로그인**: 저장된 JWT가 유효하면 (`POST /api/auth/verify`) 로그인 화면 건너뛰기

### 설정 페이지

```
+----------------------------------------------------------+
| Settings                                          [Close] |
+----------------------------------------------------------+
| 📌 LLM Providers                                         |
|   Anthropic  [✅ Connected]  RPM: [1000] TPM: [---]      |
|   OpenAI     [✅ Connected]  RPM: [60]   TPM: [---]      |
|   Google     [❌ No Key]     RPM: [---]  TPM: [---]      |
|   Ollama     [✅ Running]    [Local - No Limit]           |
|                                       [Test All]          |
+----------------------------------------------------------+
| 💰 Budget                                                 |
|   Daily Limit:     [$15.00 ]                              |
|   Warning at:      [80 ]%                                 |
|   Block at:        [100]%                                 |
|   Allow Over:      [  ] (checkbox)                        |
|   Reset Time:      [00]:00  Timezone: [Asia/Seoul ▼]     |
+----------------------------------------------------------+
| 💲 Model Pricing                                          |
|   claude-haiku-4-5    In: $[0.80]/M  Out: $[4.00]/M     |
|   claude-sonnet-4-6   In: $[3.00]/M  Out: $[15.00]/M    |
|   claude-opus-4-6     In: $[15.00]/M Out: $[75.00]/M    |
|   gpt-4o              In: $[2.50]/M  Out: $[10.00]/M    |
|   ...                                    [Save Changes]  |
+----------------------------------------------------------+
```

- **경로**: `features/settings/`
  - `ProviderSettings.tsx` — 프로바이더 연결 상태, RPM/TPM 설정, 연결 테스트
  - `BudgetSettings.tsx` — 예산 설정 (일일 한도, 임계값, 리셋 시각)
  - `PricingSettings.tsx` — 모델별 단가 편집
- **API 키 관리**: 화면에서 키 추가/변경 불가 (`.env` 수정 안내 텍스트 표시), 마스킹된 키 표시 (`sk-ant-...****`)
- **실시간 반영**: 설정 변경 → WebSocket `provider:settings_changed`, `budget:updated` 이벤트로 다른 탭 동기화

→ [LLM 설정 API](06-api.md#llm-설정) | [비용 관리 API](06-api.md#비용-관리)

### 프로젝트 관리 UI

```
+----------------------------------------------------------+
| Projects                                 [+ New Project]  |
+----------------------------------------------------------+
| 🟢 E-Commerce App     Active  Step 4/9  [Open]           |
| 🟡 Blog Platform      Paused  Step 2/9  [Resume] [Open]  |
| ⚪ Portfolio Site      Completed         [Reactivate]     |
+----------------------------------------------------------+

+-- Project Detail (Open 시) ---------------------------------+
| E-Commerce App                            [Edit] [Delete]  |
| Status: Active | Pipeline: Step 4 - MVP 개발 (in_progress) |
|                                                             |
| [Tasks Tab] [Files Tab] [Team Tab] [Pipeline Tab]          |
|                                                             |
| -- Pipeline Tab --                                          |
| ✅ 1. 아이디어  ✅ 2. 시장조사  ✅ 3. 기획                     |
| 🔵 4. MVP 개발  ⬜ 5. Alpha  ⬜ 6. Beta                    |
| ⬜ 7. 마케팅  ⬜ 8. 런칭  ⬜ 9. 운영                         |
|                                                             |
| Current Step Output:                                        |
| [산출물 미리보기...]                                          |
|                       [✅ Approve] [🔄 Revision]            |
+-------------------------------------------------------------+
```

- **경로**: `features/projects/`
  - `ProjectList.tsx` — 프로젝트 목록 (상태 필터, 생성/삭제)
  - `ProjectDetail.tsx` — 상세 (탭: Tasks, Files, Team, Pipeline)
  - `PipelineView.tsx` — 파이프라인 9단계 시각화 + Approve/Revision 버튼
  - `ProjectCreateModal.tsx` — 프로젝트 생성 모달 (이름, 설명, 팀 선택, 파일 업로드)
- **파이프라인 승인**: APPROVAL_GATE 단계에서 `[Approve]`/`[Revision]` 버튼 표시 → `PATCH /api/projects/:id`
- **파일 탭**: 업로드된 파일 목록, 드래그&드롭 업로드, 파일 다운로드/삭제

### 채팅 스트리밍 렌더링 (`chat:agent_typing`)

에이전트의 LLM 스트리밍 응답을 실시간으로 채팅 패널에 표시:

| 이벤트 단계 | 프론트엔드 동작 |
|------------|--------------|
| `isTyping: true` (chunk 없음) | 채팅 패널에 에이전트 아바타 + "..." 타이핑 인디케이터 표시, 캔버스에 말풍선 |
| `isTyping: true` + `chunk` | 타이핑 인디케이터를 임시 메시지 버블로 교체, chunk를 기존 텍스트에 append하여 점진적 렌더링 |
| `isTyping: false` | 임시 메시지 버블을 확정 메시지로 전환, `chat:new_message` 이벤트의 완전한 메시지로 교체 |

- **Zustand 스토어**: `useChatStore.streamingMessages` Map (key: `{projectId}:{agentId}`, value: 누적 텍스트)
- **렌더링 최적화**: chunk 수신 시 `requestAnimationFrame`으로 DOM 업데이트 배치 (60fps 기준 ~16ms 간격)
- **자동 스크롤**: 스트리밍 중 채팅 하단 고정 (사용자가 위로 스크롤한 경우 고정 해제)
- **중단 처리**: 5초 이상 chunk가 없으면 타임아웃 → "..." 인디케이터로 복귀 (서버 측 스트리밍 끊김 대비)

### 에러 & 오프라인 상태 UI

| 상태 | UI 표시 | 구현 |
|------|---------|------|
| WebSocket 끊김 | 화면 상단 노란 배너: "서버 연결이 끊겼습니다. 재연결 중..." + 스피너 | `useSystemStore.connectionStatus` |
| 서버 오프라인 | 화면 상단 빨간 배너: "서버에 연결할 수 없습니다." + 재연결 카운트다운 | `system:server_restart` 이벤트 수신 시 |
| 인터넷 끊김 | 화면 상단 빨간 배너: "인터넷 연결이 끊겼습니다. Ollama(로컬)만 사용 가능합니다." | `system:offline` 이벤트 |
| LLM 프로바이더 에러 | 대시보드 알림 배지 + 토스트: "Anthropic Rate Limit 도달 (30초 쿨다운)" | `provider:rate_limited` 이벤트 |
| 예산 경고 | 화면 상단 노란 배너: "오늘 예산의 80%를 사용했습니다." + 잔여 예산 표시 | `budget:warning` 이벤트 |
| 예산 초과 | 화면 상단 빨간 배너: "일일 예산이 초과되었습니다. 사용자 직접 요청만 가능합니다." | `budget:exceeded` 이벤트 |
| 에이전트 에러 | 토스트 + 대시보드 알림: "Developer Kim 작업 실패 (3회 연속)" | `task:escalated` 이벤트 |

- **토스트 시스템**: 우측 하단에 스택, 5초 후 자동 사라짐, 수동 닫기 가능
- **배너**: 화면 최상단 고정, 상태 복구 시 자동 사라짐
- **알림 이력**: 대시보드 Alerts 탭에 시간순 기록 (task_events + system 이벤트 기반)

### 알림 & 토스트 시스템

```typescript
// 알림 유형별 처리
type NotificationLevel = "info" | "warning" | "error" | "success";

interface Notification {
  id: string;
  level: NotificationLevel;
  title: string;
  message: string;
  timestamp: Date;
  dismissed: boolean;
  source: "agent" | "system" | "budget" | "task";
}
```

| 이벤트 | 토스트 | 배너 | 대시보드 기록 |
|--------|--------|------|-------------|
| 작업 완료 | ✅ (success) | - | ✅ |
| 작업 실패 | ✅ (error) | - | ✅ |
| 에스컬레이션 | ✅ (error) | - | ✅ |
| 예산 경고 | ✅ (warning) | ✅ (지속) | ✅ |
| 예산 초과 | ✅ (error) | ✅ (지속) | ✅ |
| 프로바이더 에러 | ✅ (warning) | - | ✅ |
| 연결 끊김 | - | ✅ (지속) | ✅ |
| 레벨업 | ✅ (success) | - | ✅ |
| 파이프라인 단계 변경 | ✅ (info) | - | ✅ |

- 토스트: 단기 알림 (5초 자동 사라짐), 여러 개 스택 가능 (최대 5개, 초과 시 오래된 것부터 제거)
- 배너: 지속 상태 알림 (상태 복구까지 유지), 한 번에 1개만 표시 (우선순위: error > warning > info)

### Zustand 스토어 주요 액션 요약

| 스토어 | 주요 액션 | WebSocket 이벤트 연동 |
|--------|----------|----------------------|
| `useAuthStore` | `login(code)`, `logout()`, `verifyToken()` | - |
| `useAgentStore` | `fetchAgents()`, `updateAgent(id, data)`, `deleteAgent(id)` | `agent:*` → `onAgentEvent()` |
| `useProjectStore` | `fetchProjects()`, `createProject()`, `setActiveProject(id)` | `project:*` → `onProjectEvent()` |
| `useTaskStore` | `fetchTasks(projectId)`, `approveTask(id)`, `rejectTask(id, feedback)`, `delegateTask(id, toAgentId)` | `task:*` → `onTaskEvent()` |
| `useChatStore` | `sendMessage(content, opts)`, `loadHistory(projectId, cursor)`, `searchMessages(q)` | `chat:*` → `onChatEvent()` |
| `useOfficeStore` | `initScene(layout)`, `moveCharacter(agentId, pos)`, `startMeetingAnimation(meetingId, participants)` | `useAgentStore.subscribe()` 파생 |
| `useMeetingStore` | `fetchMeetings(projectId)`, `startMeeting(id)`, `cancelMeeting(id)` | `meeting:*` → `onMeetingEvent()` |
| `useTeamStore` | `fetchTeams()`, `createTeam()`, `autoFormTeam(projectId)` | `team:*` → `onTeamEvent()` |
| `useBudgetStore` | `fetchBudget()`, `updateBudget(settings)`, `resetBudget()` | `budget:*` → `onBudgetEvent()` |
| `useSystemStore` | `fetchHealth()`, `fetchQueueStatus()`, `setConnectionStatus(status)` | `system:*`, `queue:*`, `provider:*` |

- 모든 스토어는 `packages/client/src/stores/` 하위에 파일 1개씩
- WebSocket 이벤트 핸들러는 `packages/client/src/lib/ws-handler.ts`에서 통합 관리 → 각 스토어 액션 호출
- 초기 hydrate: `GET /api/system/bootstrap` 응답을 각 스토어에 분배

→ [Zustand 스토어 정의](02-runtime-orchestrator.md#프론트엔드-상태-관리-zustand-스토어) | [API 엔드포인트](06-api.md)

---
