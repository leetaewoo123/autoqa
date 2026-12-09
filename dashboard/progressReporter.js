// 대시보드 진행률 표시용 Playwright 커스텀 리포터.
// 테스트 시작/종료 시점에 "@@DASH " 접두어가 붙은 JSON 한 줄을 출력하고,
// dashboard/server.js가 이 줄을 읽어 화면의 진행률(완료/성공/실패 수)을 갱신한다.
class ProgressReporter {
  emit(payload) {
    process.stdout.write(`@@DASH ${JSON.stringify(payload)}\n`);
  }

  // 전체 실행 대상 테스트 수를 알린다
  onBegin(_config, suite) {
    this.emit({ type: 'begin', total: suite.allTests().length });
  }

  // 테스트 1건이 끝날 때마다 호출된다. 재시도가 남은 실패는 아직 최종 결과가 아니므로 집계하지 않는다
  onTestEnd(test, result) {
    const willRetry = (result.status === 'failed' || result.status === 'timedOut') && result.retry < test.retries;
    if (willRetry) {
      this.emit({ type: 'retry', title: test.titlePath().slice(1).join(' › ') });
      return;
    }
    this.emit({
      type: 'testEnd',
      outcome: test.outcome(), // expected | unexpected | flaky | skipped
      title: test.titlePath().slice(1).join(' › '),
    });
  }

  onEnd(result) {
    this.emit({ type: 'end', status: result.status });
  }

  // 리포터가 stdout을 직접 쓰므로 Playwright에 별도 출력이 필요 없다고 알린다
  printsToStdio() {
    return false;
  }
}

module.exports = ProgressReporter;
