# AI Agent Office — 아키텍처 문서 인덱스

> 이 문서는 원본 `orchestrator-architecture.md` (3,766줄)를 도메인별로 분할한 것입니다.
> 각 파일은 독립적으로 읽을 수 있으며, 파일 간 크로스 레퍼런스 링크로 연결되어 있습니다.

## 프로젝트 한 줄 요약

가상 2D 픽셀아트 오피스에서 자율적으로 일하는 AI 에이전트 시스템 — 채팅으로 관리, 에이전트가 협업·학습·성장.

## 문서 목록

| # | 파일 | 설명 | 줄 수 |
|---|------|------|-------|
| 01 | [01-overview.md](01-overview.md) | 프로젝트 개요, 기술 스택, 디렉토리 구조, 타입 공유, 문제 정의, 3계층 아키텍처 | ~373 |
| 02 | [02-runtime-orchestrator.md](02-runtime-orchestrator.md) | 런타임 흐름, 채팅 시스템, 프로젝트 관리, 작업 시스템, 파이프라인 9단계, 워크스페이스 동기화 | ~739 |
| 03 | [03-agent-system.md](03-agent-system.md) | 에이전트 데이터 모델, 역할, 역할별 시스템 프롬프트, 성격 시스템, 상태 애니메이션, 학습·성장, 미팅·협업, 팀, 동시성 | ~1135 |
| 04 | [04-llm-backend.md](04-llm-backend.md) | LLM 백엔드 전략, 스트리밍, 장애 대응, 큐잉 시스템, 개발 오케스트레이터, CLI 연동 상세, 비용 분석, 컨텍스트 관리 | ~530 |
| 05 | [05-database.md](05-database.md) | 전체 테이블 CREATE TABLE 문, 삭제 정책, 영속성 전략, 디스크 관리, DB 운영 | ~470 |
| 06 | [06-api.md](06-api.md) | 인증·보안, REST API Rate Limiting, REST 엔드포인트, WebSocket 이벤트, 응답 포맷 | ~569 |
| 07 | [07-frontend-engine.md](07-frontend-engine.md) | pixel-agents-main 분석, 재사용 범위, React+PixiJS 통합, 캔버스 렌더링 성능, 엔진-백엔드 통신, React UI 설계 (로그인, 설정, 프로젝트, 에러/알림), Zustand 액션 | ~370 |
| 08 | [08-operations.md](08-operations.md) | 테스트 전략, CI/CD, 로깅·모니터링, 백업·복구, Docker Compose, LiteLLM 설정, Redis 설정, 환경변수 검증, 개발 환경 셋업 | ~380 |
| 09 | [09-implementation.md](09-implementation.md) | 구현 단계 Phase 1-7, 최종 요약 | ~113 |

## 의존성 그래프

```
                    ┌─────────────┐
                    │ 01-overview  │
                    └──────┬──────┘
                           │
            ┌──────────────┼──────────────┐
            ▼              ▼              ▼
     ┌─────────────┐ ┌──────────┐ ┌──────────────┐
     │02-runtime   │ │04-llm    │ │07-frontend   │
     │orchestrator │ │backend   │ │engine        │
     └──────┬──────┘ └─────┬────┘ └──────────────┘
            │              │
            ▼              │
     ┌─────────────┐       │
     │03-agent     │◄──────┘
     │system       │
     └──────┬──────┘
            │
            ▼
     ┌─────────────┐     ┌──────────────┐
     │05-database  │────→│06-api        │
     └─────────────┘     └──────────────┘

     ┌──────────────┐
     │08-operations │ ←── 01(인프라), 04(로깅), 05(백업/운영)에 의존
     └──────┬───────┘
            │
            ▼
     ┌──────────────┐
     │09-implement  │ ←── 모든 파일 참조 (Phase별 구현 순서)
     └──────────────┘
```

## 읽는 순서 제안

1. **전체 파악**: `01-overview.md` → `09-implementation.md`
2. **런타임 이해**: `02-runtime-orchestrator.md` → `03-agent-system.md` → `04-llm-backend.md`
3. **구현 착수**: `05-database.md` → `06-api.md` → `07-frontend-engine.md`
4. **운영 준비**: `08-operations.md`
