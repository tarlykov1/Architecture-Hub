import assert from 'node:assert/strict'
import test from 'node:test'
import { checkPublishedBuild, expectedReleaseRevision } from './release-revision.mjs'

const expected = 'a'.repeat(40)
const prior = 'b'.repeat(40)
const info = revision => ({ revision, builtAt: '2026-12-08T21:17:00Z' })

test('post-deploy uses the deployment SHA, not the harness checkout', () => {
  const revision = expectedReleaseRevision({
    GITHUB_EVENT_NAME: 'workflow_run',
    E2E_EXPECTED_REVISION: expected,
    GITHUB_SHA: prior,
  })
  assert.equal(checkPublishedBuild(info(expected), revision), expected)
})

test('a different valid SHA is a post-deploy failure', () => {
  assert.throws(() => checkPublishedBuild(info(prior), expected), /revision mismatch/)
})

test('post-deploy cannot silently fall back to smoke-only mode', () => {
  for (const revision of ['', undefined, 'abcdef']) {
    assert.throws(() => expectedReleaseRevision({
      GITHUB_EVENT_NAME: 'workflow_run', E2E_EXPECTED_REVISION: revision,
    }), /full deployment SHA/)
  }
})

test('other triggers accept a valid published SHA different from checkout', () => {
  for (const trigger of ['schedule', 'push', 'workflow_dispatch', undefined]) {
    const revision = expectedReleaseRevision({
      GITHUB_EVENT_NAME: trigger, E2E_EXPECTED_REVISION: '', GITHUB_SHA: expected,
    })
    assert.equal(checkPublishedBuild(info(prior), revision), prior)
  }
})

test('smoke-only still rejects an invalid build response', () => {
  for (const value of [null, info('unknown'), { revision: expected, builtAt: '' }]) {
    assert.throws(() => checkPublishedBuild(value), /no valid revision and build date/)
  }
})
