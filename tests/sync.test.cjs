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
  const state = { user: { id: 'me' }, online: true, ops: [], rows: new Map(), server: new Map(), cursor: '1970-01-01T00:00:00.000Z', remote: [], error: null, writes: 0, duringWrite: null, failedCount: 0, conflictIds: [], loseResponse: false }
  const queue = load('src/db/syncQueue.ts', { '../db/database': {} })
  const database = {
    getRawTaskById: (id) => state.rows.get(id),
    getLastSync: () => state.cursor,
    setLastSync: (value) => { state.cursor = value },
    getPendingOpsCount: () => state.ops.length,
    getDb: () => ({
      getFirstSync: (_sql, [id]) => state.rows.get(id),
      getAllSync: (_sql, [ownerId]) => [...state.rows.values()].filter((row) => row.owner_id !== ownerId),
    }),
    removeTaskCascade: (id) => state.rows.delete(id),
    upsertTask: (row) => state.rows.set(row.id, row),
  }
  const noop = () => {}
  const store = { getState: () => ({
    isOnline: state.online, setPendingCount: noop, setLastSync: noop, refresh: noop,
    setFailedCount: (count) => { state.failedCount = count },
    setConflictIds: (ids) => { state.conflictIds = ids },
  }) }
  const from = () => {
    const filters = {}
    let changes
    let insert = false
    return {
      eq(key, value) { filters[key] = value; return this },
      select() { return this },
      insert(row) { changes = row; insert = true; return this },
      update(row) { changes = row; return this },
      async maybeSingle() {
        if (changes) return this.single()
        const row = state.server.get(filters.id)
        return { data: row && Object.entries(filters).every(([key, value]) => row[key] === value) ? row : null }
      },
      async single() {
        state.writes++
        await state.duringWrite?.()
        if (state.error) return { error: state.error }
        const id = insert ? changes.id : filters.id
        const existing = state.server.get(id)
        if (insert ? existing : !existing || !Object.entries(filters).every(([key, value]) => existing[key] === value)) {
          return insert ? { error: new Error('Already exists') } : { data: null }
        }
        const data = { ...existing, ...changes }
        state.server.set(id, data)
        if (state.loseResponse) return { error: new Error('Response lost after commit') }
        return { data }
      },
    }
  }
  const service = load('src/services/syncService.ts', {
    '../utils/date': { isPastDate: () => false },
    '../lib/supabase': { supabase: {
      from,
      rpc: () => ({ order() { return this }, range: async (start, end) => ({ data: state.remote.slice(start, end + 1), error: null }) }),
    } },
    '../db/database': database, '../db/repository': {},
    '../db/syncQueue': {
      ...queue,
      getAllQueuedOps: () => [...state.ops],
      getQueuedOp: (id) => state.ops.find((entry) => entry.id === id),
      prepare: (entry, revision) => { entry.payload.sync_revision = revision },
      acknowledge: (entry, revision) => {
        const next = state.ops.find((candidate) => candidate.taskId === entry.taskId && candidate.id > entry.id)
        if (next?.payload.base_updated_at === entry.payload.updated_at) next.payload.base_updated_at = revision
        state.ops = state.ops.filter((op) => op.id !== entry.id)
      },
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

test('offline create and edits survive failure and reconnect without duplicates', async () => {
  const { state, service } = fixture()
  state.ops = [op(1), op(2, 'update', 'Edited')]
  state.ops[1].payload.base_updated_at = state.ops[0].payload.updated_at
  state.error = new Error('Offline')
  await service.push()
  assert.equal(state.ops.length, 2)
  state.error = null
  await service.push()
  assert.equal(state.server.size, 1)
  assert.equal(state.server.get('task').title, 'Edited')
  assert.equal(state.ops.length, 0)
})

test('an edit made during upload remains queued', async () => {
  const { state, service } = fixture()
  state.ops = [op(1)]
  state.duringWrite = () => {
    const edit = op(2, 'update', 'New edit')
    edit.payload.base_updated_at = state.ops[0].payload.updated_at
    state.ops.push(edit)
  }
  await service.push()
  assert.deepEqual(state.ops.map((entry) => entry.id), [2])
  state.duringWrite = null
  await service.push()
  assert.equal(state.server.get('task').title, 'New edit')
  assert.equal(state.ops.length, 0)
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
    withTransactionSync: (fn) => {
      native.exec('BEGIN')
      try { fn(); native.exec('COMMIT') }
      catch (err) { native.exec('ROLLBACK'); throw err }
    },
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

test('a lost response is acknowledged without repeating the write', async () => {
  const { state, service } = fixture()
  state.ops = [op(1)]
  state.loseResponse = true
  await service.push()
  assert.equal(state.ops.length, 1)
  assert.equal(state.server.size, 1)
  state.loseResponse = false
  await service.push()
  assert.equal(state.ops.length, 0)
  assert.equal(state.writes, 1)
})

test('conflicting remote edits are kept and do not block another task', async () => {
  const { state, service } = fixture()
  const edit = op(1, 'update', 'Local edit')
  edit.payload.base_updated_at = '2026-11-09T00:00:00Z'
  state.ops = [edit, { ...op(2), taskId: 'another' }]
  state.server.set('task', remote())
  await service.push()
  assert.equal(state.server.get('task').title, 'Remote')
  assert.equal(state.server.get('another').title, 'Task')
  assert.equal(state.ops.length, 1)
  assert.equal(state.ops[0].payload.title, 'Local edit')
  assert.equal(state.failedCount, 1)
  assert.deepEqual(Array.from(state.conflictIds), ['task'])
})

test('a change between the read and conditional write is preserved', async () => {
  const { state, service } = fixture()
  const row = remote()
  state.server.set('task', row)
  const edit = op(1, 'update', 'Local')
  edit.payload.base_updated_at = row.updated_at
  state.ops = [edit]
  state.duringWrite = () => state.server.set('task', { ...row, title: 'Concurrent edit', updated_at: '2026-11-11T12:00:00Z' })
  await service.push()
  assert.equal(state.server.get('task').title, 'Concurrent edit')
  assert.equal(state.ops.length, 1)
})

function repositoryFixture() {
  const { db, native, adapter } = sqliteFixture()
  const date = load('src/utils/date.ts', {})
  const clock = { now: new Date(2026, 10, 10, 23, 59) }
  let sequence = 0
  const repository = load('src/db/repository.ts', {
    '../store/authStore': { useAuthStore: { getState: () => ({ user: { id: 'me' } }) } },
    '../db/database': db,
    '../utils/date': {
      isDateKey: date.isDateKey,
      todayKey: (value = clock.now) => date.todayKey(value),
      isPastDate: (key) => date.isPastDate(key, clock.now),
    },
    '../utils/uuid': { uuidv4: () => `${String(++sequence).padStart(8, '0')}-0000-4000-8000-000000000000` },
    '../services/notificationService': {
      scheduleTaskNotification: async () => null, rescheduleTaskNotification: async () => null,
      cancelTaskNotifications: async () => {},
    },
  })
  return { db, native, adapter, clock, repository }
}

test('local date classification changes at local midnight', () => {
  const date = load('src/utils/date.ts', {})
  const before = new Date(2026, 10, 10, 23, 59, 59)
  const after = new Date(2026, 10, 11, 0, 0, 0)
  assert.equal(date.isPastDate('2026-11-10', before), false)
  assert.equal(date.isPastDate('2026-11-10', after), true)
  assert.equal(date.isPastDate('2026-11-11', after), false)
  assert.equal(date.isDateKey('2026-02-29'), false)
  assert.equal(date.isDateKey('2028-02-29'), true)
})

const plannedTask = (date, title = 'Plan') => ({
  title, taskDate: date, taskTime: '', isCompleted: false,
})

test('past rows are protected by single and bulk mutations', () => {
  const { db, native, clock, repository } = repositoryFixture()
  try {
    const past = repository.createTask(plannedTask('2026-11-10'))
    const next = repository.createTask(plannedTask('2026-11-12'))
    clock.now = new Date(2026, 10, 11, 0)
    assert.throws(() => repository.createTask(plannedTask('2026-11-10')), /read-only/)
    assert.equal(repository.updateTask(past.id, { status: 'completed' }), null)
    assert.equal(repository.updateTask(next.id, { taskDate: '2026-11-10' }), null)
    assert.equal(repository.deleteTask(past.id), false)
    repository.resetAllTasks()
    assert.equal(db.getTaskById(past.id).status, 'pending')
    assert.equal(db.getTaskById(next.id), null)
    assert.equal(db.getQueuedOps().length, 3)
  } finally { native.close() }
})

test('daily defaults preserve distinct templates, edits, and deletions across reloads', () => {
  const { db, native, adapter, repository } = repositoryFixture()
  const date = '2099-01-01'
  try {
    const template = repository.addDefaultTaskTemplate('Stretch', '')
    repository.addDefaultTaskTemplate('Stretch', '')
    repository.ensureDailyTasks('2026-11-09')
    assert.equal(db.getAllTasks('2026-11-09').length, 0)
    repository.ensureDailyTasks(date)
    const [first, second] = repository.getTasksForDate(date)
    repository.updateTask(first.id, { title: 'Date-specific title' })
    repository.deleteTask(second.id)
    repository.updateDefaultTaskTemplate(template.id, 'New default title', '')
    db.initDb(adapter)
    repository.ensureDailyTasks(date)
    assert.deepEqual(Array.from(repository.getTasksForDate(date), (task) => task.title), ['Date-specific title'])
    assert.equal(db.getQueuedOps().length, 4)
    repository.ensureDailyTasks('2099-01-02')
    assert.deepEqual(Array.from(repository.getTasksForDate('2099-01-02'), (task) => task.title), ['New default title', 'Stretch'])
  } finally { native.close() }
})

test('local write rolls back if enqueue fails', () => {
  const { db, native, repository } = repositoryFixture()
  try {
    native.exec("CREATE TRIGGER fail_enqueue BEFORE INSERT ON sync_queue BEGIN SELECT RAISE(ABORT, 'enqueue failed'); END")
    assert.throws(() => repository.createTask(plannedTask('2099-01-01')), /enqueue failed/)
    assert.equal(db.getAllTasks('2099-01-01').length, 0)
  } finally { native.close() }
})

test('conflict review keeps the server original and saves a past local edit as a current copy', () => {
  const { db, native, clock, repository } = repositoryFixture()
  try {
    const local = repository.createTask(plannedTask('2026-11-10', 'Local version'))
    clock.now = new Date(2026, 10, 11, 0)
    const row = db.getRawTaskById(local.id)
    const copy = repository.keepTaskConflictCopy(row, { ...row, title: 'Server version' })
    assert.equal(copy.title, 'Local version')
    assert.equal(copy.date, '2026-11-11')
    assert.equal(db.getRawTaskById(local.id).title, 'Server version')
    assert.deepEqual(Array.from(db.getQueuedOps(), (entry) => entry.task_id), [copy.id])
  } finally { native.close() }
})

test('connectivity state skips sync while offline and queued work uploads when sync resumes', async () => {
  const { state, service } = fixture()
  state.online = false
  state.ops = [op(1)]
  await service.syncAll()
  assert.equal(state.writes, 0)
  assert.equal(state.ops.length, 1)
  state.online = true
  await service.syncAll()
  assert.equal(state.writes, 1)
  assert.equal(state.ops.length, 0)
})

test('full reconciliation discovers older shared tasks and removes revoked cached shares', async () => {
  const { state, service } = fixture()
  state.rows.set('revoked', { ...remote('revoked'), owner_id: 'friend', is_shared: 1 })
  state.rows.set('mine', remote('mine'))
  state.remote = [{ ...remote('newly-shared'), owner_id: 'friend', is_shared: true }]
  state.cursor = '2026-12-01T00:00:00.000Z'
  await service.pull(true)
  assert.equal(state.rows.has('revoked'), false)
  assert.equal(state.rows.has('mine'), true)
  assert.equal(state.rows.get('newly-shared').is_shared, 1)
})

test('sharing checks the stored task locally and only sends for an eligible owner', async () => {
  let row = { id: 'task', owner_id: 'me', task_date: '2026-11-10', title: 'Saved title' }
  const sent = []
  const collab = load('src/lib/collab.ts', {
    './supabase': { supabase: { from: () => ({ insert: async (request) => { sent.push(request); return {} } }) } },
    '../db/database': { getTaskById: () => row },
    '../utils/date': { isPastDate: (key) => key < '2026-11-11' },
  })
  const request = { fromUid: 'me', toUid: 'friend', toEmail: '', taskId: 'task' }
  await assert.rejects(collab.sendCollabRequest(request), /unavailable/)
  row = { ...row, task_date: '2026-11-12', owner_id: 'another' }
  await assert.rejects(collab.sendCollabRequest(request), /unavailable/)
  row = { ...row, owner_id: 'me' }
  await collab.sendCollabRequest(request)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].task_title, 'Saved title')
  assert.equal(sent[0].status, 'pending')
})

test('an open edit sheet preserves a newer change to a field the user left unchanged', () => {
  const { db, native, repository } = repositoryFixture()
  try {
    const original = repository.createTask(plannedTask('2099-01-01', 'Original title'))
    db.upsertTask({ ...db.getRawTaskById(original.id), title: 'New title from sync' })
    const saved = repository.updateTask(original.id, { title: original.title, taskTime: '13:00' }, original)
    assert.equal(saved.title, 'New title from sync')
    assert.equal(saved.time, '13:00')
    assert.throws(() => repository.updateTask(original.id, { title: 'Conflicting title' }, original), /changed while/)
  } finally { native.close() }
})
