const revisionPattern = /^[a-f0-9]{40}$/

export function expectedReleaseRevision(env) {
  const revision = env.E2E_EXPECTED_REVISION
  if (!revision && env.GITHUB_EVENT_NAME !== 'workflow_run') return undefined
  if (!revision || !revisionPattern.test(revision)) {
    throw new Error('Release QA requires E2E_EXPECTED_REVISION to be a full deployment SHA')
  }
  return revision
}

export function checkPublishedBuild(info, expected) {
  const revision = info?.revision
  if (typeof revision !== 'string' || !revisionPattern.test(revision) ||
      typeof info?.builtAt !== 'string' || !/^[0-9]{4}-/.test(info.builtAt)) {
    throw new Error('Published build-info.json has no valid revision and build date')
  }
  if (expected && revision !== expected) {
    throw new Error(`Published frontend revision mismatch: expected ${expected}, received ${revision}`)
  }
  return revision
}
