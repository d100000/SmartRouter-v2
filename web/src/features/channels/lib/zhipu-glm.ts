/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import dayjs from 'dayjs'

import { CHANNEL_TYPE_ZHIPU, CHANNEL_TYPE_ZHIPU_V4 } from '../constants'
import type { Channel, ChannelSubscription } from '../types'

const ZHIPU_OPEN_PLATFORM_HOSTS = new Set(['open.bigmodel.cn', 'bigmodel.cn'])

/** How many days before its renewal an unpaid plan needs attention. */
const RENEWAL_WARNING_DAYS = 7

/**
 * Whether a channel relays to Zhipu's mainland open platform (bigmodel.cn)
 * with its own key, whose balance query reads the GLM plan and credits: a
 * Zhipu channel on the default address or the GLM Coding Plan, or a channel of
 * any type whose base URL is on bigmodel.cn. The international platform
 * (z.ai) and relays are not. Mirrors `isZhipuGLMChannel` in
 * controller/channel_billing_zhipu.go.
 */
export function isZhipuGlmChannel(
  channel: Pick<Channel, 'type' | 'base_url'>
): boolean {
  const baseURL = channel.base_url?.trim() ?? ''
  if (
    (channel.type === CHANNEL_TYPE_ZHIPU ||
      channel.type === CHANNEL_TYPE_ZHIPU_V4) &&
    (baseURL === '' || baseURL === 'glm-coding-plan')
  ) {
    return true
  }
  let url: URL
  try {
    url = new URL(baseURL)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false
  return ZHIPU_OPEN_PLATFORM_HOSTS.has(url.hostname.toLowerCase())
}

/**
 * Whether a plan needs the operator: it is not active, or its renewal is
 * unpaid and due within RENEWAL_WARNING_DAYS days of `now`.
 */
export function subscriptionNeedsAttention(
  subscription: ChannelSubscription,
  now: Date = new Date()
): boolean {
  if (subscription.status !== 'VALID') return true
  if (!subscription.payment_pending || !subscription.next_renew_date) {
    return false
  }
  const renewal = dayjs(subscription.next_renew_date)
  if (!renewal.isValid()) return false
  return renewal.diff(dayjs(now).startOf('day'), 'day') <= RENEWAL_WARNING_DAYS
}
