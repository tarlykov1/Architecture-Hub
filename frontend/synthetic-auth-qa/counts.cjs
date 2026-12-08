// Do not render errors, cases, console output, URLs, or attachments.
module.exports = class Counts {
  onBegin(_, suite) {
    this.total = suite.allTests().length
  }
  onTestEnd(_, result) {
    this.passed = (this.passed || 0) + Number(result.status === 'passed')
  }
  onEnd() {
    process.stdout.write('Synthetic session QA: ' + (this.passed || 0) + '/' + (this.total || 0) + ' passed\n')
  }
  printsToStdio() { return true }
}
