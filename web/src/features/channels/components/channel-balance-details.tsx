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
import { useTranslation } from 'react-i18next'

import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatTimestampToDate } from '@/lib/format'
import { resolveLocalizedText } from '@/lib/localized-text'
import { cn } from '@/lib/utils'

import { formatChannelBalanceAmount } from '../lib/channel-balance'
import { subscriptionNeedsAttention } from '../lib/zhipu-glm'
import type { ChannelBalanceResult } from '../types'

type ChannelBalanceDetailsProps = {
  result?: ChannelBalanceResult | null
  /** Unix seconds of the last query; 0 when never queried. */
  updatedTime?: number
  className?: string
}

/**
 * The limits of a balance with what is left of them and their reset times,
 * the upstream's plans and pay-as-you-go balance when it reports them, when
 * it was last queried and the last query error, one line each.
 */
export function ChannelBalanceDetails(props: ChannelBalanceDetailsProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const windows = props.result?.windows ?? []
  const subscriptions = props.result?.subscriptions ?? []
  const accountBalance = props.result?.account_balance
  const error = props.result?.error?.trim()
  if (
    windows.length === 0 &&
    subscriptions.length === 0 &&
    !accountBalance &&
    !props.updatedTime &&
    !error
  ) {
    return null
  }
  const billingCycles: Record<string, string> = {
    monthly: t('Monthly'),
    quarterly: t('Quarterly'),
    yearly: t('Yearly'),
  }

  return (
    <ul className={cn('space-y-0.5 text-xs', props.className)}>
      {windows.map((window) => (
        <li key={JSON.stringify(window)}>
          {resolveLocalizedText(window.name, i18n.language) || t('Limit')}:{' '}
          {formatNumber(window.used, locale)} /{' '}
          {formatNumber(window.limit, locale)}
          {window.unit ? ` ${window.unit}` : ''}
          {' · '}
          {t('Remaining:')}{' '}
          {formatNumber(
            window.remaining ?? Math.max(window.limit - window.used, 0),
            locale
          )}
          {window.unit === '%' ? '%' : ''}
          {window.resetAt ? (
            <>
              {' · '}
              {t('Reset at:')} {formatTimestampToDate(window.resetAt)}
            </>
          ) : null}
        </li>
      ))}
      {subscriptions.map((subscription) => {
        const details = [subscription.name]
        if (subscription.billing_cycle) {
          details.push(
            billingCycles[subscription.billing_cycle] ??
              subscription.billing_cycle
          )
        }
        details.push(
          subscription.status === 'VALID' ? t('Active') : subscription.status
        )
        const renewal = [subscription.next_renew_date || '-']
        if (subscription.renew_price != null) {
          renewal.push(
            formatChannelBalanceAmount(
              subscription.renew_price,
              subscription.currency,
              { locale }
            )
          )
        }
        if (subscription.payment_pending) renewal.push(t('Payment pending'))
        renewal.push(
          subscription.auto_renew ? t('Auto-renew on') : t('Auto-renew off')
        )
        return (
          <li key={JSON.stringify(subscription)} className='space-y-0.5'>
            <p>
              {t('Plan:')} {details.join(' · ')}
            </p>
            {subscription.valid_from && subscription.valid_until ? (
              <p>
                {t('Subscription period:')}{' '}
                {formatTimestampToDate(subscription.valid_from)} –{' '}
                {formatTimestampToDate(subscription.valid_until)}
              </p>
            ) : null}
            <p>
              {t('Next renewal:')} {renewal.join(' · ')}
            </p>
            {subscriptionNeedsAttention(subscription) && (
              <p className='text-destructive'>
                {subscription.status === 'VALID'
                  ? t('The renewal is due within 7 days and not paid')
                  : t('The plan is not active')}
              </p>
            )}
          </li>
        )
      })}
      {accountBalance && (
        <li>
          {t('Pay-as-you-go balance:')}{' '}
          {formatChannelBalanceAmount(
            accountBalance.amount,
            accountBalance.currency,
            { locale }
          )}
        </li>
      )}
      {props.updatedTime ? (
        <li>
          {t('Last updated:')} {formatTimestampToDate(props.updatedTime)}
        </li>
      ) : null}
      {error && (
        <li className='wrap-anywhere'>
          {t('Last error:')} {error}
        </li>
      )}
    </ul>
  )
}
