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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AxiosError } from 'axios'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { NavGroup } from '@/components/layout/types'
import { api } from '@/lib/api'
import { formatFixedUSD } from '@/lib/currency'
import { createAppQueryClient } from '@/lib/query-client'
import {
  filterRoleNavigation,
  canReadChannels,
  isSupplierRoute,
} from '@/lib/supplier-access'
import { useAuthStore } from '@/stores/auth-store'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { SuppliersAdmin } from '../admin'
import { saveSupplier, saveSupplyChannel } from '../api'
import { AdminSupplierChannelEditor } from '../components/admin-channel-editor'
import { ChannelEditor } from '../components/channel-editor'
import { ChannelLimitsDialog } from '../components/channel-limits-dialog'
import { SupplyChannelList } from '../components/channel-list'
import { SupplyLogs } from '../components/logs'
import { SupplyOverviewPanel } from '../components/overview'
import { SupplierEditor } from '../components/supplier-editor'
import { SupplyFilters } from '../components/supply-filters'
import { SupplierWorkspace } from '../index'
import {
  supplierAccountSchema,
  supplierChannelSchema,
  supplierRoutingSchema,
} from '../lib/forms'
import {
  channelLimitsSchema,
  limitsFormValues,
  limitsPayload,
} from '../lib/limits'
import type { ChannelLimits, SupplierAccount } from '../types'

let client: QueryClient
beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  useAuthStore
    .getState()
    .auth.setUser({ id: 7, role: 1, username: 'viewer', channel_viewer: true })
})
afterEach(() => {
  client.clear()
  vi.restoreAllMocks()
  useAuthStore.getState().auth.reset('idle')
})
const limits: ChannelLimits = {
  config: {
    channel_id: 9,
    revision: 4,
    rpm: null,
    tpm: 600,
    reconcile_seconds: 300,
    budget_ready: true,
  },
  usage: {
    rpm_used: 12,
    rpm_reserved: 3,
    tpm_used: 200,
    tpm_reserved: 30,
    daily_used_usd: '5.1',
    daily_reserved_usd: '1.2',
    budget_day: '2026-11-08',
    reset_at: 1794153600,
    reason: '',
  },
}
const channel = {
  id: 9,
  name: 'Supplier A channel',
  supplier_id: 'supplier-a',
  supplier_name: 'Supplier A',
  type: 1,
  base_url: 'https://api.example.com',
  models: ['model-a'],
  remark: '',
  priority: 1,
  version: 2,
  paused: false,
  status: 'available',
  validation_status: 'validated',
  has_key: true,
}
function withClient(element: React.ReactNode) {
  return render(
    <QueryClientProvider client={client}>{element}</QueryClientProvider>
  )
}

it('opens the add supplier form with account fields and optional restrictions', async () => {
  useAuthStore.getState().auth.setUser({ id: 1, role: 100, username: 'root' })
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path === '/api/suppliers/templates') {
      return {
        data: {
          success: true,
          data: { items: [{ id: '1', name: 'OpenAI', type: 1, models: [] }] },
        },
      }
    }
    return {
      data: {
        success: true,
        data: path === '/api/suppliers/' ? { items: [], total: 0 } : [],
      },
    }
  })
  const user = userEvent.setup()
  const router = createRouter({
    routeTree: createRootRoute({ component: SuppliersAdmin }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  withClient(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>
  )
  await screen.findByText('No suppliers')
  await user.click(await screen.findByRole('button', { name: 'Add supplier' }))
  expect(
    await screen.findByRole('dialog', { name: 'Add supplier' })
  ).toBeVisible()
  expect(screen.getByLabelText('Supplier name')).toHaveValue('')
  expect(screen.getByLabelText('Username')).toBeVisible()
  expect(screen.getByLabelText('Password', { selector: 'input' })).toBeVisible()
  expect(screen.queryByLabelText('Group')).not.toBeInTheDocument()
  expect(screen.queryByLabelText('Allowed models')).not.toBeInTheDocument()
  expect(
    screen.getByRole('switch', { name: 'Allow publishing to all groups' })
  ).toBeChecked()
  expect(screen.queryByLabelText('Publishable groups')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Advanced Settings' }))
  expect(
    await screen.findByRole('switch', { name: 'Allow all supported templates' })
  ).toBeChecked()
  expect(
    await screen.findByRole('switch', { name: 'Allow all supported models' })
  ).toBeChecked()
  await user.click(await screen.findByRole('button', { name: 'Cancel' }))
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  )
})

it('creates a supplier only after verification and keeps the form when verification is cancelled', async () => {
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path === '/api/suppliers/templates') {
      return {
        data: {
          success: true,
          data: { items: [{ id: '1', name: 'OpenAI', type: 1, models: [] }] },
        },
      }
    }
    if (path === '/api/verify/methods') {
      return {
        data: {
          success: true,
          data: {
            scope: 'supplier.provision',
            methods: [{ method: 'password', available: true }],
            oauth_providers: [],
            password_encryption_enabled: false,
          },
        },
      }
    }
    return {
      data: {
        success: true,
        data: path === '/api/group/' ? ['default', 'vip'] : [],
      },
    }
  })
  const post = vi.spyOn(api, 'post').mockImplementation(async (path) => ({
    data: {
      success: true,
      data:
        path === '/api/verify'
          ? {
              proof_token: 'supplier-proof',
              method: 'password',
              scope: 'supplier.provision',
              expires_at: Math.floor(Date.now() / 1000) + 300,
            }
          : {},
    },
  }))
  const onClose = vi.fn()
  const user = userEvent.setup()
  withClient(<SupplierEditor onClose={onClose} />)
  await user.type(await screen.findByLabelText('Supplier name'), 'Supplier A')
  await user.type(screen.getByLabelText('Username'), 'supplier-a')
  await user.type(
    screen.getByLabelText('Password', { selector: 'input' }),
    'first-password-test'
  )
  await user.click(
    screen.getByRole('switch', { name: 'Allow publishing to all groups' })
  )
  await user.click(await screen.findByRole('button', { name: 'Save' }))
  expect(await screen.findByText('Select at least one group')).toBeVisible()
  await user.click(screen.getByLabelText('Publishable groups'))
  await user.click(await screen.findByRole('option', { name: 'vip' }))
  await user.keyboard('{Escape}')
  await user.click(await screen.findByRole('button', { name: 'Save' }))
  expect(
    await screen.findByLabelText('Password', { selector: 'input' })
  ).toBeVisible()
  expect(post).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(await screen.findByLabelText('Supplier name')).toHaveValue(
    'Supplier A'
  )
  expect(onClose).not.toHaveBeenCalled()
  await user.type(
    screen.getByLabelText('Password', { selector: 'input' }),
    'first-password-test'
  )
  await user.click(await screen.findByRole('button', { name: 'Save' }))
  await user.type(
    await screen.findByLabelText('Password', { selector: 'input' }),
    'test-password'
  )
  await user.click(screen.getByRole('button', { name: 'Verify' }))
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
  expect(post).toHaveBeenCalledWith(
    '/api/verify',
    expect.objectContaining({
      scope: 'supplier.provision',
      context: { supplier_id: '', version: 0, username: 'supplier-a' },
    }),
    expect.anything()
  )
  expect(post).toHaveBeenCalledWith(
    '/api/suppliers/',
    expect.objectContaining({
      name: 'Supplier A',
      username: 'supplier-a',
      password: 'first-password-test',
      allow_all_templates: true,
      allow_all_models: true,
      allow_all_groups: false,
      allowed_groups: ['vip'],
      allowed_templates: [],
      allowed_models: [],
      cost_ratio: null,
    }),
    expect.objectContaining({
      headers: { 'X-Security-Proof': 'supplier-proof' },
    })
  )
})

it.each(['/api/suppliers/templates', '/api/upstream-supplier', '/api/group/'])(
  'keeps the supplier draft and offers retry when %s returns HTTP 500',
  async (failedPath) => {
    const onInternalServerError = vi.fn()
    client = createAppQueryClient(onInternalServerError)
    let failRequest!: (reason: Error) => void
    const pending = new Promise<never>((_, reject) => {
      failRequest = reject
    })
    let fail = true
    vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (path === failedPath && fail) return pending
      return {
        data: {
          success: true,
          data:
            path === '/api/suppliers/templates'
              ? { items: [{ id: '1', name: 'OpenAI', type: 1, models: [] }] }
              : [],
        },
      }
    })
    const user = userEvent.setup()
    withClient(<SupplierEditor onClose={vi.fn()} />)
    await user.type(screen.getByLabelText('Supplier name'), 'Unsaved supplier')
    if (failedPath === '/api/suppliers/templates') {
      await user.click(
        screen.getByRole('button', { name: 'Advanced Settings' })
      )
    }
    if (failedPath === '/api/group/') {
      await user.click(
        screen.getByRole('switch', { name: 'Allow publishing to all groups' })
      )
    }
    await act(async () => {
      fail = false
      failRequest(
        Object.assign(new AxiosError('Unavailable'), {
          response: { status: 500 },
        })
      )
    })
    await screen.findByText('Oops! Something went wrong')
    expect(screen.getByLabelText('Supplier name')).toHaveValue(
      'Unsaved supplier'
    )
    expect(onInternalServerError).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() =>
      expect(
        screen.queryByText('Oops! Something went wrong')
      ).not.toBeInTheDocument()
    )
    expect(screen.getByLabelText('Supplier name')).toHaveValue(
      'Unsaved supplier'
    )
  }
)

it('edits an existing supplier channel without reading or resubmitting its credential', async () => {
  const get = vi.spyOn(api, 'get')
  const put = vi.spyOn(api, 'put').mockResolvedValue({
    data: { success: true, data: channel },
  })
  const onClose = vi.fn()
  const user = userEvent.setup()
  withClient(
    <ChannelEditor
      channel={channel}
      templates={[{ id: '1', name: 'OpenAI', type: 1, models: ['model-a'] }]}
      onClose={onClose}
    />
  )
  expect(await screen.findByLabelText('Replacement upstream key')).toHaveValue(
    ''
  )
  expect(
    screen.queryByLabelText('Supplier internal priority')
  ).not.toBeInTheDocument()
  expect(screen.queryByLabelText('TPM')).not.toBeInTheDocument()
  // Without publishable groups an administrator still chooses the groups.
  expect(screen.queryByLabelText('Groups')).not.toBeInTheDocument()
  await user.type(screen.getByLabelText('Remark'), 'New note')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
  expect(put).toHaveBeenCalledWith(
    '/api/supplier/channels/9',
    expect.objectContaining({ remark: 'New note', version: 2, key: undefined }),
    undefined
  )
  expect(put.mock.calls[0][1]).not.toHaveProperty('groups', expect.anything())
  expect(get).not.toHaveBeenCalled()
})

it('sends the groups a supplier chose among its publishable groups when it saves a channel', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue({
    data: { success: true, data: channel },
  })
  const onClose = vi.fn()
  const user = userEvent.setup()
  withClient(
    <ChannelEditor
      channel={{ ...channel, group: 'vip' }}
      templates={[{ id: '1', name: 'OpenAI', type: 1, models: ['model-a'] }]}
      groups={['default', 'vip']}
      onClose={onClose}
    />
  )
  expect(
    screen.getByText(
      'Saving starts a test. Models that pass go live in the selected groups.'
    )
  ).toBeVisible()
  await user.click(screen.getByLabelText('Groups'))
  expect(await screen.findByRole('option', { name: 'vip' })).toHaveAttribute(
    'aria-selected',
    'true'
  )
  await user.click(screen.getByRole('option', { name: 'default' }))
  await user.keyboard('{Escape}')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
  expect(put).toHaveBeenCalledWith(
    '/api/supplier/channels/9',
    expect.objectContaining({ groups: ['vip', 'default'], version: 2 }),
    undefined
  )
})

it('keeps the channel form open when a supplier saves without any of its publishable groups', async () => {
  const put = vi.spyOn(api, 'put')
  const onClose = vi.fn()
  const user = userEvent.setup()
  withClient(
    <ChannelEditor
      channel={{ ...channel, publish_groups: ['vip'] }}
      templates={[{ id: '1', name: 'OpenAI', type: 1, models: ['model-a'] }]}
      groups={['vip']}
      onClose={onClose}
    />
  )
  await user.click(screen.getByLabelText('Groups'))
  await user.click(await screen.findByRole('option', { name: 'vip' }))
  await user.keyboard('{Escape}')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  expect(await screen.findByText('Select at least one group')).toBeVisible()
  expect(put).not.toHaveBeenCalled()
  expect(onClose).not.toHaveBeenCalled()
})

it('preselects every publishable group when a supplier adds a channel from its workspace', async () => {
  useAuthStore.getState().auth.setUser({
    id: 7,
    username: 'supplier',
    role: 2,
    supplier_id: 'supplier-a',
  })
  vi.spyOn(api, 'get').mockImplementation(async (path) => ({
    data: {
      success: true,
      data:
        path === '/api/supplier/self'
          ? {
              supplier: {
                id: 'supplier-a',
                name: 'Supplier A',
                supply_enabled: true,
                allowed_groups: ['default', 'vip'],
              },
              templates: [
                { id: '1', name: 'OpenAI', type: 1, models: ['model-a'] },
              ],
            }
          : { items: [], total: 0 },
    },
  }))
  const user = userEvent.setup()
  withClient(<SupplierWorkspace />)
  await user.click(await screen.findByRole('button', { name: 'Add Channel' }))
  await user.click(screen.getByLabelText('Groups'))
  const options = await screen.findAllByRole('option')
  expect(options.map((option) => option.textContent)).toEqual([
    'default',
    'vip',
  ])
  for (const option of options) {
    expect(option).toHaveAttribute('aria-selected', 'true')
  }
})

it('preserves a new channel draft when the initial channel list request fails', async () => {
  const onInternalServerError = vi.fn()
  client = createAppQueryClient(onInternalServerError)
  let failRequest!: (error: Error) => void
  vi.spyOn(api, 'get').mockReturnValue(
    new Promise((_, reject) => {
      failRequest = reject
    })
  )
  const user = userEvent.setup()
  withClient(
    <SupplyChannelList
      mode='supplier'
      templates={[{ id: '1', name: 'OpenAI', type: 1, models: ['model-a'] }]}
    />
  )
  await user.click(screen.getByRole('button', { name: 'Add Channel' }))
  await user.type(screen.getByLabelText('Name'), 'Unsaved channel')
  await user.type(screen.getByLabelText('Upstream key'), 'test-upstream-key')
  await act(async () => {
    failRequest(
      Object.assign(new AxiosError('Offline'), { response: { status: 500 } })
    )
  })
  await screen.findByText('Oops! Something went wrong')
  expect(screen.getByLabelText('Name')).toHaveValue('Unsaved channel')
  expect(screen.getByLabelText('Upstream key')).toHaveValue('test-upstream-key')
  expect(onInternalServerError).not.toHaveBeenCalled()
})

it('preserves channel edits when a background refresh fails and allows retry', async () => {
  const onInternalServerError = vi.fn()
  client = createAppQueryClient(onInternalServerError)
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { items: [channel], total: 1 } },
  })
  const user = userEvent.setup()
  withClient(
    <SupplyChannelList
      mode='supplier'
      templates={[{ id: '1', name: 'OpenAI', type: 1, models: ['model-a'] }]}
    />
  )
  await user.click(
    (await screen.findAllByRole('button', { name: 'Submit update' }))[0]
  )
  await user.type(screen.getByLabelText('Name'), ' draft')
  await user.type(
    screen.getByLabelText('Replacement upstream key'),
    'test-upstream-key'
  )
  get.mockRejectedValueOnce(
    Object.assign(new AxiosError('Refresh failed'), {
      response: { status: 500 },
    })
  )
  await act(async () => {
    await client.refetchQueries({ queryKey: ['supply'] })
  })
  await screen.findByText(
    'Refresh failed. Showing the last successful snapshot.'
  )
  expect(screen.getByLabelText('Name')).toHaveValue('Supplier A channel draft')
  expect(screen.getByLabelText('Replacement upstream key')).toHaveValue(
    'test-upstream-key'
  )
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Refresh failed. Showing the last successful snapshot.'
  )
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  await waitFor(() =>
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  )
  expect(screen.getAllByText('Supplier A channel').length).toBeGreaterThan(0)
  expect(onInternalServerError).not.toHaveBeenCalled()
})

it('retains supply log filters after HTTP 500 and can recover with corrected filters', async () => {
  const onInternalServerError = vi.fn()
  client = createAppQueryClient(onInternalServerError)
  const response = { data: { success: true, data: { items: [], total: 0 } } }
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValueOnce(response)
    .mockRejectedValueOnce(
      Object.assign(new AxiosError('Log query failed'), {
        response: { status: 500 },
      })
    )
    .mockResolvedValue(response)
  const user = userEvent.setup()
  withClient(<SupplyLogs />)
  await screen.findByText('No supply logs')
  await user.type(screen.getByRole('textbox', { name: 'Channel ID' }), '9')
  await user.type(screen.getByRole('textbox', { name: 'Model' }), 'model-a')
  await user.click(screen.getByRole('combobox', { name: 'Time range' }))
  await user.click(screen.getByRole('option', { name: 'Last 24 hours' }))
  await user.click(screen.getByRole('button', { name: 'Filter' }))
  await screen.findByText('Oops! Something went wrong')
  expect(screen.getByRole('textbox', { name: 'Channel ID' })).toHaveValue('9')
  expect(screen.getByRole('textbox', { name: 'Model' })).toHaveValue('model-a')
  expect(
    screen.getByRole('combobox', { name: 'Time range' })
  ).toHaveTextContent('Last 24 hours')
  await user.clear(screen.getByRole('textbox', { name: 'Model' }))
  await user.type(screen.getByRole('textbox', { name: 'Model' }), 'model-b')
  await user.click(screen.getByRole('button', { name: 'Filter' }))
  await screen.findByText('No supply logs')
  expect(get).toHaveBeenLastCalledWith(
    '/api/supplier/logs',
    expect.objectContaining({
      params: expect.objectContaining({
        channel_id: 9,
        model: 'model-b',
        days: 1,
      }),
    })
  )
  expect(onInternalServerError).not.toHaveBeenCalled()
})

describe('supplier limits contract', () => {
  it('keeps independent unlimited RPM and TPM limits and never sends a daily budget', () => {
    expect(limitsPayload({ rpm: '', tpm: '600' }, 4)).toEqual({
      revision: 4,
      rpm: null,
      tpm: 600,
    })
    expect(limitsPayload({ rpm: '8', tpm: ' ' }, 4)).toEqual({
      revision: 4,
      rpm: 8,
      tpm: null,
    })
    expect(limitsFormValues(limits.config)).toEqual({ rpm: '', tpm: '600' })
    for (const invalid of ['0', '-1', '1.5', '9007199254740992']) {
      expect(
        channelLimitsSchema.safeParse({ rpm: invalid, tpm: '' }).success
      ).toBe(false)
    }
  })
  it('renders a viewer limit dialog with no save action and safe endpoint only', async () => {
    const get = vi
      .spyOn(api, 'get')
      .mockResolvedValue({ data: { success: true, data: limits } })
    const put = vi.spyOn(api, 'put')
    withClient(
      <ChannelLimitsDialog
        channelId={9}
        channelName='Channel A'
        audience='viewer'
        onClose={vi.fn()}
      />
    )
    expect(await screen.findByLabelText('RPM')).toBeDisabled()
    expect(
      screen.getByText('Reserved requests').nextElementSibling
    ).toHaveTextContent('3')
    expect(screen.getByLabelText('TPM')).toHaveValue('600')
    expect(
      screen.queryByLabelText('TPM reconciliation window (seconds)')
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Save' })
    ).not.toBeInTheDocument()
    expect(get).toHaveBeenCalledWith(
      '/api/channel/read-only/9/limits',
      expect.anything()
    )
    expect(put).not.toHaveBeenCalled()
  })
  it('shows recorded daily cost without a daily limit field when the day is complete', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: limits },
    })
    withClient(
      <ChannelLimitsDialog
        channelId={9}
        channelName='Channel A'
        audience='viewer'
        onClose={vi.fn()}
      />
    )
    expect(
      (await screen.findByText('Daily procurement cost')).nextElementSibling
    ).toHaveTextContent('5.1')
    expect(
      screen.getByText('Reserved cost').nextElementSibling
    ).toHaveTextContent('1.2')
    expect(screen.queryByLabelText('Daily limit (USD)')).not.toBeInTheDocument()
    expect(screen.queryByText('Remaining budget')).not.toBeInTheDocument()
  })
  it('marks daily cost unknown when the day has incomplete cost records', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: {
          ...limits,
          usage: {
            ...limits.usage,
            daily_used_usd: null,
            daily_reserved_usd: null,
          },
        },
      },
    })
    withClient(
      <ChannelLimitsDialog
        channelId={9}
        channelName='Channel A'
        audience='viewer'
        onClose={vi.fn()}
      />
    )
    expect(
      (await screen.findByText('Daily procurement cost')).nextElementSibling
    ).toHaveTextContent('Unknown')
    expect(
      screen.getByText('Reserved cost').nextElementSibling
    ).toHaveTextContent('Unknown')
  })
  it('renders supplier limits read-only using the scoped endpoint', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: limits },
    })
    const put = vi.spyOn(api, 'put')
    withClient(
      <ChannelLimitsDialog
        channelId={9}
        channelName='Channel A'
        audience='supplier'
        onClose={vi.fn()}
      />
    )
    expect(await screen.findByLabelText('TPM')).toBeDisabled()
    expect(
      screen.queryByRole('button', { name: 'Save' })
    ).not.toBeInTheDocument()
    expect(get).toHaveBeenCalledWith(
      '/api/supplier/channels/9/limits',
      expect.anything()
    )
    expect(put).not.toHaveBeenCalled()
  })
})
it('viewer channels never expose write or key actions, and supplier channels use their own endpoint', async () => {
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { items: [channel], total: 1 } },
  })
  const view = withClient(<SupplyChannelList mode='viewer' />)
  expect(
    (await screen.findAllByText('Supplier A channel')).length
  ).toBeGreaterThan(0)
  for (const action of [
    'Submit update',
    'Pause',
    'Set priority',
    'Test',
    'Add Channel',
  ]) {
    expect(
      screen.queryByRole('button', { name: action })
    ).not.toBeInTheDocument()
  }
  expect(get).toHaveBeenCalledWith('/api/channel/read-only/', expect.anything())
  view.unmount()
  withClient(<SupplyChannelList mode='supplier' templates={[]} />)
  expect(
    (await screen.findAllByRole('button', { name: 'Submit update' })).length
  ).toBeGreaterThan(0)
  expect(get).toHaveBeenCalledWith('/api/supplier/channels/', expect.anything())
})
it('preserves ordinary user navigation for viewers while isolating supplier navigation', () => {
  const groups: NavGroup[] = [
    {
      id: 'console',
      title: 'Console',
      items: [{ title: 'Keys', url: '/keys' }],
    },
    {
      id: 'personal',
      title: 'Personal',
      items: [
        { title: 'Profile', url: '/profile' },
        { title: 'Wallet', url: '/wallet' },
      ],
    },
    {
      id: 'supply',
      title: 'Supply',
      items: [{ title: 'Supply', url: '/supplier' }],
    },
    {
      id: 'channel-viewer',
      title: 'Channels',
      items: [{ title: 'Channels', url: '/channels' }],
    },
    { id: 'admin', title: 'Admin', items: [{ title: 'Users', url: '/users' }] },
  ]
  const viewer = { id: 1, username: 'viewer', role: 1, channel_viewer: true }
  expect(filterRoleNavigation(groups, viewer).map((group) => group.id)).toEqual(
    ['console', 'personal', 'channel-viewer']
  )
  expect(
    filterRoleNavigation(groups, { ...viewer, role: 2 }).map((group) =>
      group.items.map((item) => 'url' in item && item.url)
    )
  ).toEqual([['/profile'], ['/supplier']])
  expect(canReadChannels(viewer)).toBe(true)
  expect(canReadChannels({ ...viewer, role: 2 })).toBe(false)
  expect(isSupplierRoute('/keys')).toBe(false)
  expect(isSupplierRoute('/supplier')).toBe(true)
})
it('serializes only authorized supplier settings fields', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true, data: {} } })
  const supplier: SupplierAccount = {
    id: 'id',
    name: 'A',
    user_id: 0,
    username: 'secret',
    revision: 0,
    supply_enabled: true,
    login_enabled: false,
    allowed_types: [1],
    allowed_templates: ['1', 'plugin:video'],
    allowed_models: ['a'],
    allow_all_groups: false,
    allowed_groups: ['vip'],
    group: 'default',
    max_channels: 20,
    cost_ratio: 1,
    pool_priority: 0,
    pool_weight: 1,
    max_output_tokens: 8192,
    max_input_tokens: 16384,
  }
  await saveSupplier(undefined, supplier, 'proof')
  const payload = post.mock.calls[0][1] as Record<string, unknown>
  expect(payload).not.toHaveProperty('id')
  expect(payload).not.toHaveProperty('username')
  expect(payload).not.toHaveProperty('login_enabled')
  expect(payload.allowed_templates).toEqual(['1', 'plugin:video'])
  expect(payload).toMatchObject({
    allow_all_groups: false,
    allowed_groups: ['vip'],
  })
  expect(payload).not.toHaveProperty('group')
  expect(payload.max_input_tokens).toBe(16384)
  expect(post.mock.calls[0][2]).toMatchObject({
    headers: { 'X-Security-Proof': 'proof' },
    singleUseAuthorization: true,
  })
})
it.each(['en-US', 'zh-CN', 'zh-TW', 'fr-FR', 'ja-JP', 'ru-RU', 'vi-VN'])(
  'formats fixed USD safely in %s',
  (locale) => {
    expect(
      formatFixedUSD('10.000000001', {
        locale,
        digitsLarge: 9,
        abbreviate: false,
      })
    ).toContain('10')
    expect(formatFixedUSD(null, { locale })).toBe('-')
  }
)

it('keeps procurement amounts in USD when consumer currency is CNY or tokens', () => {
  const previous = useSystemConfigStore.getState().config.currency
  try {
    for (const quotaDisplayType of ['CNY', 'TOKENS'] as const) {
      useSystemConfigStore.getState().setConfig({
        currency: {
          ...DEFAULT_CURRENCY_CONFIG,
          quotaDisplayType,
          usdExchangeRate: 7,
        },
      })
      expect(formatFixedUSD('10', { locale: 'en-US' })).toBe('$10')
    }
  } finally {
    useSystemConfigStore.getState().setConfig({ currency: previous })
  }
})

it('removes upstream credentials and proof headers from cached request errors', async () => {
  const secret = 'only-in-request-body'
  const error = Object.assign(new Error('Request failed'), {
    isAxiosError: true,
    config: { data: { key: secret }, headers: { 'X-Security-Proof': 'proof' } },
    response: {
      status: 400,
      data: { success: false, message: 'Invalid parameters' },
    },
  })
  vi.spyOn(api, 'post').mockRejectedValue(error)
  const result = await saveSupplyChannel(
    undefined,
    {
      name: 'A',
      template_id: '1',
      base_url: 'https://example.com',
      key: secret,
      models: ['a'],
      remark: '',
    },
    'proof'
  ).catch((failure: unknown) => failure)
  expect(result).toBeInstanceOf(Error)
  expect(result).not.toHaveProperty('cause')
  expect(result).not.toHaveProperty('config')
  expect(JSON.stringify(result)).not.toContain(secret)
})

it('keeps cost details unavailable to viewers and loads supplier-only cost records on demand', async () => {
  const get = vi.spyOn(api, 'get').mockImplementation(async (path) => ({
    data: {
      success: true,
      data: String(path).endsWith('budget-events')
        ? { items: [], total: 0 }
        : limits,
    },
  }))
  const user = userEvent.setup()
  const viewer = withClient(
    <ChannelLimitsDialog
      channelId={9}
      channelName='Channel A'
      audience='viewer'
      onClose={vi.fn()}
    />
  )
  await screen.findByLabelText('RPM')
  expect(
    screen.queryByRole('button', { name: 'Cost details' })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Limit history' })
  ).not.toBeInTheDocument()
  viewer.unmount()
  withClient(
    <ChannelLimitsDialog
      channelId={9}
      channelName='Channel A'
      audience='supplier'
      onClose={vi.fn()}
    />
  )
  await user.click(await screen.findByRole('button', { name: 'Cost details' }))
  expect(await screen.findByText('No cost records')).toBeVisible()
  expect(get).toHaveBeenCalledWith(
    '/api/supplier/channels/9/budget-events',
    expect.objectContaining({
      params: { p: 1, page_size: 10, day: '2026-11-08' },
    })
  )
})
it('rejects an incomplete custom reporting range instead of silently querying all history', async () => {
  const onChange = vi.fn()
  const user = userEvent.setup()
  render(<SupplyFilters onChange={onChange} />)
  await user.click(screen.getByRole('combobox', { name: 'Time range' }))
  await user.click(screen.getByRole('option', { name: 'Custom Time Range' }))
  await user.click(screen.getByRole('button', { name: 'Filter' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Select a valid time range of up to 90 days.'
  )
  expect(onChange).not.toHaveBeenCalled()
})

it('creates a supplier channel for an administrator through its explicit owner route', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true, data: channel } })
  const payload = {
    name: 'A',
    template_id: '1',
    base_url: 'https://example.com',
    key: 'write-once',
    models: ['a'],
    remark: '',
  }
  await saveSupplyChannel(undefined, payload, 'proof', 'admin', 'supplier-a')
  expect(post).toHaveBeenCalledWith(
    '/api/suppliers/owners/supplier-a/channels',
    payload,
    expect.objectContaining({ singleUseAuthorization: true })
  )
})
it('keeps the metrics compact on narrow screens and shows unknown token coverage explicitly', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        channel_count: 1,
        available_channels: 1,
        request_count: 1,
        success_count: 1,
        failure_count: 0,
        unknown_count: 0,
        input_tokens: 0,
        output_tokens: 0,
        usage_known_count: 0,
        avg_latency_ms: 100,
        daily_used_usd: null,
        budget_day: '2026-11-08',
        updated_at: 0,
        channels: [],
        coverage: {
          timezone: 'UTC',
          collected_since: null,
          limitations: ['image_video_quantities', 'async_completion'],
        },
      },
    },
  })
  withClient(<SupplyOverviewPanel mode='supplier' />)
  const metrics = await screen.findByRole('list', { name: 'Overview' })
  expect(metrics).toHaveClass('grid-cols-2')
  expect(screen.getByText('Input Tokens').parentElement).toHaveTextContent(
    'Unknown'
  )
  expect(screen.getByRole('status')).toHaveTextContent(
    'Asynchronous completion is not collected.'
  )
})

it.each([
  { status: 'available', validation_status: 'failed', expected: 'Available' },
  {
    status: 'rpm_limited',
    validation_status: 'pending',
    expected: 'RPM limit reached',
  },
  {
    status: 'tpm_limited',
    validation_status: 'validated',
    expected: 'TPM limit reached',
  },
])(
  'shows the effective supply restriction independently of candidate validation: $status',
  async (state) => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: { items: [{ ...channel, ...state }], total: 1 },
      },
    })
    withClient(<SupplyChannelList mode='supplier' templates={[]} />)
    expect((await screen.findAllByText(state.expected)).length).toBeGreaterThan(
      0
    )
  }
)

it('keeps administrator limit settings read-only without channel write permission', async () => {
  useAuthStore.getState().auth.setUser({
    id: 7,
    role: 10,
    username: 'reader',
    permissions: {
      admin_permissions: { channel: { read: true, write: false } },
    },
  })
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: limits },
  })
  withClient(
    <ChannelLimitsDialog
      channelId={9}
      channelName='Channel A'
      audience='admin'
      onClose={vi.fn()}
    />
  )
  expect(await screen.findByLabelText('RPM')).toBeDisabled()
  expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument()
})

it('requires administrator confirmation to close the currently displayed draft', async () => {
  useAuthStore.getState().auth.setUser({ id: 1, role: 100, username: 'root' })
  let draft = {
    ...channel,
    validation_status: 'failed',
    has_validated_config: false,
  }
  vi.spyOn(api, 'get').mockImplementation(async () => ({
    data: { success: true, data: draft },
  }))
  const post = vi.spyOn(api, 'post').mockImplementation(async () => {
    draft = { ...draft, validation_status: 'closed' }
    return { data: { success: true, data: {} } }
  })
  const user = userEvent.setup()
  withClient(<AdminSupplierChannelEditor channelId={9} onClose={vi.fn()} />)
  await user.click(await screen.findByRole('button', { name: 'Close draft' }))
  expect(post).not.toHaveBeenCalled()
  const confirm = await screen.findByRole('alertdialog')
  await user.click(within(confirm).getByRole('button', { name: 'Close draft' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/api/suppliers/channels/9/close', {
      version: 2,
    })
  )
  expect(await screen.findByText('Draft closed')).toBeVisible()
})

it('publishes a tested supplier draft with the administrator’s group and weight bound to verification', async () => {
  useAuthStore.getState().auth.setUser({ id: 1, role: 100, username: 'root' })
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path === '/api/group/') {
      return { data: { success: true, data: ['default', 'premium'] } }
    }
    if (path === '/api/verify/methods') {
      return {
        data: {
          success: true,
          data: {
            scope: 'supplier.channel.publish',
            methods: [{ method: 'password', available: true }],
            oauth_providers: [],
            password_encryption_enabled: false,
          },
        },
      }
    }
    return {
      data: {
        success: true,
        data: {
          ...channel,
          validation_status: 'ready_for_review',
          has_validated_config: false,
          publication_revision: 'server-revision',
          tested_models: ['model-a'],
        },
      },
    }
  })
  const post = vi.spyOn(api, 'post').mockImplementation(async (path) => ({
    data: {
      success: true,
      data:
        path === '/api/verify'
          ? {
              scope: 'supplier.channel.publish',
              proof_token: 'publish-proof',
              expires_at: Math.floor(Date.now() / 1000) + 300,
              method: 'password',
            }
          : {},
    },
  }))
  const user = userEvent.setup()
  withClient(<AdminSupplierChannelEditor channelId={9} onClose={vi.fn()} />)
  await user.click(
    await screen.findByRole('button', { name: 'Review and publish' })
  )
  await user.click(screen.getByLabelText('Groups'))
  await user.click(await screen.findByRole('option', { name: 'premium' }))
  await user.keyboard('{Escape}')
  await user.clear(screen.getByLabelText('Weight'))
  await user.type(screen.getByLabelText('Weight'), '9')
  await user.click(screen.getByRole('button', { name: 'Publish' }))
  expect(post).not.toHaveBeenCalled()
  await user.type(
    await screen.findByLabelText('Password', { selector: 'input' }),
    'test-password'
  )
  await user.click(screen.getByRole('button', { name: 'Verify' }))
  const payload = {
    revision: 'server-revision',
    version: 2,
    models: ['model-a'],
    groups: ['premium'],
    priority: 1,
    weight: 9,
  }
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/suppliers/channels/9/publish',
      payload,
      expect.objectContaining({
        headers: { 'X-Security-Proof': 'publish-proof' },
        singleUseAuthorization: true,
      })
    )
  )
  expect(post).toHaveBeenCalledWith(
    '/api/verify',
    expect.objectContaining({
      scope: 'supplier.channel.publish',
      context: { channel_id: 9, ...payload },
    }),
    expect.anything()
  )
})

it('offers only the supplier’s publishable groups when publishing and preselects a single one', async () => {
  useAuthStore.getState().auth.setUser({ id: 1, role: 100, username: 'root' })
  vi.spyOn(api, 'get').mockImplementation(async (path) => ({
    data: {
      success: true,
      data:
        path === '/api/group/'
          ? ['default', 'premium', 'vip']
          : {
              ...channel,
              validation_status: 'ready_for_review',
              has_validated_config: false,
              publication_revision: 'server-revision',
              tested_models: ['model-a'],
              allowed_groups: ['premium'],
            },
    },
  }))
  const user = userEvent.setup()
  withClient(<AdminSupplierChannelEditor channelId={9} onClose={vi.fn()} />)
  await user.click(
    await screen.findByRole('button', { name: 'Review and publish' })
  )
  expect(
    screen.getByText(
      'Only the publishable groups set for this supplier can be selected.'
    )
  ).toBeVisible()
  await user.click(screen.getByLabelText('Groups'))
  expect(
    await screen.findByRole('option', { name: 'premium' })
  ).toHaveAttribute('aria-selected', 'true')
  expect(screen.getAllByRole('option')).toHaveLength(1)
})

it('shows passed tests as awaiting publication and gives suppliers only the submit and test actions', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        items: [
          {
            ...channel,
            validation_status: 'ready_for_review',
            has_validated_config: false,
          },
        ],
        total: 1,
      },
    },
  })
  withClient(<SupplyChannelList mode='supplier' templates={[]} />)
  expect(
    await screen.findByRole('button', { name: 'Submit update' })
  ).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Test' })).toBeEnabled()
  expect(screen.getByText('Test passed, awaiting publication')).toBeVisible()
  expect(screen.getByText('Not published')).toBeVisible()
  // An unpublished channel takes no traffic, so it cannot be paused or ranked.
  for (const action of [
    'Copy Channel',
    'Pause',
    'Resume',
    'Set priority',
    'Close draft',
    'Publish',
  ]) {
    expect(
      screen.queryByRole('button', { name: action })
    ).not.toBeInTheDocument()
  }
})

it.each([
  { paused: false, action: 'Pause', sent: true },
  { paused: true, action: 'Resume', sent: false },
])(
  'sends paused=$sent when a supplier clicks $action on its published channel',
  async (testCase) => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: {
          items: [
            { ...channel, paused: testCase.paused, has_validated_config: true },
          ],
          total: 1,
        },
      },
    })
    const post = vi
      .spyOn(api, 'post')
      .mockResolvedValue({ data: { success: true, data: channel } })
    const user = userEvent.setup()
    withClient(<SupplyChannelList mode='supplier' templates={[]} />)
    await user.click(
      await screen.findByRole('button', { name: testCase.action })
    )
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/api/supplier/channels/9/status', {
        paused: testCase.sent,
      })
    )
  }
)

it('saves the priority a supplier enters for its published channel', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: { items: [{ ...channel, has_validated_config: true }], total: 1 },
    },
  })
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true, data: channel } })
  const user = userEvent.setup()
  withClient(<SupplyChannelList mode='supplier' templates={[]} />)
  await user.click(await screen.findByRole('button', { name: 'Set priority' }))
  const input = screen.getByLabelText('Priority')
  expect(input).toHaveValue('1')
  await user.clear(input)
  await user.type(input, '5')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/supplier/channels/9/priority', {
      priority: 5,
    })
  )
  await waitFor(() =>
    expect(screen.queryByLabelText('Priority')).not.toBeInTheDocument()
  )
})

it('keeps the priority dialog open without calling the server when the priority is out of range', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: { items: [{ ...channel, has_validated_config: true }], total: 1 },
    },
  })
  const put = vi.spyOn(api, 'put')
  const user = userEvent.setup()
  withClient(<SupplyChannelList mode='supplier' templates={[]} />)
  await user.click(await screen.findByRole('button', { name: 'Set priority' }))
  const input = screen.getByLabelText('Priority')
  await user.clear(input)
  await user.type(input, '1001')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  expect(
    await screen.findByText('Enter a whole number from -1000 to 1000')
  ).toBeVisible()
  expect(put).not.toHaveBeenCalled()
  expect(input).toHaveValue('1001')
})

it('accepts optional output ceilings and zero procurement cost while enforcing API form bounds', () => {
  const account = {
    name: 'A',
    username: '',
    password: '',
    allowed_types: [],
    allowed_models: [],
    allowed_groups: [],
    allow_all_templates: true,
    allow_all_models: true,
    allow_all_groups: true,
    max_channels: '20',
    cost_ratio: '0',
    pool_priority: '0',
    pool_capacity: '0',
    pool_weight: '1',
    max_output_tokens: '',
    supply_enabled: true,
  }
  expect(supplierAccountSchema.safeParse(account).success).toBe(true)
  expect(
    supplierAccountSchema.safeParse({ ...account, cost_ratio: '101' }).success
  ).toBe(false)
  const restricted = { ...account, allow_all_groups: false }
  expect(supplierAccountSchema.safeParse(restricted).success).toBe(false)
  expect(
    supplierAccountSchema.safeParse({ ...restricted, allowed_groups: ['vip'] })
      .success
  ).toBe(true)
  const values = {
    ...channel,
    template_id: '1',
    key: '',
    groups: ['default', 'vip'],
    priority: '1000',
    rpm: '',
    tpm: '',
  }
  expect(supplierChannelSchema.safeParse(values).success).toBe(true)
  for (const invalid of [
    { remark: 'x'.repeat(256) },
    { groups: ['g'.repeat(65)] },
    { base_url: 'https://example.com/?key=secret' },
    { base_url: 'https://user:password@example.com' },
  ]) {
    expect(
      supplierChannelSchema.safeParse({ ...values, ...invalid }).success
    ).toBe(false)
  }
})

it('counts Unicode code points and commas in supplier and admin routing groups', () => {
  const groups = ['组'.repeat(31), '🌍'.repeat(32)]
  for (const schema of [supplierChannelSchema, supplierRoutingSchema]) {
    expect(schema.shape.groups.safeParse(groups).success).toBe(true)
    expect(
      schema.shape.groups.safeParse([`${groups[0]}组`, groups[1]]).success
    ).toBe(false)
  }
})

it('shows independent supply restrictions together so a cleared limit cannot imply availability', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        items: [
          {
            ...channel,
            status: 'rpm_limited',
            blocking_reasons: [
              'manual_paused',
              'authorization_removed',
              'rpm_limited',
            ],
          },
        ],
        total: 1,
      },
    },
  })
  withClient(<SupplyChannelList mode='supplier' templates={[]} />)
  for (const label of [
    'Paused by an administrator',
    'Channel authorization withdrawn',
    'RPM limit reached',
  ]) {
    expect((await screen.findAllByText(label)).length).toBeGreaterThan(0)
  }
})

it('allows only administrators to set a finite TPM reconciliation window', async () => {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'root', role: 100 })
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: limits },
  })
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true, data: limits } })
  const user = userEvent.setup()
  withClient(
    <ChannelLimitsDialog
      channelId={9}
      channelName='A'
      audience='admin'
      onClose={vi.fn()}
    />
  )
  const duration = await screen.findByLabelText(
    'TPM reconciliation window (seconds)'
  )
  await user.clear(duration)
  await user.type(duration, '0')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  expect(
    await screen.findByText('Enter a whole number from 1 to 86400')
  ).toBeVisible()
  expect(put).not.toHaveBeenCalled()
  await user.clear(duration)
  await user.type(duration, '600')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/channel/9/limits', {
      revision: 4,
      rpm: null,
      tpm: 600,
      reconcile_seconds: 600,
    })
  )
})

it('opens supplier operation history through the existing actor-scoped audit endpoint', async () => {
  useAuthStore.getState().auth.setUser({
    id: 7,
    username: 'supplier',
    role: 2,
    supplier_id: 'supplier-a',
  })
  const get = vi.spyOn(api, 'get').mockImplementation(async (path) => ({
    data: {
      success: true,
      data:
        path === '/api/supplier/self'
          ? {
              supplier: {
                id: 'supplier-a',
                name: 'Supplier A',
                supply_enabled: true,
              },
              templates: [],
            }
          : { items: [], total: 0 },
    },
  }))
  const user = userEvent.setup()
  withClient(<SupplierWorkspace />)
  await user.click(
    await screen.findByRole('tab', { name: 'Operation history' })
  )
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith('/api/audit/self', {
      params: { p: 1, page_size: 20 },
    })
  )
  expect(get).not.toHaveBeenCalledWith('/api/audit', expect.anything())
})

it('shows recorded media quantities and their sources without converting unknown usage into zero', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        items: [
          {
            id: 'own-reference',
            channel_id: 9,
            channel_name: 'A',
            created_at: 1794120000,
            model: 'image-a',
            stage: 'image',
            result: 'success',
            status_code: 200,
            error_category: 'none',
            duration_ms: 20,
            input_tokens: null,
            output_tokens: null,
            usage_source: 'upstream',
            correlation_id: 'own-reference',
            upstream_request_id: 'vendor-request-123',
            image_count: 2,
            image_usage_source: 'upstream_payload',
            audio_seconds: null,
            audio_usage_source: '',
          },
        ],
        total: 1,
      },
    },
  })
  const user = userEvent.setup()
  withClient(<SupplyLogs />)
  expect(
    (await screen.findAllByText('Upstream response')).length
  ).toBeGreaterThan(0)
  expect(screen.getAllByText('Actual').length).toBeGreaterThan(0)
  expect(screen.getAllByText('Unknown').length).toBeGreaterThan(0)
  expect(
    screen.getByRole('columnheader', { name: 'Error category' })
  ).toBeVisible()
  await user.click(
    (
      await screen.findAllByRole('button', { name: 'Copy Upstream request ID' })
    )[0]
  )
  expect(await navigator.clipboard.readText()).toBe('vendor-request-123')
})

it('displays supplier-scoped logical counts, recorded media coverage, and HTTP error totals', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        channel_count: 1,
        available_channels: 1,
        request_count: 3,
        logical_request_count: 2,
        success_count: 2,
        failure_count: 1,
        unknown_count: 0,
        input_tokens: 10,
        output_tokens: 4,
        avg_latency_ms: 20,
        daily_used_usd: '1',
        budget_day: '2026-11-08',
        updated_at: 1794120000,
        last_called_at: 1794120000,
        channels: [],
        image_count: 4,
        image_usage_known_count: 2,
        audio_seconds: null,
        audio_usage_known_count: 0,
        timeout_count: 0,
        rate_limited_count: 1,
        upstream_error_count: 0,
        request_error_count: 0,
        auth_error_count: 0,
        unknown_error_count: 0,
        coverage: {
          timezone: 'UTC',
          collected_since: null,
          limitations: ['video_quantities', 'async_completion'],
        },
      },
    },
  })
  withClient(<SupplyOverviewPanel mode='supplier' />)
  const metrics = within(await screen.findByRole('list', { name: 'Overview' }))
  expect(
    metrics.getByText('Logical requests reached').parentElement
  ).toHaveTextContent('2')
  expect(metrics.getByText('Recorded images').parentElement).toHaveTextContent(
    '4'
  )
  expect(metrics.getByText('Recorded images').parentElement).toHaveTextContent(
    'Recorded samples: 2'
  )
  expect(
    metrics.getByText('Audio duration (seconds)').parentElement
  ).toHaveTextContent('Unknown')
  expect(
    screen
      .getByText('Rate limited (HTTP 429)')
      .parentElement?.querySelector('dd')
  ).toHaveTextContent(/^1$/)
  expect(
    metrics.getByText('Last upstream call').parentElement
  ).not.toHaveTextContent('No traffic yet')
  expect(screen.getByRole('status')).toHaveTextContent(
    'Video quantities are not collected.'
  )
})

it.each([
  { validation_status: 'waiting', label: 'Waiting for task completion' },
  { validation_status: 'result_unknown', label: 'Validation result unknown' },
])(
  'shows $validation_status without marking an asynchronous probe as passed',
  async (state) => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: {
          items: [
            {
              ...channel,
              validation_status: state.validation_status,
              has_validated_config: false,
            },
          ],
          total: 1,
        },
      },
    })
    withClient(<SupplyChannelList mode='supplier' templates={[]} />)
    expect((await screen.findAllByText(state.label)).length).toBeGreaterThan(0)
    expect(
      screen.queryByRole('button', { name: 'Discard draft' })
    ).not.toBeInTheDocument()
    if (state.validation_status === 'waiting') {
      for (const button of screen.getAllByRole('button', { name: 'Test' })) {
        expect(button).toBeDisabled()
      }
    }
  }
)
