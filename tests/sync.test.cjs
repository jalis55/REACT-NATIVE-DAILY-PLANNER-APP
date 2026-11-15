const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

// Run the real TypeScript services with isolated storage/network adapters;
// no device, credentials, or native SQLite runtime are needed.
function load(relative, mocks) {
  const filename = path.resolve(__dirname, '..', relative)
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const module = { exports: {} }
  vm.runInNewContext(code, {
    module, exports: module.exports, console: { warn() {}, log() {} },
    require(name) {
      if (!(name in mocks)) throw new Error(`Unexpected import: ${name}`)
      return mocks[name]
    },
  }, { filename })
  return module.exports
}

function fixture() {
  const state = { user: { id: 'me' }, ops: [], rows: new Map(), cursor: '1970-01-01T00:00:00.000Z', remote: [], error: null, writes: 0, duringWrite: null }
  const queue = load('src/db/syncQueue.ts', { '../db/database': {} })
  const database = {
    getRawTaskById: (id) => state.rows.get(id),
    getLastSync: () => state.cursor,
    setLastSync: (value) => { state.cursor = value },
    getPendingOpsCount: () => state.ops.length,
    getDb: () => ({ getFirstSync: (_sql, [id]) => state.rows.get(id) }),
    upsertTask: (row) => state.rows.set(row.id, row),
  }
  const noop = () => {}
  const store = { getState: () => ({ setPendingCount: noop, setLastSync: noop, refresh: noop }) }
  const complete = async () => {
    state.writes++
    await state.duringWrite?.()
    return { error: state.error }
  }
  const builder = { eq() { return this }, select() { return this }, single: complete }
  const service = load('src/services/syncService.ts', {
    '../lib/supabase': { supabase: {
      from: () => ({ upsert: complete, update: () => builder }),
      rpc: () => ({ order() { return this }, range: async (start, end) => ({ data: state.remote.slice(start, end + 1), error: null }) }),
    } },
    '../db/database': database,
    '../db/syncQueue': {
      ...queue,
      getAllQueuedOps: () => [...state.ops],
      remove: (ids) => { state.ops = state.ops.filter((op) => !ids.includes(op.id)) },
      removeAllForTask: (id) => { state.ops = state.ops.filter((op) => op.taskId !== id) },
    },
    '../store/authStore': { useAuthStore: { getState: () => ({ user: state.user }) } },
    '../store/syncStore': { useSyncStore: store },
    '../store/taskRefreshStore': { useTaskRefreshStore: store },
    '../store/collabStore': {}, '../store/friendsStore': {},
    '../lib/collab': {}, '../lib/friends': {},
  })
  return { state, service, queue }
}

const op = (id, kind = 'create', title = 'Task') => ({
  id, taskId: 'task', op: kind, createdAt: '2026-01-01T00:00:00Z',
  payload: { owner_id: 'me', title, task_date: '2026-11-10', task_time: '12:00', status: 'pending', updated_at: '2026-11-10T00:00:00Z' },
})
const remote = (id = 'task') => ({ id, owner_id: 'me', title: 'Remote', task_date: '2026-11-10', status: 'pending', updated_at: '2026-11-10T00:00:00+00:00' })

test('offline create and edits upload the latest values in one upsert', async () => {
  const { state, service, queue } = fixture()
  state.ops = [op(1), op(2, 'update', 'Edited')]
  const compacted = queue.latestOpPerTask(state.ops)
  assert.equal(compacted.length, 1)
  assert.equal(compacted[0].op, 'create')
  assert.equal(compacted[0].payload.title, 'Edited')
  await service.push()
  assert.equal(state.writes, 1)
  assert.equal(state.ops.length, 0)
})

test('an edit made during upload remains queued', async () => {
  const { state, service } = fixture()
  state.ops = [op(1)]
  state.duringWrite = () => state.ops.push(op(2, 'update', 'New edit'))
  await service.push()
  assert.deepEqual(state.ops.map((entry) => entry.id), [2])
})

test('server and authorization failures retain unsent work', async () => {
  for (const code of ['42501', '23505', '500']) {
    const { state, service } = fixture()
    state.ops = [op(1)]
    state.error = { code, message: 'Server rejected the request' }
    assert.equal((await service.push()).networkOk, false)
    assert.equal(state.ops.length, 1)
  }
})

test('concurrent pushes share one network request', async () => {
  const { state, service } = fixture()
  state.ops = [op(1)]
  await Promise.all([service.push(), service.push(), service.push()])
  assert.equal(state.writes, 1)
})

test('a failed create never advances to its dependent delete', async () => {
  const { state, service } = fixture()
  state.ops = [op(1), op(2, 'delete')]
  state.error = { message: 'Network unavailable' }
  await service.push()
  assert.equal(state.writes, 1)
  assert.equal(state.ops.length, 2)
})

test('pull keeps pending edits and uses the server timestamp cursor', async () => {
  const { state, service } = fixture()
  state.ops = [op(1, 'update')]
  state.rows.set('task', { ...remote(), title: 'Local edit' })
  state.remote = [remote(), remote('other')]
  assert.equal((await service.pull()).pulled, 1)
  assert.equal(state.rows.get('task').title, 'Local edit')
  assert.equal(state.cursor, '2026-11-09T23:59:59.999Z')
})

test('empty pulls do not advance the cursor to the phone clock', async () => {
  const { state, service } = fixture()
  await service.pull()
  assert.equal(state.cursor, '1970-01-01T00:00:00.000Z')
})

test('equivalent timestamp formats do not overwrite a local row', async () => {
  const { state, service } = fixture()
  state.rows.set('task', { ...remote(), title: 'Local', updated_at: '2026-11-10T00:00:00.000Z' })
  state.remote = [remote()]
  assert.equal((await service.pull()).pulled, 0)
  assert.equal(state.rows.get('task').title, 'Local')
})

test('signing out during upload does not acknowledge a new account queue', async () => {
  const { state, service } = fixture()
  state.ops = [op(1)]
  state.duringWrite = () => { state.user = { id: 'other' }; state.ops = [op(1)] }
  await service.push()
  assert.equal(state.ops.length, 1)
})

function sqliteFixture() {
  const { DatabaseSync } = require('node:sqlite')
  const native = new DatabaseSync(':memory:')
  const adapter = {
    execSync: (sql) => native.exec(sql),
    runSync: (sql, params = []) => native.prepare(sql).run(...params),
    getAllSync: (sql, params = []) => native.prepare(sql).all(...params),
    getFirstSync: (sql, params = []) => native.prepare(sql).get(...params) ?? null,
  }
  const db = load('src/db/database.ts', {
    'expo-sqlite': { openDatabaseSync: () => adapter },
    '../utils/date': { todayKey: () => '2026-11-10' },
  })
  db.getDb()
  return { db, native, adapter }
}

test('creation time and local reminder settings survive reloads and remote updates', () => {
  const { db, native, adapter } = sqliteFixture()
  try {
    db.upsertTask({ ...remote(), task_time: '12:00', is_deleted: 0, created_at: '2026-01-01T00:00:00Z', sound: 0, vibration: 0, reminder_offset_minutes: 15, source: 'template' })
    db.initDb(adapter)
    db.upsertTask({ ...remote(), title: 'Remote edit', task_time: '13:00', is_deleted: 0 })
    const row = db.getRawTaskById('task')
    assert.equal(row.created_at, '2026-01-01T00:00:00Z')
    assert.equal(row.sound, 0)
    assert.equal(row.vibration, 0)
    assert.equal(row.reminder_offset_minutes, 15)
    assert.equal(row.source, 'template')
    assert.equal(row.title, 'Remote edit')
  } finally { native.close() }
})

test('schema upgrades preserve tasks and backfill missing creation times', () => {
  const { db, native, adapter } = sqliteFixture()
  try {
    adapter.runSync('INSERT INTO tasks (id, owner_id, title, task_date, updated_at) VALUES (?, ?, ?, ?, ?)', ['old', 'me', 'Legacy task', '2026-11-10', '2026-01-01T00:00:00Z'])
    db.initDb(adapter)
    assert.equal(db.getRawTaskById('old').created_at, '2026-01-01T00:00:00Z')
    assert.equal(db.getRawTaskById('old').title, 'Legacy task')
  } finally { native.close() }
})


test('pull fetches all pages even when many tasks have the same timestamp', async () => {
  const { state, service } = fixture()
  state.remote = Array.from({ length: 1200 }, (_, index) => remote(`task-${index}`))
  assert.equal((await service.pull()).pulled, 1200)
  assert.equal(state.rows.size, 1200)
})
