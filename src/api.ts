import { Context } from 'koishi'
import type { Config } from './types'
import type {
  PymBqbList, PymCaptcha, PymFriendDetail, PymFriendsData, PymGroupDetail, PymGroupList,
  PymGroupMessageList, PymJoinRequest, PymJoinResult, PymLogin, PymMe, PymMessageDetail,
  PymMessageList, PymMessageSend, PymNotifications, PymQrcode, PymQrcodeStatus, PymUser, PymUsersPage,
} from './types'

export class PymchatError extends Error {
  code?: number
  path?: string

  constructor(message: string, code?: number, path?: string) {
    super(message)
    this.name = 'PymchatError'
    this.code = code
    this.path = path
  }
}

export type QueryValue = string | number | boolean | undefined | null

export interface RequestOptions {
  query?: Record<string, QueryValue>
  body?: Record<string, QueryValue>
  auth?: boolean
  signal?: AbortSignal
}

export class PymchatApi {
  expiresAt = 0
  user: PymUser | null = null
  private token: string | null
  private loginTask: Promise<string> | null = null

  constructor(private ctx: Context, private config: Config) {
    this.token = config.token ? config.token.trim() : null
  }

  get base() {
    return (this.config.apiBase || 'https://api.yxinoo.cn').replace(/\/+$/, '')
  }

  get currentToken() {
    return this.token
  }

  get canLogin() {
    return !!(this.config.username && this.config.password)
  }

  setToken(token: string | null, expiresAt = 0) {
    this.token = token
    this.expiresAt = expiresAt
  }

  async login(): Promise<PymLogin> {
    const data = await this.request<PymLogin>('POST', '/auth/login', {
      auth: false,
      body: { username: this.config.username, password: this.config.password },
    })
    this.token = data.token
    this.expiresAt = data.expires_at || 0
    this.user = data.user || null
    return data
  }

  private relogin(stale?: string | null): Promise<string> {
    if (!this.loginTask) {
      if (stale === undefined || this.token === stale) this.token = null
      if (this.token) return Promise.resolve(this.token)
      if (!this.canLogin) {
        return Promise.reject(new PymchatError('未登录：请在配置中填写 token 或账号密码', 401))
      }
      this.loginTask = this.login().then((data) => data.token).finally(() => {
        this.loginTask = null
      })
    }
    return this.loginTask
  }

  async request<T = any>(method: string, path: string, options: RequestOptions = {}, retried = false): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' }
    let usedToken: string | null = null
    if (options.auth !== false) {
      if (!this.token) {
        if (!this.canLogin) throw new PymchatError('未登录：请在配置中填写 token 或账号密码', 401, path)
        await this.relogin()
      }
      usedToken = this.token
      headers.Authorization = 'Bearer ' + usedToken
    }
    let data: URLSearchParams | undefined
    if (options.body) {
      data = new URLSearchParams()
      for (const key of Object.keys(options.body)) {
        const value = options.body[key]
        if (value === undefined || value === null) continue
        data.append(key, typeof value === 'boolean' ? (value ? '1' : '0') : String(value))
      }
      headers['Content-Type'] = 'application/x-www-form-urlencoded'
    }
    const params: Record<string, string> = {}
    if (options.query) {
      for (const key of Object.keys(options.query)) {
        const value = options.query[key]
        if (value === undefined || value === null || value === '') continue
        params[key] = String(value)
      }
    }
    const wait = Number(params.wait || 0)
    const timeout = Math.max(30000, (wait + 10) * 1000)
    let response
    try {
      response = await this.ctx.http(this.base + path, {
        method: method as any,
        params,
        headers,
        data,
        signal: options.signal,
        timeout,
        validateStatus: () => true,
      })
    } catch (error: any) {
      if (options.signal && options.signal.aborted) throw new PymchatError('请求已取消', undefined, path)
      throw new PymchatError('请求 ' + method + ' ' + path + ' 失败：' + (error && error.message ? error.message : String(error)), undefined, path)
    }
    const body: any = response.data
    if (response.status !== 200 || typeof body !== 'object' || body === null) {
      const text = typeof body === 'string' ? body.trim().slice(0, 200) : ''
      throw new PymchatError('HTTP ' + response.status + (text ? '：' + text : ''), undefined, path)
    }
    if (body.code !== 200) {
      const error = new PymchatError(String(body.message || '未知错误'), body.code, path)
      if (body.code === 401 && options.auth !== false && !retried && this.canLogin) {
        await this.relogin(usedToken)
        return this.request<T>(method, path, options, true)
      }
      throw error
    }
    return body.data as T
  }

  // ---------- auth ----------
  captcha() {
    return this.request<PymCaptcha>('GET', '/auth/captcha', { auth: false })
  }

  register(body: {
    username: string
    password: string
    agreement: string | number | boolean
    captcha_id: string
    captcha_answer: string | number
    device_id?: string
  }) {
    return this.request<PymLogin>('POST', '/auth/register', { auth: false, body })
  }

  qrcode(deviceId?: string, deviceName?: string) {
    return this.request<PymQrcode>('POST', '/auth/qrcode', {
      auth: false,
      body: { device_id: deviceId, device_name: deviceName },
    })
  }

  qrcodeStatus(qid: string) {
    return this.request<PymQrcodeStatus>('GET', '/auth/qrcode/status', { auth: false, query: { qid } })
  }

  refresh() {
    return this.request<{ token: string; expires_at: number }>('POST', '/auth/refresh')
  }

  me() {
    return this.request<PymMe>('GET', '/me')
  }

  users(params: { size?: QueryValue; page?: QueryValue; cursor?: QueryValue; limit?: QueryValue } = {}) {
    return this.request<PymUsersPage>('GET', '/users', { query: params })
  }

  // ---------- friends ----------
  friends(params: { since?: QueryValue; wait?: QueryValue } = {}) {
    return this.request<PymFriendsData>('GET', '/friends', { query: params })
  }

  addFriend(targetId: string) {
    return this.request<{ request_id: string }>('POST', '/friends/requests', { body: { target_id: targetId } })
  }

  respondFriendRequest(requestId: string, response: 'accept' | 'reject' | 'block') {
    return this.request<null>('POST', '/friends/requests/' + encodeURIComponent(requestId), { body: { response } })
  }

  friend(userId: string) {
    return this.request<PymFriendDetail>('GET', '/friends/' + encodeURIComponent(userId))
  }

  deleteFriend(userId: string) {
    return this.request<null>('DELETE', '/friends/' + encodeURIComponent(userId))
  }

  // ---------- messages ----------
  messages(params: { scope?: QueryValue; since?: QueryValue; limit?: QueryValue; friend_id?: QueryValue; wait?: QueryValue; signal?: AbortSignal } = {}) {
    const { signal, ...query } = params
    return this.request<PymMessageList>('GET', '/messages', { query, signal })
  }

  sendMessage(params: { scope: 'public' | 'private'; content: string; recipient_id?: string }) {
    return this.request<PymMessageSend>('POST', '/messages', { body: params })
  }

  message(messageId: string) {
    return this.request<PymMessageDetail>('GET', '/messages/' + encodeURIComponent(messageId))
  }

  // ---------- groups ----------
  groups(params: { since?: QueryValue } = {}) {
    return this.request<PymGroupList>('GET', '/groups', { query: params })
  }

  createGroup(name: string, requireApproval: boolean) {
    return this.request<{ group_id: string }>('POST', '/groups', {
      body: { name, require_approval: requireApproval },
    })
  }

  group(groupId: string) {
    return this.request<PymGroupDetail>('GET', '/groups/' + encodeURIComponent(groupId))
  }

  joinGroup(groupId: string) {
    return this.request<PymJoinResult>('POST', '/groups/' + encodeURIComponent(groupId) + '/join')
  }

  groupMessages(groupId: string, params: { since?: QueryValue; limit?: QueryValue; wait?: QueryValue; signal?: AbortSignal } = {}) {
    const { signal, ...query } = params
    return this.request<PymGroupMessageList>('GET', '/groups/' + encodeURIComponent(groupId) + '/messages', { query, signal })
  }

  sendGroupMessage(groupId: string, content: string) {
    return this.request<{ id: string | number; timestamp: number }>('POST', '/groups/' + encodeURIComponent(groupId) + '/messages', { body: { content } })
  }

  setGroupApproval(groupId: string, requireApproval: boolean) {
    return this.request<null>('POST', '/groups/' + encodeURIComponent(groupId) + '/approval', {
      body: { require_approval: requireApproval },
    })
  }

  groupPending(groupId: string) {
    return this.request<{ requests: PymJoinRequest[] }>('GET', '/groups/' + encodeURIComponent(groupId) + '/pending')
  }

  reviewGroupRequest(groupId: string, userId: string, action: 'approve' | 'reject') {
    return this.request<{ approved: boolean }>('POST', '/groups/' + encodeURIComponent(groupId) + '/requests/' + encodeURIComponent(userId), { body: { action } })
  }

  kickMember(groupId: string, userId: string) {
    return this.request<null>('DELETE', '/groups/' + encodeURIComponent(groupId) + '/members/' + encodeURIComponent(userId))
  }

  leaveGroup(groupId: string) {
    return this.request<null>('DELETE', '/groups/' + encodeURIComponent(groupId))
  }

  // ---------- bqb ----------
  bqb(scope: 'mine' | 'all') {
    return this.request<PymBqbList>('GET', '/bqb', { query: { scope } })
  }

  bqbUrl(code: string) {
    return this.request<{ url: string }>('GET', '/bqb/' + encodeURIComponent(code))
  }

  deleteBqb(code: string) {
    return this.request<null>('DELETE', '/bqb/' + encodeURIComponent(code))
  }

  favoriteBqb(code: string) {
    return this.request<{ unique_code: string }>('POST', '/bqb/favorites', { body: { code } })
  }

  unfavoriteBqb(code: string) {
    return this.request<null>('DELETE', '/bqb/favorites/' + encodeURIComponent(code))
  }

  // ---------- notifications ----------
  notifications(params: { scope?: QueryValue; wait?: QueryValue; signal?: AbortSignal } = {}) {
    const { signal, ...query } = params
    return this.request<PymNotifications>('GET', '/notifications', { query, signal })
  }

  markRead(params: { scope: 'public' | 'private' | 'group'; friend_id?: string; group_id?: string }) {
    return this.request<Record<string, any>>('POST', '/notifications/mark_read', { body: params })
  }
}
