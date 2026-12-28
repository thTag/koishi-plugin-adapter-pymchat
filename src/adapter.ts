import { Adapter, Bot, Context, h, Universal } from 'koishi'
import type { Config, PymGroupMessage, PymMessage } from './types'
import { PymchatApi, describeError } from './api'

export const PLATFORM = 'pymchat'
export const PUBLIC_CHANNEL = 'public'
export const PRIVATE_PREFIX = 'private:'
export const GROUP_PREFIX = 'group:'

export function privateChannelId(userId: string) {
  return PRIVATE_PREFIX + userId
}

export function chunkText(text: string, size: number): string[] {
  const chars = Array.from(text)
  const chunks: string[] = []
  for (let index = 0; index < chars.length; index += size) {
    chunks.push(chars.slice(index, index + size).join(''))
  }
  return chunks
}

function renderElement(element: any): string {
  const children = Array.isArray(element.children) ? element.children : []
  switch (element.type) {
    case 'text':
      return String(element.attrs.content == null ? '' : element.attrs.content)
    case 'at':
      return '@' + String(element.attrs.name || element.attrs.id || '')
    case 'sharp':
      return '#' + String(element.attrs.name || element.attrs.id || '')
    case 'image':
    case 'img':
      return element.attrs.url ? String(element.attrs.url) : '[图片]'
    case 'br':
      return '\n'
    case 'p':
      return children.map(renderElement).join('') + '\n'
    case 'a':
      return element.attrs.href ? String(element.attrs.href) : children.map(renderElement).join('')
    default:
      return children.map(renderElement).join('')
  }
}

export function stringifyFragment(fragment: h.Fragment): string {
  if (typeof fragment === 'string') {
    if (fragment.indexOf('<') === -1) return fragment
    try {
      return (h.parse(fragment) as any[]).map(renderElement).join('')
    } catch (error) {
      return fragment
    }
  }
  const elements = Array.isArray(fragment) ? fragment : [fragment]
  return elements.map(renderElement).join('')
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    if (signal && signal.aborted) return resolve()
    let onAbort: (() => void) | undefined
    const timer = setTimeout(() => {
      if (signal && onAbort) signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    if (signal) signal.addEventListener('abort', onAbort)
  })
}

function groupCursorCompare(left: string, right: string): number {
  const a = Number(left)
  const b = Number(right)
  if (Number.isFinite(a) && Number.isFinite(b)) return a - b
  return left < right ? -1 : left > right ? 1 : 0
}

export class PymchatBot extends Bot<any, Config> {
  api: PymchatApi
  private running = false
  private controller?: AbortController
  private loops: Promise<void>[] = []
  private privateSince: string | null = null
  private publicSince: string | null = null
  private groupCursors = new Map<string, string>()
  private seen = new Set<string>()
  private retryTimer?: ReturnType<typeof setTimeout>
  private retryDelay = 0
  private retryAttempt = 0

  constructor(ctx: Context, config: Config) {
    super(ctx, config, PLATFORM)
    this.api = new PymchatApi(ctx, config)
    this.selfId = config.selfId || ''
    this.userId = this.selfId
    ctx.plugin(PymchatAdapter, this)
    ctx.on('dispose', () => {
      this.stopLoops()
      this.clearRetry()
    })
  }

  private debug(format: string, ...args: any[]) {
    if (this.config.debug) this.logger.info('[debug] ' + format, ...args)
  }

  private get waitSeconds() {
    const wait = Number(this.config.waitSeconds || 0)
    if (!Number.isFinite(wait) || wait <= 0) return 0
    return Math.min(Math.max(Math.floor(wait), 1), 20)
  }

  private get minInterval() {
    const interval = Number(this.config.pollInterval || 0)
    if (!Number.isFinite(interval) || interval <= 0) return 1200
    return Math.max(Math.floor(interval), 100)
  }

  async begin() {
    this.debug('开始连接：apiBase=%s selfId=%s waitSeconds=%d pollInterval=%d enablePublic=%s enableGroups=%s skipHistory=%s', this.api.base, this.config.selfId || '(自动)', this.waitSeconds, this.minInterval, this.config.enablePublic, this.config.enableGroups, this.config.skipHistory)
    const me = await this.api.me()
    this.api.user = me
    if (!this.api.currentToken) this.api.setToken(me.api_key, me.expires_at)
    this.selfId = this.config.selfId || me.id
    this.userId = this.selfId
    this.user = {
      id: me.id,
      name: me.display_name || me.username,
      nick: me.display_name || me.username,
    }
    this.running = true
    this.retryDelay = 0
    this.retryAttempt = 0
    this.privateSince = null
    this.publicSince = null
    this.groupCursors.clear()
    this.seen.clear()
    this.debug('账号就绪：%s（%s）', me.username, me.id)

    if (this.config.skipHistory) {
      const latestPrivate = await this.api.messages({ scope: 'private', limit: 1 })
      this.privateSince = (latestPrivate.messages && latestPrivate.messages[0] && latestPrivate.messages[0].id) || null
      if (this.config.enablePublic) {
        const latestPublic = await this.api.messages({ scope: 'public', limit: 1 })
        this.publicSince = (latestPublic.messages && latestPublic.messages[0] && latestPublic.messages[0].id) || null
      }
      this.debug('已跳过历史：privateSince=%s publicSince=%s', this.privateSince || '(无)', this.publicSince || '(无)')
    }

    this.online()
    this.logger.info('已登录 %s（%s）', me.username, me.id)
    this.startLoops()
    this.debug('轮询已启动：私聊/通知%s', this.config.enablePublic ? '/公共频道' : '')
  }

  private startLoops() {
    if (this.controller) this.controller.abort()
    this.controller = new AbortController()
    const signal = this.controller.signal
    this.loops = [this.runLoop('私聊', () => this.pollPrivate(signal), signal), this.runLoop('通知', () => this.pollNotifications(signal), signal)]
    if (this.config.enablePublic) this.loops.push(this.runLoop('公共频道', () => this.pollPublic(signal), signal))
  }

  private async runLoop(label: string, task: () => Promise<boolean>, signal: AbortSignal) {
    while (this.running && !signal.aborted) {
      const started = Date.now()
      try {
        await task()
      } catch (error: any) {
        if (signal.aborted) break
        this.logger.warn('%s轮询出错：%s', label, error && error.message ? error.message : String(error))
        this.debug('%s轮询错误详情：\n%s', label, describeError(error))
        await sleep(Math.max(this.minInterval, 3000), signal)
        continue
      }
      if (signal.aborted) break
      const elapsed = Date.now() - started
      if (elapsed < this.minInterval) await sleep(this.minInterval - elapsed, signal)
    }
  }

  stopLoops() {
    this.running = false
    if (this.controller) {
      this.controller.abort()
      this.controller = undefined
    }
    this.loops = []
  }

  clearRetry() {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer)
      this.retryTimer = undefined
    }
  }

  scheduleRetry() {
    if (this.retryTimer || this.isActive) return
    if (!this.ctx.lifecycle.isActive) return
    this.retryDelay = this.retryDelay ? Math.min(this.retryDelay * 2, 300000) : 10000
    this.retryAttempt += 1
    this.debug('调度第 %d 次重连：%dms 后', this.retryAttempt, this.retryDelay)
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined
      if (!this.ctx.lifecycle.isActive) return
      this.debug('开始第 %d 次重连', this.retryAttempt)
      if (this.status === Universal.Status.OFFLINE) this.start()
    }, this.retryDelay)
  }

  private markSeen(key: string): boolean {
    if (this.seen.has(key)) return true
    this.seen.add(key)
    if (this.seen.size > 1000) {
      const first = this.seen.values().next().value
      if (first !== undefined) this.seen.delete(first)
    }
    return false
  }

  private async pollPrivate(signal: AbortSignal): Promise<boolean> {
    const hadSince = !!this.privateSince
    const data = await this.api.messages({
      scope: 'private',
      since: this.privateSince || undefined,
      limit: 100,
      wait: this.waitSeconds || undefined,
      signal,
    })
    const messages = (data.messages || []).slice()
    if (!hadSince) messages.reverse()
    let got = false
    for (const message of messages) {
      this.privateSince = message.id
      if (this.markSeen('message:' + message.id)) continue
      if (message.sender_id === this.selfId) continue
      this.dispatchPrivate(message)
      got = true
    }
    return got
  }

  private async pollPublic(signal: AbortSignal): Promise<boolean> {
    const hadSince = !!this.publicSince
    const data = await this.api.messages({
      scope: 'public',
      since: this.publicSince || undefined,
      limit: 100,
      wait: this.waitSeconds || undefined,
      signal,
    })
    const messages = (data.messages || []).slice()
    if (!hadSince) messages.reverse()
    let got = false
    for (const message of messages) {
      this.publicSince = message.id
      if (this.markSeen('message:' + message.id)) continue
      if (message.sender_id === this.selfId) continue
      this.dispatchPublic(message)
      got = true
    }
    return got
  }

  private async pollNotifications(signal: AbortSignal): Promise<boolean> {
    const data = await this.api.notifications({ scope: 'all', wait: this.waitSeconds || undefined, signal })
    let got = false
    for (const item of data.private || []) {
      if (!item.friend_id) continue
      await this.api.markRead({ scope: 'private', friend_id: item.friend_id }).catch((error) => {
        this.logger.warn('标记私聊已读失败（%s）：%s', item.friend_id, error && error.message ? error.message : String(error))
        this.debug('标记私聊已读失败详情：\n%s', describeError(error))
      })
    }
    for (const item of data.group || []) {
      if (!item.group_id) continue
      if (this.config.enableGroups) {
        const result = await this.fetchGroup(item.group_id, signal)
        if (result) got = true
      }
      await this.api.markRead({ scope: 'group', group_id: item.group_id }).catch((error) => {
        this.logger.warn('标记群已读失败（%s）：%s', item.group_id, error && error.message ? error.message : String(error))
        this.debug('标记群已读失败详情：\n%s', describeError(error))
      })
    }
    return got
  }

  private async fetchGroup(groupId: string, signal: AbortSignal): Promise<boolean> {
    let cursor = this.groupCursors.get(groupId)
    let got = false
    for (let page = 0; page < 10; page++) {
      if (signal.aborted) break
      const data = await this.api.groupMessages(groupId, {
        since: cursor === undefined ? undefined : cursor,
        limit: 100,
      })
      const messages = (data.messages || []).slice()
      if (cursor === undefined) messages.reverse()
      if (!messages.length) break
      for (const message of messages) {
        cursor = String(message.id)
        if (this.markSeen('group:' + groupId + ':' + message.id)) continue
        if (message.sender_id === this.selfId) continue
        this.dispatchGroup(groupId, message)
        got = true
      }
      this.groupCursors.set(groupId, cursor as string)
      if (messages.length < 100) break
    }
    return got
  }

  private dispatchPrivate(message: PymMessage) {
    const timestamp = (message.timestamp || Math.floor(Date.now() / 1000)) * 1000
    const session = this.session({
      type: 'message',
      timestamp,
      channel: { id: privateChannelId(message.sender_id), type: Universal.Channel.Type.DIRECT },
      user: { id: message.sender_id, name: message.sender_name || message.sender_id },
      message: {
        id: message.id,
        content: message.content,
        elements: [h.text(message.content)],
        timestamp,
      },
    })
    this.dispatch(session)
  }

  private dispatchPublic(message: PymMessage) {
    const timestamp = (message.timestamp || Math.floor(Date.now() / 1000)) * 1000
    const session = this.session({
      type: 'message',
      timestamp,
      channel: { id: PUBLIC_CHANNEL, type: Universal.Channel.Type.TEXT },
      guild: { id: PUBLIC_CHANNEL, name: '公共频道' },
      user: { id: message.sender_id, name: message.sender_name || message.sender_id },
      message: {
        id: message.id,
        content: message.content,
        elements: [h.text(message.content)],
        timestamp,
      },
    })
    this.dispatch(session)
  }

  private dispatchGroup(groupId: string, message: PymGroupMessage) {
    const timestamp = (message.timestamp || Math.floor(Date.now() / 1000)) * 1000
    const session = this.session({
      type: 'message',
      timestamp,
      channel: { id: groupId, type: Universal.Channel.Type.TEXT },
      guild: { id: groupId },
      user: { id: message.sender_id, name: message.sender_name || message.sender_id },
      message: {
        id: String(message.id),
        content: message.content,
        elements: [h.text(message.content)],
        timestamp,
      },
    })
    this.dispatch(session)
  }

  async sendMessage(channelId: string, content: h.Fragment, referrer?: any, options?: any): Promise<string[]> {
    const text = stringifyFragment(content).trim()
    if (!text) return []
    return this.sendTextToChannel(channelId, text)
  }

  async createMessage(channelId: string, content: h.Fragment, referrer?: any, options?: any): Promise<Universal.Message[]> {
    const text = stringifyFragment(content)
    const ids = await this.sendMessage(channelId, content, referrer, options)
    return ids.map((id) => ({
      id,
      channel: { id: channelId, type: channelId.startsWith(PRIVATE_PREFIX) ? Universal.Channel.Type.DIRECT : Universal.Channel.Type.TEXT },
      content: text,
    }))
  }

  private async sendTextToChannel(channelId: string, text: string): Promise<string[]> {
    if (channelId.startsWith(PRIVATE_PREFIX)) {
      const friendId = channelId.slice(PRIVATE_PREFIX.length)
      const ids: string[] = []
      for (const chunk of chunkText(text, 2000)) {
        const data = await this.api.sendMessage({ scope: 'private', content: chunk, recipient_id: friendId })
        ids.push(String(data.id))
      }
      return ids
    }
    if (channelId === PUBLIC_CHANNEL) {
      const ids: string[] = []
      for (const chunk of chunkText(text, 2000)) {
        const data = await this.api.sendMessage({ scope: 'public', content: chunk })
        ids.push(String(data.id))
      }
      return ids
    }
    const groupId = channelId.indexOf(GROUP_PREFIX) === 0 ? channelId.slice(GROUP_PREFIX.length) : channelId
    const ids: string[] = []
    for (const chunk of chunkText(text, 300)) {
      const data = await this.api.sendGroupMessage(groupId, chunk)
      ids.push(String(data.id))
    }
    return ids
  }

  async sendText(target: string, content: string): Promise<string[]> {
    const text = content.trim()
    if (!text) return []
    let channelId = target
    if (target === PUBLIC_CHANNEL) channelId = PUBLIC_CHANNEL
    else if (target.startsWith(PRIVATE_PREFIX) || target.startsWith(GROUP_PREFIX)) channelId = target
    else if (target.indexOf('user_') === 0) channelId = privateChannelId(target)
    return this.sendTextToChannel(channelId, text)
  }

  async createDirectChannel(userId: string): Promise<Universal.Channel> {
    return { id: privateChannelId(userId), type: Universal.Channel.Type.DIRECT }
  }

  async getGuildList(): Promise<Universal.List<Universal.Guild>> {
    const data = await this.api.groups()
    return {
      data: [{ id: PUBLIC_CHANNEL, name: '公共频道' }].concat(
        (data.groups || []).map((group: any) => ({ id: group.group_id, name: group.name })),
      ),
    }
  }

  async getGuild(guildId: string): Promise<Universal.Guild> {
    if (guildId === PUBLIC_CHANNEL) return { id: PUBLIC_CHANNEL, name: '公共频道' }
    const data = await this.api.group(guildId)
    return { id: data.group.group_id, name: data.group.name }
  }

  async getGuildMemberList(guildId: string): Promise<Universal.List<Universal.GuildMember>> {
    if (guildId === PUBLIC_CHANNEL) return { data: [] }
    const data = await this.api.group(guildId)
    return {
      data: (data.members || []).map((member) => ({
        user: { id: member.user_id, name: member.display_name || member.username, nick: member.display_name || member.username },
        name: member.display_name || member.username,
        nick: member.display_name || member.username,
      })),
    }
  }

  async getFriendList(): Promise<Universal.List<Universal.Friend>> {
    const data = await this.api.friends()
    return {
      data: (data.friends || []).map((friend) => ({
        user: { id: friend.id, name: friend.display_name || friend.username, nick: friend.display_name || friend.username },
        nick: friend.display_name || friend.username,
      })),
    }
  }

  async getChannel(channelId: string): Promise<Universal.Channel> {
    if (channelId === PUBLIC_CHANNEL) return { id: PUBLIC_CHANNEL, type: Universal.Channel.Type.TEXT, name: '公共频道' }
    if (channelId.startsWith(PRIVATE_PREFIX)) return { id: channelId, type: Universal.Channel.Type.DIRECT }
    return { id: channelId, type: Universal.Channel.Type.TEXT }
  }

  async getMessage(channelId: string, messageId: string): Promise<Universal.Message> {
    const data = await this.api.message(messageId)
    const message = data.message
    const timestamp = (message.timestamp || 0) * 1000
    return {
      id: message.id,
      channel: {
        id: channelId,
        type: channelId.startsWith(PRIVATE_PREFIX) ? Universal.Channel.Type.DIRECT : Universal.Channel.Type.TEXT,
      },
      user: { id: message.sender_id, name: message.sender_name || message.sender_id },
      content: message.content,
      elements: [h.text(message.content)],
      timestamp,
    }
  }
}

export class PymchatAdapter extends Adapter<any, PymchatBot> {
  constructor(ctx: Context, bot: PymchatBot) {
    super(ctx)
    this.fork(ctx as any, bot)
  }

  async connect(bot: PymchatBot) {
    try {
      await bot.begin()
    } catch (error: any) {
      const alive = bot.ctx.lifecycle.isActive
      if (alive) {
        bot.logger.warn('连接 PymChat 失败：%s', error && error.message ? error.message : String(error))
        if (bot.config.debug) bot.logger.info('[debug] 连接错误详情：\n%s', describeError(error))
      }
      bot.offline(error instanceof Error ? error : new Error(String(error)))
      bot.scheduleRetry()
    }
  }

  async disconnect(bot: PymchatBot) {
    bot.stopLoops()
    bot.clearRetry()
  }
}
