# koishi-plugin-adapter-pymchat

将 [pymchat](https://chat.yxinoo.cn) 接入 Koishi 的适配器插件，并通过 `pymchat.*` 指令暴露 pymchat 的账号、好友、消息、群组与表情包接口。

- 平台标识：`pymchat`
- API 文档：https://chat.yxinoo.cn/api/docs.html （Base URL：`https://api.yxinoo.cn`）

## 功能

- 使用账号密码或已有 token 登录，token 过期自动重新登录
- 长轮询接收私聊、群消息与公共频道消息，自动清理通知未读
- 支持发送文本与图片（图片元素以 URL 文本发送），私聊 2000 字、群聊 300 字自动切块
- 覆盖 pymchat 全部 34 个 API 端点的 `pymchat` 指令集
- 适配 Satori/Koishi 频道、好友、群组列表查询

## 安装

在 Koishi 插件市场搜索 `adapter-pymchat`，或：

```bash
npm i koishi-plugin-adapter-pymchat
```

在 `koishi.yml` 中启用并配置：

```yaml
plugins:
  adapter-pymchat:
    apiBase: https://api.yxinoo.cn
    username: your_username
    password: your_password
    waitSeconds: 15
    pollInterval: 1200
    enablePublic: false
    enableGroups: true
    skipHistory: true
    commandAuthority: 1
    debug: false
```

## 配置项

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `apiBase` | string | `https://api.yxinoo.cn` | API 根地址 |
| `username` | string | `''` | 登录用户名（使用 token 时可留空） |
| `password` | string | `''` | 登录密码（secret） |
| `token` | string | `''` | 已有 token（留空则用账号密码自动登录，secret） |
| `waitSeconds` | number | `15` | 长轮询等待秒数，0 表示普通轮询（最大 20） |
| `pollInterval` | number | `1200` | 轮询最小间隔（毫秒） |
| `enablePublic` | boolean | `false` | 是否接收公共频道消息 |
| `enableGroups` | boolean | `true` | 是否接收群消息 |
| `skipHistory` | boolean | `true` | 启动时跳过历史私聊/公共消息 |
| `selfId` | string | `''` | 强制指定机器人 user id（一般留空） |
| `commandAuthority` | number | `1` | `pymchat` 指令所需权限等级（0–4） |
| `debug` | boolean | `false` | 开启详细调试日志（API 请求/响应、连接与重试、错误原因） |

> 填了 `username`/`password` 时会自动登录并刷新 token；token 只保存在内存，不写入文件。
>
> `debug: true` 时会输出带 `[debug]` 前缀的详细日志；请求和响应中的 `password`、`token`、`api_key` 会自动脱敏。日志以 `info` 级别输出，无需调整 Koishi 日志级别。

## 频道 ID 约定

| 类型 | channelId | 说明 |
| --- | --- | --- |
| 私聊 | `private:<user_id>` | 用于 `bot.sendMessage` |
| 公共频道 | `public` | 需开启 `enablePublic` 才接收 |
| 群聊 | `<group_id>`（如 `482913`） | 也可写 `group:<group_id>` |

指令中的 `<target>` 参数支持：`private:<user_id>`、`user:<user_id>`、`public`、`group:<group_id>` 或直接写用户/群号。

## 指令

全部指令位于 `pymchat` 下，默认权限等级 1。

| 指令 | 说明 |
| --- | --- |
| `pymchat whoami` | 当前账号信息 |
| `pymchat users [-s <size>] [-p <page>]` | 用户搜索（每页条数、页码） |
| `pymchat captcha` | 获取注册验证码 |
| `pymchat register <username> <password> [--captcha] [--answer] [--device]` | 注册新账号（同 IP 有限制） |
| `pymchat refresh` | 刷新 token |
| `pymchat qrcode [--device] [--name]` | 获取扫码登录二维码 |
| `pymchat qrcode-status <qid>` | 查询扫码登录状态 |
| `pymchat friends [--since] [--wait]` | 好友列表与申请 |
| `pymchat friend <user_id>` | 好友详情 |
| `pymchat friend-add <target_id>` | 发送好友申请 |
| `pymchat friend-respond <request_id> <accept\|reject\|block>` | 处理好友申请 |
| `pymchat friend-del <user_id>` | 删除好友 |
| `pymchat say <target> <content>` | 发送私聊/公共/群消息 |
| `pymchat msg <message_id>` | 查看消息详情 |
| `pymchat history [--scope] [--friend] [--limit] [--since] [--wait]` | 查询消息历史 |
| `pymchat groups` | 我的群列表 |
| `pymchat group <group_id>` | 群详情与成员 |
| `pymchat group-create <name> [--approval]` | 创建群 |
| `pymchat group-join <group_id>` | 加群 |
| `pymchat group-leave <group_id>` | 退群 |
| `pymchat group-say <group_id> <content>` | 发送群消息 |
| `pymchat group-history <group_id> [--limit] [--since] [--wait]` | 群消息历史 |
| `pymchat group-approval <group_id> <on\|off>` | 开关入群审核 |
| `pymchat group-pending <group_id>` | 待审核申请列表 |
| `pymchat group-review <group_id> <user_id> <approve\|reject>` | 审核入群申请 |
| `pymchat group-kick <group_id> <user_id>` | 踢出成员 |
| `pymchat bqb [scope]` | 表情包列表（`mine`/`all`） |
| `pymchat bqb-get <code>` | 获取表情包链接 |
| `pymchat bqb-del <code>` | 删除表情包 |
| `pymchat bqb-fav <code>` | 收藏表情包 |
| `pymchat bqb-unfav <code>` | 取消收藏 |
| `pymchat notify [scope] [-w <wait>]` | 通知列表（`all`/`private`/`group`） |
| `pymchat notify-read <scope> [id]` | 标记通知已读 |

## 测试

```bash
npm test          # 构建并运行本地模拟 API 测试（test/local.cjs）
```

可选的真实接口只读烟测（不注册、不发送消息，账号密码走环境变量）：

```bash
PYMCHAT_USER=用户名 PYMCHAT_PASS=密码 node test/smoke.cjs
```

## 注意事项

- 群消息内容上限 300 字，私聊/公共消息上限 2000 字，超长会自动拆分成多条发送。
- 通知接口同一快照最多推送 2 次，适配器收到后会对私聊/群通知调用 `mark_read`。
- `skipHistory: true` 时会以启动时的最新私聊/公共消息为游标，仅派发之后的新消息。
- 本插件会注册 `pymchat` 根指令，如其它插件也占用同名指令，请只保留一个。
- 项目内 `test/smoke.cjs` 仅在本地使用，不会打进 npm 包的 `lib/`。

## 许可

MIT © 叹号大帝
