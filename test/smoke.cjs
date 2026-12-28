// 只读冒烟测试：需要环境变量 PYMCHAT_USER / PYMCHAT_PASS（不写入仓库）
const { App } = require('koishi')
const httpMod = require('@koishijs/plugin-http')
const httpPlugin = httpMod.default || httpMod
const { PymchatApi } = require('../lib/api.js')

const apiBase = process.env.PYMCHAT_API_BASE || 'https://api.yxinoo.cn'
const username = process.env.PYMCHAT_USER
const password = process.env.PYMCHAT_PASS
if (!username || !password) {
  console.error('缺少环境变量 PYMCHAT_USER / PYMCHAT_PASS')
  process.exit(2)
}

async function main() {
  const app = new App()
  app.plugin(httpPlugin)
  await app.start()
  const api = new PymchatApi(app, { apiBase, username, password, token: '', waitSeconds: 0, pollInterval: 1000, enablePublic: false, enableGroups: true, skipHistory: true, selfId: '', commandAuthority: 1, debug: false })

  const login = await api.login()
  console.log('login: user=%s id=%s token=%s...', login.user.username, login.user.id, login.token.slice(0, 6))
  const me = await api.me()
  console.log('me: username=%s id=%s display_name=%s api_key=%s...', me.username, me.id, me.display_name, String(me.api_key || '').slice(0, 6))
  const users = await api.users({ size: 1 })
  console.log('users: total=%s sample=%s', users.total, (users.users || []).map((u) => u.username).join(','))
  const friends = await api.friends({ since: '', wait: undefined })
  console.log('friends: total=%s friends=%s pending=%s sent=%s', friends.total, (friends.friends || []).map((f) => f.username).join(','), (friends.pending_requests || []).length, (friends.sent_requests || []).length)
  const groups = await api.groups({})
  console.log('groups: count=%s groups=%s', (groups.groups || []).length, (groups.groups || []).map((g) => g.group_id + ':' + g.name).join(','))
  const bqb = await api.bqb('mine')
  console.log('bqb(mine): count=%s', (bqb.bqb || []).length)
  const notifications = await api.notifications({ scope: 'all' })
  console.log('notifications: private=%s group=%s', (notifications.private || []).length, (notifications.group || []).length)
  const publicMessages = await api.messages({ scope: 'public', limit: 2 })
  console.log('public messages: count=%s', (publicMessages.messages || []).length)
  const privateMessages = await api.messages({ scope: 'private', limit: 2 })
  console.log('private messages: count=%s', (privateMessages.messages || []).length)
  await app.stop()
  console.log('只读冒烟通过')
}

main().catch((error) => {
  console.error('冒烟失败：', error && error.message || error)
  process.exitCode = 1
})
