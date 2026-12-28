import { spawnSync } from 'node:child_process'

const result = spawnSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', 'test/database.integration.spec.ts', 'test/ledger.integration.spec.ts'], {
  stdio: 'inherit',
  env: { ...process.env, RUN_DB_TESTS: '1' },
})
process.exit(result.status ?? 1)
