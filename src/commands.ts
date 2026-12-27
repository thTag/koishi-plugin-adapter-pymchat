import { Context, Session } from 'koishi'
import type { PymchatBot } from './adapter'
import { PymchatError } from './api'
import { L } from './i18n'
import type { Config } from './types'

function fmtTime(seconds?: number): string {
  if (!seconds) return '-'
  const date = new Date(seconds * 1000)
  if (Number.isNaN(date.getTime())) return String(seconds)
  return date.toISOString().replace('T', ' ').slice(0, 19)
}

function yesNo(session: Session, value: unknown) {
  return L(session, value ? 'common.yes' : 'common.no')
}

function none(session: Session, lines: string[]) {
  return lines.length ? lines.join('\n') : L(session, 'common.none')
}

function fmtUserLine(user: any): string {
  const name = user.display_name || user.username || user.id || '-'
  const username = user.username || '-'
  return '· ' + name + ' (@' + username + ') ' + (user.id || '')
}

function fmtMessageLine(message: any): string {
  const head = '[' + fmtTime(message.timestamp) + '] ' + (message.sender_name || message.sender_id || '?')
  return head + ': ' + (message.content || '') + ' (' + (message.id || '') + ')'
}

export function solveCaptcha(question: string): string | null {
  const match = /(-?\d+)\s*([+\-*xX×÷/])\s*(-?\d+)/.exec(question || '')
  if (!match) return null
  const left = Number(match[1])
  const right = Number(match[3])
  switch (match[2]) {
    case '+':
      return String(left + right)
    case '-':
      return String(left - right)
    case '*':
    case 'x':
    case 'X':
    case '×':
      return String(left * right)
    case '/':
    case '÷':
      return right === 0 ? null : String(Math.trunc(left / right))
  }
  return null
}

export function registerCommands(ctx: Context, getBot: () => PymchatBot | undefined, config: Config) {
  const authority = config.commandAuthority || 1
  const pymchat = ctx.command('pymchat', L(null, 'desc.pymchat'), { authority })

  const wrap = <A extends any[]>(
    fn: (session: Session, bot: PymchatBot, argv: any, ...args: A) => Promise<string> | string,
  ) => {
    return async (argv: any, ...args: A) => {
      const session = argv.session as Session
      const bot = getBot()
      if (!bot) return L(session, 'error.noBot')
      try {
        return await fn(session, bot, argv, ...args)
      } catch (error: any) {
        if (error instanceof PymchatError) {
          return L(session, 'error.api', error.code == null ? '-' : error.code, error.message)
        }
        return L(session, 'error.unknown', error && error.message ? error.message : String(error))
      }
    }
  }

  const sub = (def: string, key: string, extra?: { authority?: number }) => {
    return pymchat.subcommand('.' + def, L(null, 'desc.' + key), Object.assign({ authority }, extra || {}))
  }

  // ---------- auth ----------
  sub('whoami', 'whoami').action(wrap(async (session, bot) => {
    const me = await bot.api.me()
    return L(session, 'whoami.result', me.username, me.display_name || me.username, me.id, fmtTime(me.created_at), fmtTime(me.expires_at))
  }))

  sub('users', 'users')
    .option('size', '-s <size:number> 每页条数')
    .option('page', '-p <page:number> 页码')
    .action(wrap(async (session, bot, argv) => {
      const data = await bot.api.users({ size: argv.options.size, page: argv.options.page })
      const lines = (data.users || []).map(fmtUserLine)
      return L(session, 'users.result', data.total || 0, argv.options.page || 1, none(session, lines))
    }))

  sub('captcha', 'captcha').action(wrap(async (session, bot) => {
    const data = await bot.api.captcha()
    return L(session, 'captcha.result', data.captcha_id, data.question)
  }))

  sub('register <username> <password>', 'register')
    .option('captcha', '--captcha <id:string> 验证码 id（可选）')
    .option('answer', '--answer <answer:string> 验证码答案（可选）')
    .option('device', '--device <device:string> 设备标识（可选）')
    .action(wrap(async (session, bot, argv, username: string, password: string) => {
      let captchaId = argv.options.captcha
      let answer = argv.options.answer
      if (!captchaId || !answer) {
        const captcha = await bot.api.captcha()
        captchaId = captcha.captcha_id
        answer = solveCaptcha(captcha.question)
        if (!answer) throw new PymchatError('无法解析验证码题目：' + captcha.question, 422)
      }
      const data = await bot.api.register({
        username,
        password,
        agreement: 1,
        captcha_id: captchaId,
        captcha_answer: answer,
        device_id: argv.options.device,
      })
      bot.api.setToken(data.token, data.expires_at)
      bot.api.user = data.user
      return L(session, 'register.result', data.user.username, data.user.display_name || data.user.username, data.user.id)
    }))

  sub('refresh', 'refresh').action(wrap(async (session, bot) => {
    const data = await bot.api.refresh()
    bot.api.setToken(data.token, data.expires_at)
    return L(session, 'refresh.result', fmtTime(data.expires_at))
  }))

  sub('qrcode', 'qrcode')
    .option('device', '--device <id:string> 设备标识')
    .option('name', '--name <name:string> 设备名')
    .action(wrap(async (session, bot, argv) => {
      const data = await bot.api.qrcode(argv.options.device, argv.options.name)
      return L(session, 'qrcode.result', data.qid, data.qrcode_content, fmtTime(data.expires_at))
    }))

  sub('qrcode-status <qid>', 'qrcodeStatus').action(wrap(async (session, bot, argv, qid: string) => {
    const data = await bot.api.qrcodeStatus(qid)
    let extra = ''
    if (data.token) {
      bot.api.setToken(data.token, 0)
      const user = data.user
      extra = L(session, 'qrcodeStatus.confirmed', user ? user.username : '-', user ? user.display_name || user.username : '-')
    }
    return L(session, 'qrcodeStatus.result', data.state, extra)
  }))

  // ---------- friends ----------
  sub('friends', 'friends')
    .option('since', '--since <ts:number> 只看该时间之后的变更')
    .option('wait', '-w <seconds:number> 长轮询秒数')
    .action(wrap(async (session, bot, argv) => {
      const data = await bot.api.friends({ since: argv.options.since, wait: argv.options.wait })
      const friendLines = (data.friends || []).map((friend) => {
        return '· ' + (friend.is_online ? '●' : '○') + ' ' + (friend.display_name || friend.username) +
          ' (@' + friend.username + ') ' + friend.id + (friend.title ? ' [' + friend.title + ']' : '')
      })
      const pendingLines = (data.pending_requests || []).map((request) => {
        return '· ' + request.request_id + ' 来自 ' + (request.from_name || '-') + ' (' + (request.from_id || '-') + ')'
      })
      const sentLines = (data.sent_requests || []).map((request) => {
        return '· ' + request.request_id + ' 发给 ' + (request.to_name || '-') + ' (' + (request.to_id || '-') + ')'
      })
      return L(
        session,
        'friends.result',
        data.total || 0,
        none(session, friendLines),
        (data.pending_requests || []).length,
        none(session, pendingLines),
        (data.sent_requests || []).length,
        none(session, sentLines),
      )
    }))

  sub('friend <user_id>', 'friend').action(wrap(async (session, bot, argv, userId: string) => {
    const user = await bot.api.friend(userId)
    return L(
      session,
      'friend.result',
      user.id,
      user.display_name || user.username,
      user.username,
      user.title || '-',
      yesNo(session, user.is_online),
      yesNo(session, user.is_friend),
      fmtTime(user.added_at),
    )
  }))

  sub('friend-add <target_id>', 'friendAdd').action(wrap(async (session, bot, argv, targetId: string) => {
    const data = await bot.api.addFriend(targetId)
    return L(session, 'friendAdd.result', data.request_id)
  }))

  sub('friend-respond <request_id> <response>', 'friendRespond').action(wrap(async (session, bot, argv, requestId: string, response: string) => {
    if (['accept', 'reject', 'block'].indexOf(response) === -1) {
      throw new PymchatError('response 必须是 accept、reject 或 block', 422)
    }
    await bot.api.respondFriendRequest(requestId, response as 'accept' | 'reject' | 'block')
    return L(session, 'friendRespond.result', response, requestId)
  }))

  sub('friend-del <user_id>', 'friendDel').action(wrap(async (session, bot, argv, userId: string) => {
    await bot.api.deleteFriend(userId)
    return L(session, 'friendDel.result', userId)
  }))

  // ---------- messages ----------
  sub('say <target> <content:text>', 'say').action(wrap(async (session, bot, argv, target: string, content: string) => {
    const ids = await bot.sendText(target, content)
    return L(session, 'say.result', ids.join(', ') || '-')
  }))

  sub('msg <message_id>', 'msg').action(wrap(async (session, bot, argv, messageId: string) => {
    const data = await bot.api.message(messageId)
    const message = data.message
    return L(
      session,
      'msg.result',
      message.id,
      data.scope,
      message.sender_name || message.sender_id,
      message.sender_title ? '[' + message.sender_title + ']' : '',
      fmtTime(message.timestamp),
      message.content,
    )
  }))

  sub('history', 'history')
    .option('scope', '--scope <scope:string> public 或 private（默认 private）')
    .option('friend', '--friend <friend_id:string> 私聊对象 id')
    .option('limit', '--limit <limit:number> 条数')
    .option('since', '--since <since:string> 起始消息 id 或时间戳')
    .option('wait', '-w <seconds:number> 长轮询秒数')
    .action(wrap(async (session, bot, argv) => {
      const scope = argv.options.scope === 'public' ? 'public' : 'private'
      const data = await bot.api.messages({
        scope,
        friend_id: argv.options.friend,
        limit: argv.options.limit,
        since: argv.options.since,
        wait: argv.options.wait,
      })
      const lines = (data.messages || []).map(fmtMessageLine)
      return L(session, 'history.result', (data.messages || []).length, scope, none(session, lines))
    }))

  // ---------- groups ----------
  sub('groups', 'groups').action(wrap(async (session, bot) => {
    const data = await bot.api.groups()
    const lines = (data.groups || []).map((group) => {
      return '· ' + group.group_id + '「' + group.name + '」 ' + group.member_count + ' 人' +
        (group.is_owner ? '（群主）' : '') + ' 审核:' + (group.require_approval ? '开' : '关')
    })
    return L(session, 'groups.result', (data.groups || []).length, none(session, lines))
  }))

  sub('group <group_id>', 'group').action(wrap(async (session, bot, argv, groupId: string) => {
    const data = await bot.api.group(groupId)
    const group = data.group
    const members = (data.members || []).map((member) => {
      return '· ' + (member.display_name || member.username) + ' (@' + member.username + ') ' + member.user_id + (member.is_owner ? '（群主）' : '')
    })
    return L(
      session,
      'group.result',
      group.group_id,
      group.name,
      group.owner_id,
      group.member_count,
      yesNo(session, group.require_approval),
      none(session, members),
    )
  }))

  sub('group-create <name>', 'groupCreate')
    .option('approval', '--approval 需要入群审核')
    .action(wrap(async (session, bot, argv, name: string) => {
      const data = await bot.api.createGroup(name, !!argv.options.approval)
      return L(session, 'groupCreate.result', data.group_id)
    }))

  sub('group-join <group_id>', 'groupJoin').action(wrap(async (session, bot, argv, groupId: string) => {
    const data = await bot.api.joinGroup(groupId)
    return L(session, 'groupJoin.result', groupId, yesNo(session, data && data.approval_required))
  }))

  sub('group-leave <group_id>', 'groupLeave').action(wrap(async (session, bot, argv, groupId: string) => {
    await bot.api.leaveGroup(groupId)
    return L(session, 'groupLeave.result', groupId)
  }))

  sub('group-say <group_id> <content:text>', 'groupSay').action(wrap(async (session, bot, argv, groupId: string, content: string) => {
    const ids = await bot.sendText(groupId, content)
    return L(session, 'groupSay.result', ids.join(', ') || '-')
  }))

  sub('group-history <group_id>', 'groupHistory')
    .option('limit', '--limit <limit:number> 条数')
    .option('since', '--since <since:string> 起始消息 id')
    .option('wait', '-w <seconds:number> 长轮询秒数')
    .action(wrap(async (session, bot, argv, groupId: string) => {
      const data = await bot.api.groupMessages(groupId, {
        limit: argv.options.limit,
        since: argv.options.since,
        wait: argv.options.wait,
      })
      const lines = (data.messages || []).map(fmtMessageLine)
      return L(session, 'groupHistory.result', (data.messages || []).length, none(session, lines))
    }))

  sub('group-approval <group_id> <state>', 'groupApproval').action(wrap(async (session, bot, argv, groupId: string, state: string) => {
    const lower = String(state).toLowerCase()
    const truthy = ['on', '1', 'true', 'yes', '开']
    const falsy = ['off', '0', 'false', 'no', '关']
    if (truthy.indexOf(lower) === -1 && falsy.indexOf(lower) === -1) {
      throw new PymchatError('state 必须是 on 或 off', 422)
    }
    const enabled = truthy.indexOf(lower) !== -1
    await bot.api.setGroupApproval(groupId, enabled)
    return L(session, 'groupApproval.result', groupId, yesNo(session, enabled))
  }))

  sub('group-pending <group_id>', 'groupPending').action(wrap(async (session, bot, argv, groupId: string) => {
    const data = await bot.api.groupPending(groupId)
    const requests = data.requests || []
    const lines = requests.map((item) => '· ' + item.user_id + ' ' + (item.nickname || '') + ' (' + item.request_id + ')')
    return L(session, 'groupPending.result', requests.length, none(session, lines))
  }))

  sub('group-review <group_id> <user_id> <action>', 'groupReview').action(wrap(async (session, bot, argv, groupId: string, userId: string, action: string) => {
    const lower = String(action).toLowerCase()
    if (lower !== 'approve' && lower !== 'reject') throw new PymchatError('action 必须是 approve 或 reject', 422)
    const data = await bot.api.reviewGroupRequest(groupId, userId, lower as 'approve' | 'reject')
    return L(session, 'groupReview.result', groupId + ' ' + userId + ' ' + lower + ' approved=' + !!(data && data.approved))
  }))

  sub('group-kick <group_id> <user_id>', 'groupKick').action(wrap(async (session, bot, argv, groupId: string, userId: string) => {
    await bot.api.kickMember(groupId, userId)
    return L(session, 'groupKick.result', groupId + ' ' + userId)
  }))

  // ---------- bqb ----------
  sub('bqb [scope]', 'bqb').action(wrap(async (session, bot, argv, scope?: string) => {
    const resolved = scope === 'all' ? 'all' : 'mine'
    const data = await bot.api.bqb(resolved)
    const list = data.bqb || []
    const lines = list.map((item) => '· ' + item.unique_code + ' ' + (item.name || ''))
    const shown = lines.slice(0, 50)
    let text = L(session, 'bqb.result', list.length, none(session, shown))
    if (lines.length > shown.length) text += '\n…'
    return text
  }))

  sub('bqb-get <code>', 'bqbGet').action(wrap(async (session, bot, argv, code: string) => {
    const data = await bot.api.bqbUrl(code)
    return L(session, 'bqbGet.result', code, data.url)
  }))

  sub('bqb-del <code>', 'bqbDel').action(wrap(async (session, bot, argv, code: string) => {
    await bot.api.deleteBqb(code)
    return L(session, 'bqbDel.result', code)
  }))

  sub('bqb-fav <code>', 'bqbFav').action(wrap(async (session, bot, argv, code: string) => {
    const data = await bot.api.favoriteBqb(code)
    return L(session, 'bqbFav.result', data.unique_code)
  }))

  sub('bqb-unfav <code>', 'bqbUnfav').action(wrap(async (session, bot, argv, code: string) => {
    await bot.api.unfavoriteBqb(code)
    return L(session, 'bqbUnfav.result', code)
  }))

  // ---------- notifications ----------
  sub('notify [scope]', 'notify')
    .option('wait', '-w <seconds:number> 长轮询秒数')
    .action(wrap(async (session, bot, argv, scope?: string) => {
      const resolved = scope === 'private' || scope === 'group' ? scope : 'all'
      const data = await bot.api.notifications({ scope: resolved, wait: argv.options.wait })
      const privateLines = (data.private || []).map((item) => {
        return '· ' + (item.name || '-') + ' ' + (item.friend_id || '') + ' 未读 ' + item.unread_count
      })
      const groupLines = (data.group || []).map((item) => {
        return '· ' + (item.name || '-') + ' ' + (item.group_id || '') + ' 未读 ' + item.unread_count
      })
      return L(
        session,
        'notify.result',
        (data.private || []).length,
        none(session, privateLines),
        (data.group || []).length,
        none(session, groupLines),
      )
    }))

  sub('notify-read <scope> [id]', 'notifyRead').action(wrap(async (session, bot, argv, scope: string, id?: string) => {
    if (scope === 'private') {
      const data = await bot.api.markRead({ scope: 'private', friend_id: id })
      return L(session, 'notifyRead.result', JSON.stringify(data))
    }
    if (scope === 'group') {
      const data = await bot.api.markRead({ scope: 'group', group_id: id })
      return L(session, 'notifyRead.result', JSON.stringify(data))
    }
    if (scope === 'public') {
      const data = await bot.api.markRead({ scope: 'public' })
      return L(session, 'notifyRead.result', JSON.stringify(data))
    }
    throw new PymchatError('scope 必须是 private、group 或 public', 422)
  }))
}
