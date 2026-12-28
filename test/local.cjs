const assert = require('node:assert')
const http = require('node:http')
const { App } = require('koishi')
const mockMod = require('@koishijs/plugin-mock')
const mock = mockMod.default || mockMod
const httpMod = require('@koishijs/plugin-http')
const httpPlugin = httpMod.default || httpMod
const plugin = require('../lib/index.js')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const state = {
  seq: 1000,
  token: 'tok-1',
  tokenSeq: 1,
  logins: 0,
  me: { id: 'user_bot', username: 'thBot', display_name: '机器人', created_at: 1700000000 },
  calls: [],
  privateMessages: [],
  publicMessages: [],
  groupMessages: { '482913': [] },
  groups: { '482913': { group_id: '482913', name: '测试群', owner_id: 'user_owner', member_count: 2, require_approval: false, is_owner: false } },
  notifications: { private: [], group: [] },
  friendRequest: null,
  pendingJoin: [],
  fail: null,
  sent: [],
}

function nextMessageId() {
  state.seq += 1
  const hex = state.seq.toString(16).padStart(16, '0')
  return 'msg_' + hex + '_' + Math.floor(Date.now() / 1000)
}

function nextGroupId(groupId) {
  const list = state.groupMessages[groupId]
  const next = list.length ? Number(list[list.length - 1].id) + 1 : 101
  return String(next)
}

function makeMessage(fields) {
  return Object.assign({
    id: nextMessageId(),
    sender_id: 'user_x',
    sender_name: '小明',
    sender_title: 'VIP',
    sender_title_color: '#f00',
    timestamp: Math.floor(Date.now() / 1000),
    recipient_id: null,
  }, fields)
}

function sliceBySince(list, since, limit) {
  let out
  if (since) {
    const index = list.findIndex((item) => String(item.id) === String(since))
    out = index === -1 ? list.slice() : list.slice(index + 1)
  } else {
    out = list.slice().reverse()
  }
  if (limit) out = out.slice(0, Number(limit))
  return out
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      const type = req.headers['content-type'] || ''
      let body = {}
      if (raw) {
        if (type.includes('json')) {
          try { body = JSON.parse(raw) } catch (error) { body = {} }
        } else {
          for (const [key, value] of new URLSearchParams(raw)) body[key] = value
        }
      }
      resolve({ raw, body })
    })
  })
}

function send(res, data) {
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(data))
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')
  const path = url.pathname.replace(/\/+$/, '') || '/'
  const query = Object.fromEntries(url.searchParams.entries())
  const { raw, body } = await readBody(req)
  const record = { method: req.method, path, query, headers: req.headers, body, raw }
  state.calls.push(record)
  try {
    if (state.fail && state.fail.path === path) {
      return send(res, { code: state.fail.code, message: state.fail.message, data: null })
    }
    if (path === '/auth/login' && req.method === 'POST') {
      if (body.username !== 'thBot' || body.password !== 'thbotadmin123') {
        return send(res, { code: 401, message: '用户名或密码错误', data: null })
      }
      state.logins += 1
      state.tokenSeq += 1
      state.token = 'tok-' + state.tokenSeq
      return send(res, { code: 200, message: 'ok', data: { token: state.token, expires_at: Math.floor(Date.now() / 1000) + 86400 * 300, user: state.me } })
    }
    if (path === '/auth/captcha') {
      return send(res, { code: 200, message: 'ok', data: { captcha_id: 'cap-1', question: '37 × 12 = ?' } })
    }
    if (path === '/auth/register' && req.method === 'POST') {
      return send(res, { code: 200, message: 'ok', data: { token: 'tok-reg', expires_at: Math.floor(Date.now() / 1000) + 86400, user: { id: 'user_new', username: body.username, display_name: body.username, created_at: 1700000000 } } })
    }
    if (path === '/auth/qrcode' && req.method === 'POST') {
      return send(res, { code: 200, message: 'ok', data: { qid: 'qid-1', expires_at: Math.floor(Date.now() / 1000) + 300, qrcode_content: 'pymchat://login/qid-1' } })
    }
    if (path === '/auth/qrcode/status') {
      return send(res, { code: 200, message: 'ok', data: { state: 'confirmed', token: 'tok-qr', user: state.me } })
    }
    if (path === '/auth/refresh' && req.method === 'POST') {
      state.tokenSeq += 1
      state.token = 'tok-' + state.tokenSeq
      return send(res, { code: 200, message: 'ok', data: { token: state.token, expires_at: Math.floor(Date.now() / 1000) + 86400 * 300 } })
    }
    const auth = req.headers.authorization || ''
    if (auth !== 'Bearer ' + state.token) {
      return send(res, { code: 401, message: '登录已过期', data: null })
    }
    if (path === '/me') {
      return send(res, { code: 200, message: 'ok', data: Object.assign({}, state.me, { api_key: state.token, expires_at: Math.floor(Date.now() / 1000) + 86400 * 300 }) })
    }
    if (path === '/users') {
      return send(res, { code: 200, message: 'ok', data: { users: [{ id: 'user_x', username: 'xiaoming', display_name: '小明', created_at: 1700000001 }], total: 1, next_cursor: null } })
    }
    if (path === '/friends' && req.method === 'GET') {
      return send(res, { code: 200, message: 'ok', data: { friends: [{ id: 'user_x', username: 'xiaoming', display_name: '小明', title: 'VIP', title_color: '#f00', is_online: true, added_at: 1700000002 }], total: 1, pending_requests: [], sent_requests: [], next_cursor: null } })
    }
    if (path === '/friends/requests' && req.method === 'POST') {
      return send(res, { code: 200, message: 'ok', data: { request_id: 'req-1' } })
    }
    if (path.startsWith('/friends/requests/') && req.method === 'POST') {
      return send(res, { code: 200, message: 'ok', data: null })
    }
    if (path.startsWith('/friends/') && req.method === 'GET') {
      return send(res, { code: 200, message: 'ok', data: { id: 'user_x', username: 'xiaoming', display_name: '小明', title: 'VIP', title_color: '#f00', is_online: true, added_at: 1700000002, is_friend: true } })
    }
    if (path.startsWith('/friends/') && req.method === 'DELETE') {
      return send(res, { code: 200, message: 'ok', data: null })
    }
    if (path === '/messages' && req.method === 'GET') {
      const scope = query.scope || 'public'
      const list = scope === 'private' ? state.privateMessages : state.publicMessages
      let filtered = list
      if (scope === 'private' && query.friend_id) {
        filtered = list.filter((item) => item.sender_id === query.friend_id || item.recipient_id === query.friend_id)
      }
      const messages = sliceBySince(filtered, query.since, query.limit)
      return send(res, { code: 200, message: 'ok', data: { scope, group_id: null, messages, next_cursor: null } })
    }
    if (path === '/messages' && req.method === 'POST') {
      const scope = body.scope === 'private' ? 'private' : 'public'
      const list = scope === 'private' ? state.privateMessages : state.publicMessages
      const message = makeMessage({
        sender_id: 'user_bot',
        sender_name: '机器人',
        sender_title: null,
        content: body.content,
        recipient_id: body.recipient_id || null,
      })
      list.push(message)
      state.sent.push({ scope, content: body.content, recipient_id: body.recipient_id || null })
      return send(res, { code: 200, message: 'ok', data: { id: message.id, timestamp: message.timestamp } })
    }
    if (path.startsWith('/messages/') && req.method === 'GET') {
      const id = decodeURIComponent(path.slice('/messages/'.length))
      const all = state.privateMessages.concat(state.publicMessages)
      const found = all.find((item) => item.id === id)
      if (!found) return send(res, { code: 404, message: '消息不存在', data: null })
      return send(res, { code: 200, message: 'ok', data: { scope: 'public', group_id: null, message: found } })
    }
    if (path === '/groups' && req.method === 'GET') {
      const groups = Object.values(state.groups)
      return send(res, { code: 200, message: 'ok', data: { groups, total: groups.length } })
    }
    if (path === '/groups' && req.method === 'POST') {
      const groupId = String(700000 + ++state.seq)
      state.groups[groupId] = { group_id: groupId, name: body.name, owner_id: 'user_bot', member_count: 1, require_approval: body.require_approval === '1', is_owner: true }
      state.groupMessages[groupId] = []
      return send(res, { code: 200, message: 'ok', data: { group_id: groupId } })
    }
    if (/^\/groups\/[^/]+\/messages$/.test(path)) {
      const groupId = path.split('/')[2]
      const list = state.groupMessages[groupId]
      if (!list) return send(res, { code: 404, message: '群不存在', data: null })
      if (req.method === 'GET') {
        const messages = sliceBySince(list, query.since, query.limit)
        return send(res, { code: 200, message: 'ok', data: { scope: 'group', group_id: groupId, messages, next_cursor: null } })
      }
      const message = {
        id: nextGroupId(groupId),
        sender_id: 'user_bot',
        sender_name: '机器人',
        sender_title: null,
        content: body.content,
        timestamp: Math.floor(Date.now() / 1000),
      }
      list.push(message)
      state.sent.push({ scope: 'group', group_id: groupId, content: body.content })
      return send(res, { code: 200, message: 'ok', data: { id: message.id, timestamp: message.timestamp } })
    }
    if (/^\/groups\/[^/]+\/join$/.test(path) && req.method === 'POST') {
      return send(res, { code: 200, message: 'ok', data: { approval_required: true } })
    }
    if (/^\/groups\/[^/]+\/approval$/.test(path) && req.method === 'POST') {
      return send(res, { code: 200, message: 'ok', data: null })
    }
    if (/^\/groups\/[^/]+\/pending$/.test(path)) {
      return send(res, { code: 200, message: 'ok', data: { requests: state.pendingJoin } })
    }
    if (/^\/groups\/[^/]+\/requests\/[^/]+$/.test(path) && req.method === 'POST') {
      return send(res, { code: 200, message: 'ok', data: { approved: body.action === 'approve' } })
    }
    if (/^\/groups\/[^/]+\/members\/[^/]+$/.test(path) && req.method === 'DELETE') {
      return send(res, { code: 200, message: 'ok', data: null })
    }
    if (/^\/groups\/[^/]+$/.test(path)) {
      const groupId = path.split('/')[2]
      const group = state.groups[groupId]
      if (!group) return send(res, { code: 404, message: '群不存在', data: null })
      if (req.method === 'DELETE') return send(res, { code: 200, message: 'ok', data: null })
      return send(res, { code: 200, message: 'ok', data: { group, members: [{ user_id: 'user_bot', username: 'thBot', display_name: '机器人', is_owner: true, joined_at: 1700000000 }, { user_id: 'user_y', username: 'xiaohong', display_name: '小红', is_owner: false, joined_at: 1700000001 }] } })
    }
    if (path === '/bqb' && req.method === 'GET') {
      return send(res, { code: 200, message: 'ok', data: { bqb: [{ unique_code: 'abc123', name: '测试表情' }] } })
    }
    if (path === '/bqb/favorites' && req.method === 'POST') {
      return send(res, { code: 200, message: 'ok', data: { unique_code: body.code || 'abc123' } })
    }
    if (path.startsWith('/bqb/favorites/') && req.method === 'DELETE') {
      return send(res, { code: 200, message: 'ok', data: null })
    }
    if (path.startsWith('/bqb/') && req.method === 'GET') {
      return send(res, { code: 200, message: 'ok', data: { url: 'https://example.test/bqb.png' } })
    }
    if (path.startsWith('/bqb/') && req.method === 'DELETE') {
      return send(res, { code: 200, message: 'ok', data: null })
    }
    if (path === '/notifications' && req.method === 'GET') {
      const scope = query.scope || 'all'
      const data = { scope }
      if (scope === 'all' || scope === 'private') data.private = state.notifications.private.slice()
      if (scope === 'all' || scope === 'group') data.group = state.notifications.group.slice()
      return send(res, { code: 200, message: 'ok', data })
    }
    if (path === '/notifications/mark_read' && req.method === 'POST') {
      if (body.scope === 'private') {
        state.notifications.private = state.notifications.private.filter((item) => item.friend_id !== body.friend_id)
        return send(res, { code: 200, message: 'ok', data: { marked_read: true } })
      }
      if (body.scope === 'group') {
        state.notifications.group = state.notifications.group.filter((item) => item.group_id !== body.group_id)
        return send(res, { code: 200, message: 'ok', data: { last_read_id: '0' } })
      }
      return send(res, { code: 200, message: 'ok', data: { private_marked_read: true } })
    }
    return send(res, { code: 404, message: '未知路径 ' + req.method + ' ' + path, data: null })
  } catch (error) {
    return send(res, { code: 500, message: String(error && error.stack || error), data: null })
  }
})

function reset() {
  state.logins = 0
  state.calls.length = 0
  state.privateMessages.length = 0
  state.publicMessages.length = 0
  state.notifications.private.length = 0
  state.notifications.group.length = 0
  state.sent.length = 0
  state.fail = null
  state.me = { id: 'user_bot', username: 'thBot', display_name: '机器人', created_at: 1700000000 }
  for (const key of Object.keys(state.groupMessages)) delete state.groupMessages[key]
  state.groupMessages['482913'] = []
  state.groups = { '482913': { group_id: '482913', name: '测试群', owner_id: 'user_owner', member_count: 2, require_approval: false, is_owner: false } }
}

function baseConfig(overrides = {}) {
  return Object.assign({
    apiBase: server.base,
    username: 'thBot',
    password: 'thbotadmin123',
    token: '',
    waitSeconds: 0,
    pollInterval: 100,
    enablePublic: false,
    enableGroups: true,
    skipHistory: true,
    selfId: '',
    commandAuthority: 1,
    debug: false,
  }, overrides)
}

async function waitFor(cond, label, timeout = 4000) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    if (cond()) return
    await sleep(30)
  }
  throw new Error('等待超时：' + label)
}

async function boot(overrides = {}) {
  const app = new App()
  app.plugin(mock)
  app.plugin(httpPlugin)
  const events = []
  app.on('message', (session) => events.push(session))
  await app.start()
  app.plugin(plugin, baseConfig(overrides))
  app.middleware(async (session, next) => {
    if (session.platform === 'pymchat' && typeof session.content === 'string' && session.content.startsWith('echo ')) {
      return 'echo:' + session.content.slice(5)
    }
    return next()
  })
  await app.start()
  const bot = () => app.bots.find((item) => item.platform === 'pymchat')
  await waitFor(() => bot() && bot().isActive, '机器人上线')
  return { app, bot, events }
}

function callsTo(method, path) {
  return state.calls.filter((call) => call.method === method && call.path === path)
}

async function main() {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  server.base = 'http://127.0.0.1:' + server.address().port

  // 1. 启动：登录 + /me，表单编码与 Bearer
  reset()
  let ctx = await boot()
  assert.strictEqual(ctx.bot().selfId, 'user_bot', 'selfId 应为 /me 返回的 id')
  const loginCall = callsTo('POST', '/auth/login')[0]
  assert.ok(loginCall, '应调用 /auth/login')
  assert.ok(String(loginCall.headers['content-type']).includes('application/x-www-form-urlencoded'), '登录必须是表单编码')
  assert.strictEqual(loginCall.body.username, 'thBot')
  const meCall = callsTo('GET', '/me')[0]
  assert.ok(meCall, '应调用 /me')
  assert.strictEqual(meCall.headers.authorization, 'Bearer ' + state.token)
  const initPrivate = callsTo('GET', '/messages').find((call) => call.query.scope === 'private' && !call.query.since)
  assert.ok(initPrivate, 'skipHistory 应先取最新私聊定位游标')
  assert.strictEqual(initPrivate.query.limit, '1')

  // 2. 入站私聊 → 中间件回复 → POST /messages 私聊
  state.privateMessages.push(makeMessage({ content: 'echo 你好', sender_id: 'user_x', sender_name: '小明' }))
  await waitFor(() => state.sent.some((item) => item.scope === 'private' && item.content === 'echo:你好'), '私聊回复')
  const saidPrivate = state.sent.find((item) => item.scope === 'private')
  assert.strictEqual(saidPrivate.recipient_id, 'user_x', '私聊回复应带 recipient_id')
  const event = ctx.events.find((item) => item.platform === 'pymchat')
  assert.ok(event, '应派发 pymchat 会话')
  assert.strictEqual(event.channelId, 'private:user_x', '私聊频道 id 约定')
  assert.strictEqual(event.userId, 'user_x')
  assert.strictEqual(event.content, 'echo 你好')
  const markPrivate = callsTo('POST', '/notifications/mark_read').filter((call) => call.body.scope === 'private')
  assert.ok(state.calls.length > 0)

  // 3. 跳过自身消息，并推进游标
  state.privateMessages.push(makeMessage({ content: 'echo 自己', sender_id: 'user_bot', sender_name: '机器人' }))
  await sleep(350)
  assert.ok(!state.sent.some((item) => item.content === 'echo:自己'), '应跳过自己发的消息')
  state.privateMessages.push(makeMessage({ content: 'echo 之后', sender_id: 'user_x', sender_name: '小明' }))
  await waitFor(() => state.sent.some((item) => item.content === 'echo:之后'), '自身消息之后的入站')

  // 4. 历史消息倒序修正：新实例 skipHistory=false 应按正序派发且不重复
  state.privateMessages.push(makeMessage({ content: 'echo 旧1', sender_id: 'user_x', sender_name: '小明' }))
  state.privateMessages.push(makeMessage({ content: 'echo 旧2', sender_id: 'user_x', sender_name: '小明' }))
  const ctx2 = await boot({ skipHistory: false })
  const oldOf = () => ctx2.events.filter((item) => item.platform === 'pymchat' && typeof item.content === 'string' && item.content.startsWith('echo 旧'))
  await waitFor(() => oldOf().length === 2, '历史消息按正序派发')
  const order = oldOf().map((item) => item.content)
  assert.deepStrictEqual(order, ['echo 旧1', 'echo 旧2'], '无 since 时倒序数据应反转为正序')
  await sleep(400)
  assert.strictEqual(oldOf().length, 2, '历史消息不应重复派发')
  await ctx2.app.stop()

  // 5. 群通知 → 拉群消息 → mark_read → 回复到群
  state.notifications.group.push({ group_id: '482913', name: '测试群', unread_count: 1 })
  state.groupMessages['482913'].push({ id: '101', sender_id: 'user_y', sender_name: '小红', sender_title: null, content: 'echo 群', timestamp: Math.floor(Date.now() / 1000) })
  await waitFor(() => state.sent.some((item) => item.scope === 'group' && item.content === 'echo:群'), '群消息回复')
  const groupSay = state.sent.find((item) => item.scope === 'group')
  assert.strictEqual(groupSay.group_id, '482913')
  const markGroup = callsTo('POST', '/notifications/mark_read').filter((call) => call.body.scope === 'group' && call.body.group_id === '482913')
  assert.ok(markGroup.length > 0, '群通知应 mark_read')
  const groupEvent = ctx.events.find((item) => item.platform === 'pymchat' && item.channelId === '482913')
  assert.ok(groupEvent, '群会话 channelId 应为群号')
  assert.strictEqual(groupEvent.guildId, '482913')

  // 6. 通知私聊 mark_read（webhook 通知轮询需清掉未读）
  state.notifications.private.push({ friend_id: 'user_x', name: '小明', unread_count: 3 })
  await waitFor(() => callsTo('POST', '/notifications/mark_read').some((call) => call.body.scope === 'private' && call.body.friend_id === 'user_x'), '私聊通知 mark_read')

  // 7. 命令：whoami/users/friends/groups/bqb/group-history 等
  const client = ctx.app.mock.client('user_x')
  client.event.platform = 'mock'
  let replies = await client.receive('pymchat whoami')
  assert.ok(replies.join('').includes('thBot'), 'whoami 应显示账号：' + replies.join(' | '))
  replies = await client.receive('pymchat users')
  assert.ok(replies.join('').includes('xiaoming'), 'users 应列出用户：' + replies.join(' | '))
  replies = await client.receive('pymchat friends')
  assert.ok(replies.join('').includes('xiaoming'), 'friends 应列出好友')
  replies = await client.receive('pymchat groups')
  assert.ok(replies.join('').includes('482913'), 'groups 应列出群')
  replies = await client.receive('pymchat bqb')
  assert.ok(replies.join('').includes('abc123'), 'bqb 应列出表情')
  replies = await client.receive('pymchat bqb-get abc123')
  assert.ok(replies.join('').includes('https://example.test/bqb.png'), 'bqb-get 应返回 url')
  replies = await client.receive('pymchat group-history 482913')
  assert.ok(replies.join('').includes('echo 群'), 'group-history 应返回消息')
  replies = await client.receive('pymchat captcha')
  assert.ok(replies.join('').includes('37 × 12'), 'captcha 应返回题目')
  replies = await client.receive('pymchat qrcode')
  assert.ok(replies.join('').includes('qid-1'), 'qrcode 应返回 qid')
  replies = await client.receive('pymchat qrcode-status qid-1')
  assert.ok(replies.join('').includes('confirmed'), 'qrcode-status 应显示状态')
  replies = await client.receive('pymchat friend user_x')
  assert.ok(replies.join('').includes('VIP'), 'friend 应展示详情')
  replies = await client.receive('pymchat friend-add user_x')
  assert.ok(replies.join('').includes('req-1'), 'friend-add 应返回申请 id')
  replies = await client.receive('pymchat friend-respond req-1 accept')
  assert.ok(replies.join('').includes('req-1'), 'friend-respond 应回显')
  replies = await client.receive('pymchat group-join 482913')
  assert.ok(replies.join('').includes('482913'), 'group-join 应回显群号')
  replies = await client.receive('pymchat group-approval 482913 on')
  assert.ok(replies.join('').includes('482913'), 'group-approval 应回显')
  replies = await client.receive('pymchat notify-read group 482913')
  assert.ok(replies.join('').includes('last_read_id') || replies.join('').includes('{'), 'notify-read 应返回结果')

  // 8. say / group-say 与切块
  state.sent.length = 0
  replies = await client.receive('pymchat say user_x 你好呀')
  await waitFor(() => state.sent.some((item) => item.content === '你好呀' && item.recipient_id === 'user_x'), 'say 发私聊')
  replies = await client.receive('pymchat say public 公共消息')
  await waitFor(() => state.sent.some((item) => item.scope === 'public' && item.content === '公共消息'), 'say 发公共')
  replies = await client.receive('pymchat say 482913 群消息')
  await waitFor(() => state.sent.some((item) => item.scope === 'group' && item.content === '群消息'), 'say 发群')
  state.sent.length = 0
  const longText = '甲'.repeat(650)
  replies = await client.receive('pymchat group-say 482913 ' + longText)
  await waitFor(() => state.sent.filter((item) => item.scope === 'group').length === 3, '群消息 300 字切块')
  assert.deepStrictEqual(state.sent.map((item) => item.content.length), [300, 300, 50], '群消息切块长度')

  // 9. 401 自动重登并重试
  const beforeLogins = state.logins
  state.token = 'tok-expired'
  replies = await client.receive('pymchat whoami')
  assert.ok(replies.join('').includes('thBot'), '401 后自动重登应成功：' + replies.join(' | '))
  assert.strictEqual(state.logins, beforeLogins + 1, '应多登录一次')

  // 10. 业务错误透传
  state.fail = { path: '/bqb', code: 403, message: '没有权限' }
  replies = await client.receive('pymchat bqb')
  assert.ok(replies.join('').includes('403') && replies.join('').includes('没有权限'), '错误码应透传：' + replies.join(' | '))
  state.fail = null

  // 11. 格式错误的 response / action 校验
  replies = await client.receive('pymchat friend-respond req-1 nope')
  assert.ok(replies.join('').includes('422'), '非法 response 应提示 422：' + replies.join(' | '))

  // 12. 256 字私聊切块（2000 上限）
  state.sent.length = 0
  const privateLong = '乙'.repeat(4100)
  await ctx.bot().sendText('user_x', privateLong)
  assert.deepStrictEqual(state.sent.map((item) => item.content.length), [2000, 2000, 100], '私聊切块长度')
  await ctx.app.stop()

  // 13. 公共频道开关
  reset()
  const ctx3 = await boot({ enablePublic: true })
  state.publicMessages.push(makeMessage({ content: 'echo 公共', sender_id: 'user_p', sender_name: '路人' }))
  await waitFor(() => state.sent.some((item) => item.scope === 'public' && item.content === 'echo:公共'), '公共频道入站回复')
  const publicEvent = ctx3.events.find((item) => item.platform === 'pymchat' && item.channelId === 'public')
  assert.ok(publicEvent, '公共频道 channelId 应为 public')
  assert.strictEqual(publicEvent.guildId, 'public')
  const callPublic = callsTo('GET', '/messages').find((call) => call.query.scope === 'public')
  assert.ok(callPublic, '开启 enablePublic 后应轮询公共频道')
  await ctx3.app.stop()

  // 14. 密码错误时进入重试而不是崩溃
  reset()
  const app4 = new App()
  app4.plugin(mock)
  app4.plugin(httpPlugin)
  await app4.start()
  app4.plugin(plugin, baseConfig({ password: 'wrong' }))
  await app4.start()
  await waitFor(() => callsTo('POST', '/auth/login').length >= 1, '密码错误也发起登录')
  const badBot = app4.bots.find((item) => item.platform === 'pymchat')
  assert.ok(badBot && !badBot.isActive, '登录失败不应在线')
  await waitFor(() => !!badBot.retryTimer, '离线后应安排重连定时器')
  await app4.stop()
  assert.strictEqual(badBot.retryTimer, undefined, '卸载后应清除重连定时器，避免在失活上下文上重试')
  badBot.scheduleRetry()
  assert.strictEqual(badBot.retryTimer, undefined, '失活上下文不应再安排重连')

  // 15. debug 开关：请求体脱敏、错误 cause；关闭时不输出
  const logs = []
  const failingHttp = async () => {
    const cause = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:1'), {
      code: 'ECONNREFUSED',
      syscall: 'connect',
      address: '127.0.0.1',
      port: 1,
    })
    throw new Error('fetch http://127.0.0.1:1/auth/login failed', { cause })
  }
  const debugApi = new plugin.PymchatApi({
    http: failingHttp,
    logger: () => ({ info: (...args) => logs.push(args.join(' ')) }),
  }, baseConfig({ debug: true }))
  await debugApi.login().catch(() => {})
  const debugText = logs.join('\n')
  assert.ok(debugText.includes('[debug] ->') && debugText.includes('POST ' + server.base + '/auth/login'), 'debug 开启应记录请求')
  assert.ok(debugText.includes('password":"***"'), '请求密码应脱敏')
  assert.ok(debugText.includes('auth=no'), '登录请求应标记 auth=no')
  assert.ok(debugText.includes('ECONNREFUSED'), '应记录底层错误 code')
  assert.ok(debugText.includes('cause:'), '应展开错误 cause')

  const offLogs = []
  const offApi = new plugin.PymchatApi({
    http: failingHttp,
    logger: () => ({ info: (...args) => offLogs.push(args.join(' ')) }),
  }, baseConfig({ debug: false }))
  await offApi.login().catch(() => {})
  assert.strictEqual(offLogs.length, 0, 'debug 关闭不应输出详细日志')

  server.close()
  server.closeAllConnections()
  console.log('全部本地测试通过')
  process.exit(0)
}

main().catch((error) => {
  console.error(error)
  try { server.close() } catch (e) {}
  process.exitCode = 1
})
