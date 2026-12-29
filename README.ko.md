# harness-memory

[![npm next](https://img.shields.io/npm/v/harness-memory/next.svg?label=npm%40next)](https://www.npmjs.com/package/harness-memory?activeTab=versions)
[![license](https://img.shields.io/npm/l/harness-memory.svg)](https://github.com/smc2315/harness-memory/blob/master/LICENSE)

[English](README.md) · 한국어

**Claude Code가 같은 실수를 반복하려는 순간, 툴이 실행되기 전에 멈춰 세우는 프로젝트 메모리.**

harness-memory는 당신의 세션에서 피트폴과 정책을 배운다. 당신이 타이핑한 교정, 실패했다가 고쳐진 명령이 그 재료다. 그리고 에이전트가 같은 일을 다시 하려는 바로 그 순간에 훅으로 되돌려 준다. 계정도, 텔레메트리도, 데몬도, 툴 호출당 LLM 호출도 없다.

<p align="center">
  <img src="docs/assets/demo.svg" width="880" alt="세션 1: Claude가 npm test를 실행하고, 데이터베이스가 떠 있지 않아 실패하자, 사용자가 npm run test:unit을 쓰라고 교정한다. 나중 세션: Claude가 다시 npm test를 실행하려 하자 harness-memory 훅이 배운 피트폴을 들어 호출을 막고, Claude는 npm run test:unit을 실행해 통과한다.">
</p>

<sub>0.6.0-rc.5를 설치한 연습용 저장소에서 실제 Claude Code 세션이 낸 출력을 줄인 것이다. 세션 1의 교정은 처음에는 조언만 하는 피트폴이 됐다. 두 번째 세션이 같은 교정을 확인한 뒤부터는 호출이 실행되기 전에 거부된다.</sub>

## 설치

```bash
npm install -g harness-memory@next   # 0.6.0-rc.5; 태그 없는 `harness-memory`는 아직 0.5.1, 옛 OpenCode 플러그인
cd <your project>
hm install --host claude             # Claude Code 세션 안의 셸이 아니라 일반 터미널에서
hm status
```

Node.js 20 이상과 Claude Code가 필요하다. 학습은 당신의 `claude` CLI 로그인(`claude auth login`)으로 돌기 때문에 따로 넣을 API 키가 없다. 설치한 뒤에는 그 프로젝트에서 Claude Code를 열고 평소대로 일하면 된다.

## 동작 방식

1. **훅이 일어난 일을 적는다.** Claude Code 훅 아홉 개가 턴의 내용을 로컬 원장에 덧붙인다. 프롬프트, 툴 호출, 실패한 것이 들어간다. 훅은 모델을 부르지 않는다.
2. **백그라운드 워커가 거기서 배운다.** 턴에 교정, 고쳐진 실패, 결정이 담겨 있으면 분리된 워커가 당신의 헤드리스 `claude -p`에게 구조화된 사실 하나를 뽑게 한다. 무엇을 해야 하는지, 어떤 명령이나 경로에 해당하는지다.
3. **훅이 그것을 되돌려 준다.** 에이전트가 그 명령을 다시 실행하거나 그 경로를 다시 건드리려 하면 `PreToolUse` 훅이 끼어든다. 처음에는 조언만 한다. 메모가 툴 결과와 함께 에이전트에게 전달된다. 두 번째 세션이 같은 교정을 확인하면, 그 호출은 실행되기 전에 메모와 함께 거부된다. 메모가 해당하지 않는 경우라면 에이전트가 툴을 다시 호출해 진행할 수 있다.
4. **결정권은 당신에게 있다.** `hm memory:list`는 모든 규칙을 보여 주고, `hm memory:why`는 왜 발화했는지 설명하고, `hm memory:reject <id>`는 규칙을 없앤다. `hm memory:add`로 직접 넣은 규칙은 자동 경로가 절대 바꾸지 않는다.

## 당신의 컴퓨터에 남는 것

- 모든 것은 저장소 안의 `.harness-memory/`(git이 무시한다)와 `~/.harness-memory/`에 있다. 계정도, 텔레메트리도, 서버도 없다.
- 네트워크 호출은 추출 하나뿐이고, 당신이 이미 쓰는 `claude` CLI를 당신의 로그인으로 부른다.
- 무엇이든 기록되기 전에 자격 증명을 가린다. 키, 토큰, 명령과 URL 속 비밀번호가 대상이다.
- 훅은 당신의 권한을 넓힐 수 없다. `PreToolUse`는 `allow`를 답하지 않는다.

## 제거

```bash
hm uninstall            # 훅을 제거한다; .harness-memory/는 남긴다
hm uninstall --purge    # .harness-memory/까지 지운다
npm uninstall -g harness-memory
```

## 설명서

전체 레퍼런스는 긴 페이지 하나다. 설치 세부, 워크트리, 권한 모델, 설정, 모든 CLI 명령, 문제 해결이 들어 있다. 처음부터 끝까지 읽으라고 쓴 글이 아니라 찾아보라고 쓴 글이다. 가장 빠른 방법은 에이전트에게 맡기는 것이다:

> https://raw.githubusercontent.com/smc2315/harness-memory/master/docs/reference.ko.md 를 읽고 …하는 방법을 알려 줘

- [레퍼런스](docs/reference.ko.md)
- [0.5에서 업그레이드](docs/redesign/upgrade-from-0.5.md)
- [새 컴퓨터 설정 체크리스트](docs/setup-new-machine.ko.md)
- [변경 이력](CHANGELOG.md)

## 상태

0.6.0-rc.5, Claude Code 전용. Codex 훅은 0.6.1, OpenCode는 0.6.2에 계획돼 있다.

지금은 릴리스 후보이고, 실제로 써 본 사람의 보고가 무엇을 먼저 고칠지를 정한다. 잘못 발화했거나, 놓쳤거나, 엉뚱한 것을 배웠다면 [피드백 이슈를 열어 달라](https://github.com/smc2315/harness-memory/issues/new?template=rc-feedback.yml).

## 라이선스

MIT
