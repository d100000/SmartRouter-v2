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
import { describe, expect, test } from 'vitest'

import type { ChannelSubscription } from '../../types'
import { isZhipuGlmChannel, subscriptionNeedsAttention } from '../zhipu-glm'

describe('isZhipuGlmChannel', () => {
  test.each([
    ['Zhipu V4 on the default address', 26, null, true],
    ['Zhipu V4 with an empty base URL', 26, '', true],
    ['Zhipu V4 on the GLM Coding Plan', 26, 'glm-coding-plan', true],
    ['legacy Zhipu on open.bigmodel.cn', 16, 'https://open.bigmodel.cn', true],
    [
      'an OpenAI channel on the coding endpoint',
      1,
      'https://open.bigmodel.cn/api/coding/paas/v4',
      true,
    ],
    [
      'an Anthropic channel on the Anthropic endpoint',
      14,
      'https://Open.BigModel.cn/api/anthropic',
      true,
    ],
    [
      'Zhipu V4 on the international plan',
      26,
      'glm-coding-plan-international',
      false,
    ],
    [
      'an OpenAI channel on z.ai',
      1,
      'https://api.z.ai/api/coding/paas/v4',
      false,
    ],
    ['Zhipu V4 behind a relay', 26, 'https://relay.example.com', false],
    ['a look-alike host', 1, 'https://open.bigmodel.cn.example.com/v1', false],
    ['an OpenAI channel on the default address', 1, null, false],
  ])('%s → %s', (_name, type, baseURL, expected) => {
    expect(isZhipuGlmChannel({ type, base_url: baseURL })).toBe(expected)
  })
})

describe('subscriptionNeedsAttention', () => {
  const now = new Date(2026, 11, 7, 23, 0)
  const plan: ChannelSubscription = {
    name: 'GLM Coding Lite',
    status: 'VALID',
    next_renew_date: '2026-12-14',
    auto_renew: false,
    payment_pending: true,
  }

  test('an unpaid renewal due within 7 days needs attention', () => {
    expect(subscriptionNeedsAttention(plan, now)).toBe(true)
  })

  test('an unpaid renewal due in more than 7 days does not', () => {
    expect(
      subscriptionNeedsAttention(
        { ...plan, next_renew_date: '2026-12-15' },
        now
      )
    ).toBe(false)
  })

  test('a paid renewal does not', () => {
    expect(
      subscriptionNeedsAttention({ ...plan, payment_pending: false }, now)
    ).toBe(false)
  })

  test('a plan that is not active does', () => {
    expect(
      subscriptionNeedsAttention(
        { ...plan, status: 'EXPIRED', payment_pending: false },
        now
      )
    ).toBe(true)
  })
})
