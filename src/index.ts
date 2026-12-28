import { Context, Schema } from 'koishi'
import { PLATFORM, PymchatBot } from './adapter'
import { registerCommands } from './commands'
import type { Config as PymchatConfig } from './types'

export const name = 'adapter-pymchat'
export const inject = { required: ['http'] }

export { PymchatAdapter, PymchatBot, PLATFORM } from './adapter'
export { PymchatApi, PymchatError } from './api'
export { L, zhCN, enUS, dictionaries } from './i18n'
export type { PymUser, PymMe, PymLogin, PymMessage, PymGroup, PymGroupMessage, PymBqb, PymFriend, PymNotificationItem } from './types'
export { solveCaptcha } from './commands'

export const Config: Schema<PymchatConfig> = Schema.object({
  apiBase: Schema.string().description('API 地址').default('https://api.yxinoo.cn'),
  username: Schema.string().description('登录用户名（使用 token 登录时可留空）').default(''),
  password: Schema.string().role('secret').description('登录密码').default(''),
  token: Schema.string().role('secret').description('已有 token（留空则用账号密码自动登录）').default(''),
  waitSeconds: Schema.natural().max(20).description('长轮询等待秒数，0 表示普通轮询').default(15),
  pollInterval: Schema.natural().description('轮询最小间隔（毫秒）').default(1200),
  enablePublic: Schema.boolean().description('接收公共频道消息（频道 ID 为 public）').default(false),
  enableGroups: Schema.boolean().description('接收群消息').default(true),
  skipHistory: Schema.boolean().description('启动时跳过历史消息').default(true),
  selfId: Schema.string().description('强制指定机器人 user id（一般留空）').default(''),
  commandAuthority: Schema.natural().max(4).description('指令所需权限等级').default(1),
  debug: Schema.boolean().description('开启详细调试日志（打印 API 请求/响应与错误原因）').default(false),
}) as Schema<PymchatConfig>

export function apply(ctx: Context, config: PymchatConfig) {
  const getBot = () => ctx.bots.find((bot) => bot.platform === PLATFORM && bot instanceof PymchatBot) as PymchatBot | undefined
  ctx.plugin(PymchatBot, config)
  registerCommands(ctx, getBot, config)
}
