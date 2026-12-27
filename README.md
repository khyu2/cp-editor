# CP Editor

Tauri v2(Rust)와 CodeMirror 6 기반의 경량 크로스플랫폼 Competitive Programming 데스크톱 에디터입니다.
Competitive Companion을 통한 문제 수신부터 코드 작성, 병렬 테스트케이스 채점 및 Diff 확인까지의 워크플로우를 단일 창에서 빠르게 처리할 수 있도록 설계되었습니다.

## 주요 기능

- **병렬 테스트케이스 러너**: 1회 컴파일 후 테스트케이스를 병렬 실행하며 `AC` / `WA` / `TLE` / `OLE` / `RE` / `CE` / `KILLED` 판정을 실시간 스트리밍합니다. 타임아웃·출력 초과·중단 시 OS별 프로세스 트리(Unix `killpg`, Windows `taskkill /T /F`)를 안전하게 종료하며 `stdout`과 디버그용 `stderr`를 분리 표시합니다.
- **CodeMirror 6 에디터**: 탭별 Undo 히스토리와 커서 상태를 독립적으로 유지합니다. 컴파일러 에러/경고를 에디터 인라인 진단으로 표시하고, 오류 배너 클릭 시 해당 라인으로 즉시 이동합니다. Dark / Light / System 테마와 폰트 크기 조절을 지원합니다.
- **툴체인 자동 탐색 및 설정**: 로컬 `PATH`에서 컴파일러와 런타임을 자동 감지하며, 언어별 컴파일/실행 플래그와 기본 코드 템플릿을 커스터마이징할 수 있습니다.
- **Scratchpad-First & 세션 복구**: 파일 저장 없이 바로 코딩할 수 있으며, Hot Exit으로 열린 탭과 상태를 자동 복원합니다. 소스 파일 저장 시 `.cp.json` 사이드카 파일로 테스트케이스·체커·문제 메타데이터를 함께 보관할 수 있습니다.

## 지원 언어 및 체커

### 지원 언어

| 언어 | 자동 감지 대상 | 기본 컴파일 / 실행 동작 |
| :--- | :--- | :--- |
| **C++** | `g++-14`, `g++-13`, `g++`, `clang++` | `-std=c++20 -O2 -Wall -Wextra -DLOCAL`로 임시 디렉토리에 컴파일 후 실행 |
| **Python** | `python3`, `pypy3`, `python` | 실행 전 `python -m py_compile` 문법 검사 수행 후 `-u` 플래그로 실행 |
| **Java** | `javac`, `java` | `package` 선언 자동 제거, `public class`명 자동 추출(미존재 시 `Main`), `-encoding UTF-8` 컴파일 및 `-Xmx` 메모리 제한 적용 |

### 체커 및 Diff

| 체커 모드 | 판정 기준 |
| :--- | :--- |
| **Token (Ignore WS)** *(기본값)* | 공백·개행을 무시하고 토큰 단위로 비교 |
| **Floating Point** (`1e-6`, `1e-9`) | 수치 토큰에 절대/상대 오차 허용 비교 적용 |
| **Exact** | 개행(CRLF → LF) 정규화 후 문자열 완전 일치 비교 |

`WA` 발생 시 라인 단위 Diff를 **Split(Side-by-Side)** 또는 **Unified** 모드로 전환해 확인할 수 있습니다.

## 기술 스택

| 영역 | 구성 |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite 6, Tailwind CSS v4, CodeMirror 6, Zustand 5, Vitest |
| **Backend** | Tauri v2, Rust, Tokio, Axum, `similar` |

## 설치 및 실행

macOS · Windows · Linux 크로스플랫폼을 지원합니다.

### 바이너리 설치

Releases에서 사용 중인 운영체제(macOS · Windows · Linux)에 맞는 설치 파일을 내려받아 실행합니다.

### 소스 빌드 및 실행

**사전 요구사항**
- Rust (Cargo), Node.js, `pnpm`
- OS별 Tauri v2 빌드 의존성
- 사용할 언어의 로컬 컴파일러/런타임 (`g++`/`clang++`, `python3`, `javac`/`java` 등)

```bash
# 의존성 설치
pnpm install

# 개발 모드 실행
pnpm tauri dev

# 프로덕션 번들 빌드
pnpm tauri build
```

## Competitive Companion 연동

앱 실행 시 로컬 HTTP 서버가 기본 포트 `10043`(`127.0.0.1:10043`)으로 자동 기동됩니다.

1. 브라우저에 **Competitive Companion** 확장을 설치합니다.
2. 확장 설정의 Custom Ports에 `10043`을 추가합니다. (포트는 앱 설정에서 `1024` 이상으로 변경 가능)
3. 온라인 저지(BOJ, Codeforces, AtCoder 등) 문제 페이지에서 확장 아이콘을 클릭하면 문제 메타데이터와 예제 테스트케이스가 새 탭으로 자동 로드됩니다.
   - 동일 문제 URL을 다시 전송하면 기존 코드를 유지한 채 해당 탭으로 포커스됩니다.
   - 대회(Contest) 단위 일괄 전송 시 탭 바에서 그룹으로 묶어 표시합니다.

## 단축키

| 단축키 (macOS / Windows · Linux) | 동작 |
| :--- | :--- |
| `⌘ + Enter` / `Ctrl + Enter` | 전체 테스트케이스 실행 (`Run All`) |
| `⌘ + .` / `Ctrl + .` | 실행 중단 (`Stop`) |
| `⌘ + S` / `Ctrl + S` | 소스 파일 저장 (`Save`) |
| `⌘ + T` / `Ctrl + T` | 새 Scratchpad 탭 열기 |
| `⌘ + W` / `Ctrl + W` | 현재 탭 닫기 |

## 기여 가이드

버그 제보, 기능 제안, Pull Request를 환영합니다. PR을 제출하기 전에 아래 명령어로 타입 체크, 테스트, 빌드가 모두 통과하는지 확인해 주세요.

```bash
# Frontend 검증
pnpm typecheck
pnpm test
pnpm build

# Rust Backend 테스트
cd src-tauri && cargo test
```

## 라이선스

이 프로젝트는 **MIT License**로 배포됩니다.
