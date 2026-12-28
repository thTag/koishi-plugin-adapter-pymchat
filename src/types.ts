export interface Config {
  apiBase: string
  username: string
  password: string
  token: string
  waitSeconds: number
  pollInterval: number
  enablePublic: boolean
  enableGroups: boolean
  skipHistory: boolean
  selfId: string
  commandAuthority: number
  debug: boolean
}

export interface PymUser {
  id: string
  username: string
  display_name: string
  avatar_url: string
  created_at: number
}

export interface PymMe extends PymUser {
  api_key: string
  expires_at: number
}

export interface PymLogin {
  token: string
  expires_at: number
  user: PymUser
}

export interface PymCaptcha {
  captcha_id: string
  question: string
}

export interface PymQrcode {
  qid: string
  expires_at: number
  qrcode_content: string
}

export interface PymQrcodeStatus {
  state: string
  token?: string
  user?: PymUser
}

export interface PymUsersPage {
  users: PymUser[]
  total: number
  next_cursor: string | null
}

export interface PymFriend {
  id: string
  username: string
  display_name: string
  title: string
  title_color: string
  is_online: boolean
  added_at: number
}

export interface PymFriendRequest {
  request_id: string
  from_id?: string
  from_name?: string
  to_id?: string
  to_name?: string
  timestamp: number
}

export interface PymFriendsData {
  friends: PymFriend[]
  total: number
  pending_requests: PymFriendRequest[]
  sent_requests: PymFriendRequest[]
  next_cursor: string | null
}

export interface PymFriendDetail extends PymFriend {
  is_friend: boolean
}

export interface PymMessage {
  id: string
  sender_id: string
  sender_name: string
  sender_title: string
  sender_title_color: string
  content: string
  timestamp: number
  recipient_id?: string
}

export interface PymMessageList {
  scope: string
  group_id: string
  messages: PymMessage[]
  next_cursor: string | null
}

export interface PymMessageSend {
  id: string
  timestamp: number
}

export interface PymMessageDetail {
  scope: string
  group_id: string
  message: PymMessage
}

export interface PymGroup {
  group_id: string
  name: string
  owner_id: string
  member_count: number
  is_owner: boolean
  require_approval: boolean
  created_at: number
}

export interface PymGroupMember {
  user_id: string
  username: string
  display_name: string
  is_owner: boolean
  joined_at: number
}

export interface PymGroupList {
  groups: PymGroup[]
  next_cursor: string | null
}

export interface PymGroupDetail {
  group: PymGroup
  members: PymGroupMember[]
}

export interface PymJoinResult {
  approval_required: boolean
}

export interface PymGroupMessage {
  id: string
  sender_id: string
  sender_name: string
  sender_title: string
  sender_title_color: string
  content: string
  timestamp: number
}

export interface PymGroupMessageList {
  scope: string
  group_id: string
  messages: PymGroupMessage[]
  next_cursor: string | null
}

export interface PymJoinRequest {
  request_id: string
  user_id: string
  nickname: string
  timestamp: number
}

export interface PymBqb {
  unique_code: string
  name: string
}

export interface PymBqbList {
  bqb: PymBqb[]
}

export interface PymNotificationItem {
  friend_id?: string
  group_id?: string
  name: string
  unread_count: number
}

export interface PymNotifications {
  scope: string
  private: PymNotificationItem[]
  group: PymNotificationItem[]
}
