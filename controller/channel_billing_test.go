package controller

import (
	"encoding/json"
	"io"
	"maps"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestGetDeepSeekBalanceUSD(t *testing.T) {
	tests := []struct {
		name            string
		responseJSON    string
		usdExchangeRate float64
		want            float64
		wantErrContains string
	}{
		{
			name:            "prefers USD when USD precedes CNY",
			responseJSON:    `{"balance_infos":[{"currency":"USD","total_balance":"12.50"},{"currency":"CNY","total_balance":"73.00"}]}`,
			usdExchangeRate: 7.3,
			want:            12.5,
		},
		{
			name:            "prefers USD when CNY precedes USD",
			responseJSON:    `{"balance_infos":[{"currency":"CNY","total_balance":"73.00"},{"currency":"USD","total_balance":"12.50"}]}`,
			usdExchangeRate: 7.3,
			want:            12.5,
		},
		{
			name:            "converts CNY when USD is absent",
			responseJSON:    `{"balance_infos":[{"currency":"CNY","total_balance":"73.00"}]}`,
			usdExchangeRate: 7.3,
			want:            10,
		},
		{
			name:            "converts CNY when USD balance is zero",
			responseJSON:    `{"balance_infos":[{"currency":"USD","total_balance":"0.00"},{"currency":"CNY","total_balance":"73.00"}]}`,
			usdExchangeRate: 7.3,
			want:            10,
		},
		{
			name:            "converts CNY when zero USD follows CNY",
			responseJSON:    `{"balance_infos":[{"currency":"CNY","total_balance":"73.00"},{"currency":"USD","total_balance":"0.00"}]}`,
			usdExchangeRate: 7.3,
			want:            10,
		},
		{
			name:            "returns zero when USD balance is zero and CNY is absent",
			responseJSON:    `{"balance_infos":[{"currency":"USD","total_balance":"0.00"}]}`,
			usdExchangeRate: 7.3,
			want:            0,
		},
		{
			name:            "returns error when USD and CNY are absent",
			responseJSON:    `{"balance_infos":[{"currency":"EUR","total_balance":"10.00"}]}`,
			usdExchangeRate: 7.3,
			wantErrContains: "currency USD or CNY not found",
		},
		{
			name:            "returns USD parse error instead of falling back to CNY",
			responseJSON:    `{"balance_infos":[{"currency":"USD","total_balance":"invalid"},{"currency":"CNY","total_balance":"73.00"}]}`,
			usdExchangeRate: 7.3,
			wantErrContains: "invalid syntax",
		},
		{
			name:            "rejects NaN USD balance",
			responseJSON:    `{"balance_infos":[{"currency":"USD","total_balance":"NaN"}]}`,
			usdExchangeRate: 7.3,
			wantErrContains: "USD balance must be finite",
		},
		{
			name:            "rejects negative USD balance",
			responseJSON:    `{"balance_infos":[{"currency":"USD","total_balance":"-1.00"}]}`,
			usdExchangeRate: 7.3,
			wantErrContains: "USD balance must be non-negative",
		},
		{
			name:            "rejects positive infinity CNY balance",
			responseJSON:    `{"balance_infos":[{"currency":"CNY","total_balance":"+Inf"}]}`,
			usdExchangeRate: 7.3,
			wantErrContains: "CNY balance must be finite",
		},
		{
			name:            "rejects negative CNY balance",
			responseJSON:    `{"balance_infos":[{"currency":"CNY","total_balance":"-7.30"}]}`,
			usdExchangeRate: 7.3,
			wantErrContains: "CNY balance must be non-negative",
		},
		{
			name:            "returns error for non-positive CNY exchange rate",
			responseJSON:    `{"balance_infos":[{"currency":"CNY","total_balance":"73.00"}]}`,
			usdExchangeRate: 0,
			wantErrContains: "USD exchange rate must be greater than zero",
		},
		{
			name:            "rejects NaN CNY exchange rate",
			responseJSON:    `{"balance_infos":[{"currency":"CNY","total_balance":"73.00"}]}`,
			usdExchangeRate: math.NaN(),
			wantErrContains: "USD exchange rate must be finite",
		},
		{
			name:            "rejects positive infinity CNY exchange rate",
			responseJSON:    `{"balance_infos":[{"currency":"CNY","total_balance":"73.00"}]}`,
			usdExchangeRate: math.Inf(1),
			wantErrContains: "USD exchange rate must be finite",
		},
		{
			name:            "rejects CNY conversion overflow",
			responseJSON:    `{"balance_infos":[{"currency":"CNY","total_balance":"1.7976931348623157e+308"}]}`,
			usdExchangeRate: math.SmallestNonzeroFloat64,
			wantErrContains: "converted USD balance must be finite",
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			var response DeepSeekUsageResponse
			require.NoError(t, common.Unmarshal([]byte(test.responseJSON), &response))

			balance, err := getDeepSeekBalanceUSD(response, test.usdExchangeRate)
			if test.wantErrContains != "" {
				require.Error(t, err)
				assert.Contains(t, err.Error(), test.wantErrContains)
				return
			}

			require.NoError(t, err)
			assert.InDelta(t, test.want, balance, 1e-12)
		})
	}
}

func TestUpdateChannelNewAPIBalanceUsesTheSmallerRemainingQuota(t *testing.T) {
	for _, tc := range []struct {
		name    string
		usage   string
		want    float64
		wantErr string
	}{
		{name: "user quota below the key quota", usage: `{"code":true,"data":{"total_available":2000000,"unlimited_quota":false,"user_quota":{"total_available":500000}}}`, want: 0.5},
		{name: "key quota below the user quota", usage: `{"code":true,"data":{"total_available":500000,"unlimited_quota":false,"user_quota":{"total_available":2000000}}}`, want: 0.5},
		{name: "unlimited key uses the user quota", usage: `{"code":true,"data":{"total_available":0,"unlimited_quota":true,"user_quota":{"total_available":3000000}}}`, want: 3},
		{name: "key quota alone without user quota", usage: `{"code":true,"data":{"total_available":1500000,"unlimited_quota":false}}`, want: 1.5},
		{name: "unlimited key without user quota", usage: `{"code":true,"data":{"total_available":0,"unlimited_quota":true}}`, wantErr: "Allow querying user quota"},
		{name: "upstream rejects the key", usage: `{"success":false,"message":"invalid token"}`, wantErr: "invalid token"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			setupSub2APIBalanceTest(t)
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				switch r.URL.Path {
				case "/api/usage/token/":
					assert.Equal(t, "Bearer sk-upstream", r.Header.Get("Authorization"))
					_, _ = w.Write([]byte(tc.usage))
				case "/api/status":
					assert.Empty(t, r.Header.Get("Authorization"), "the key is not sent to the public status endpoint")
					_, _ = w.Write([]byte(`{"success":true,"data":{"quota_per_unit":1000000}}`))
				default:
					http.NotFound(w, r)
				}
			}))
			defer server.Close()
			baseURL := server.URL + "/"
			channel := &model.Channel{Type: constant.ChannelTypeNewAPI, BaseURL: &baseURL, Key: "sk-upstream", Name: "new-api-upstream"}
			require.NoError(t, model.DB.Create(channel).Error)

			result, err := updateChannelBalance(channel)
			if tc.wantErr != "" {
				require.ErrorContains(t, err, tc.wantErr)
				return
			}
			require.NoError(t, err)
			assert.InDelta(t, tc.want, result.Balance, 1e-9)
			assert.InDelta(t, tc.want, channel.Balance, 1e-9)
		})
	}
}

func TestIsZhipuGLMChannel(t *testing.T) {
	for _, tc := range []struct {
		name        string
		channelType int
		baseURL     *string
		want        bool
	}{
		{"Zhipu V4 on the default address", constant.ChannelTypeZhipu_v4, nil, true},
		{"Zhipu V4 with an empty base URL", constant.ChannelTypeZhipu_v4, common.GetPointer(""), true},
		{"Zhipu V4 on the GLM Coding Plan", constant.ChannelTypeZhipu_v4, common.GetPointer("glm-coding-plan"), true},
		{"legacy Zhipu on open.bigmodel.cn", constant.ChannelTypeZhipu, common.GetPointer("https://open.bigmodel.cn"), true},
		{"OpenAI channel on the coding endpoint", constant.ChannelTypeOpenAI, common.GetPointer("https://open.bigmodel.cn/api/coding/paas/v4"), true},
		{"Anthropic channel on the Anthropic endpoint", constant.ChannelTypeAnthropic, common.GetPointer("https://Open.BigModel.cn/api/anthropic"), true},
		{"Zhipu V4 on the international plan", constant.ChannelTypeZhipu_v4, common.GetPointer("glm-coding-plan-international"), false},
		{"OpenAI channel on z.ai", constant.ChannelTypeOpenAI, common.GetPointer("https://api.z.ai/api/coding/paas/v4"), false},
		{"Zhipu V4 behind a relay", constant.ChannelTypeZhipu_v4, common.GetPointer("https://relay.example.com"), false},
		{"a look-alike host", constant.ChannelTypeOpenAI, common.GetPointer("https://open.bigmodel.cn.example.com/v1"), false},
		{"OpenAI channel on the default address", constant.ChannelTypeOpenAI, nil, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			channel := &model.Channel{Type: tc.channelType, BaseURL: tc.baseURL}
			assert.Equal(t, tc.want, isZhipuGLMChannel(channel))
		})
	}
}

const (
	zhipuQuotaPath        = "/api/monitor/usage/quota/limit"
	zhipuSubscriptionPath = "/api/biz/subscription/list"
	zhipuAccountPath      = "/api/biz/account/query-customer-account-report"
	zhipuRejectedReply    = `{"code":1000,"msg":"身份验证失败。","success":false}`
	// zhipuPlanDetail is the balance detail of zhipuPlanReplies.
	zhipuPlanDetail = `{"amount":null,"currency":"","unlimited":false,
		"windows":[
			{"name":{"en":"5-hour credits","zh":"5 小时积分","zh-TW":"5 小時積分"},"used":0,"limit":2000,"remaining":2000},
			{"name":{"en":"Weekly credits","zh":"每周积分","zh-TW":"每週積分"},"used":284,"limit":10000,"remaining":9715,"resetAt":1797214378}],
		"subscriptions":[{"name":"GLM Coding Lite","status":"VALID","billing_cycle":"quarterly",
			"valid_from":1797213600,"valid_until":1804989600,"next_renew_date":"2026-12-14",
			"auto_renew":false,"payment_pending":true,"renew_price":283.2,"currency":"CNY"}],
		"account_balance":{"amount":0,"currency":"CNY"}}`
)

// zhipuPlanReplies are the open platform's replies, as captured, for an
// account with a GLM Coding Lite plan and no pay-as-you-go balance.
var zhipuPlanReplies = map[string]string{
	zhipuQuotaPath: `{"code":200,"msg":"操作成功","data":{"limits":[` +
		`{"type":"CREDIT_LIMIT","unit":3,"number":5,"usage":2000,"currentValue":0,"remaining":2000,"percentage":0},` +
		`{"type":"CREDIT_LIMIT","unit":6,"number":1,"usage":10000,"currentValue":284,"remaining":9715,"percentage":2,"nextResetTime":1797214378963}` +
		`],"level":"lite"},"success":true}`,
	zhipuSubscriptionPath: `{"code":200,"msg":"操作成功","data":[{"id":"1","customerId":"customer-123","agreementNo":"agreement-456",` +
		`"orderNo":"order-789","productId":"product-1","productName":"GLM Coding Lite","status":"VALID","purchaseTime":"2026-09-14 10:13:22",` +
		`"valid":"2026-12-14 10:00:00-2027-03-14 10:00:00","autoRenew":0,"actualPrice":283.20,"renewPrice":283.20,"currentPeriod":2,` +
		`"nextRenewTime":"2026-12-14","paymentType":"WAIT_PAY","billingCycle":"quarterly","paymentChannel":"ALI"}],"success":true}`,
	zhipuAccountPath: `{"code":200,"msg":"操作成功","data":{"balance":0E-9,"rechargeAmount":10.000000,"availableBalance":0E-9,` +
		`"frozenBalance":0E-9,"creditStatus":"NOT_OPEN"},"success":true}`,
}

func TestZhipuGLMChannelBalance(t *testing.T) {
	setupChannelGapsTest(t)
	var replies atomic.Pointer[map[string]string]
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		wantAuthorization := "Bearer zhipu-key"
		if r.URL.Path == zhipuQuotaPath {
			wantAuthorization = "zhipu-key"
		}
		if r.Header.Get("Authorization") != wantAuthorization {
			_, _ = io.WriteString(w, zhipuRejectedReply)
			return
		}
		reply, ok := (*replies.Load())[r.URL.Path]
		if !ok {
			http.Error(w, "unavailable", http.StatusServiceUnavailable)
			return
		}
		_, _ = io.WriteString(w, reply)
	}))
	t.Cleanup(upstream.Close)
	previousURL := zhipuOpenPlatformURL
	zhipuOpenPlatformURL = upstream.URL
	t.Cleanup(func() { zhipuOpenPlatformURL = previousURL })

	// insert stores a GLM Coding Plan channel whose USD balance column holds 9.
	insert := func(t *testing.T, autoBan int) *model.Channel {
		t.Helper()
		channel := &model.Channel{Type: constant.ChannelTypeZhipu_v4, BaseURL: common.GetPointer("glm-coding-plan"), Key: "zhipu-key",
			Status: common.ChannelStatusEnabled, Name: "glm", Models: "glm-5.4", Group: "default", Balance: 9, AutoBan: &autoBan}
		require.NoError(t, channel.Insert())
		return channel
	}
	// query runs the balance query of the channel page.
	query := func(t *testing.T, channel *model.Channel, with map[string]string) (bool, string, string) {
		t.Helper()
		replies.Store(&with)
		_, raw := callChannelAPI(t, UpdateChannelBalance, http.MethodGet, "/api/channel/update_balance", "", idParam(channel.Id))
		var response struct {
			Success       bool            `json:"success"`
			Message       string          `json:"message"`
			Balance       float64         `json:"balance"`
			BalanceDetail json.RawMessage `json:"balance_detail"`
		}
		require.NoError(t, common.Unmarshal([]byte(raw), &response))
		if response.Success {
			assert.InDelta(t, storedGapsChannel(t, channel.Id).Balance, response.Balance, 1e-9)
		}
		return response.Success, response.Message, string(response.BalanceDetail)
	}
	storedDetail := func(t *testing.T, id int) string {
		t.Helper()
		detail, err := common.Marshal(storedGapsChannel(t, id).GetBalanceDetail())
		require.NoError(t, err)
		return string(detail)
	}
	with := func(base map[string]string, changes map[string]string) map[string]string {
		merged := maps.Clone(base)
		for path, reply := range changes {
			if reply == "" {
				delete(merged, path)
			} else {
				merged[path] = reply
			}
		}
		return merged
	}

	t.Run("a GLM Coding Plan", func(t *testing.T) {
		channel := insert(t, 1)
		success, message, detail := query(t, channel, zhipuPlanReplies)
		require.True(t, success, message)
		assert.JSONEq(t, zhipuPlanDetail, detail)
		assert.JSONEq(t, zhipuPlanDetail, storedDetail(t, channel.Id))
		stored := storedGapsChannel(t, channel.Id)
		assert.InDelta(t, 9.0, stored.Balance, 1e-9, "the quota windows are the balance; the USD balance stays")
		assert.Positive(t, stored.BalanceUpdatedTime)
		for _, secret := range []string{"customer-123", "agreement-456", "order-789"} {
			assert.NotContains(t, stored.OtherInfo, secret)
		}
	})

	t.Run("a pay-as-you-go account", func(t *testing.T) {
		channel := insert(t, 1)
		cashReplies := map[string]string{
			zhipuQuotaPath:        `{"code":200,"msg":"操作成功","data":{"limits":[],"level":""},"success":true}`,
			zhipuSubscriptionPath: `{"code":200,"msg":"操作成功","data":[],"success":true}`,
			zhipuAccountPath:      `{"code":200,"msg":"操作成功","data":{"availableBalance":73.000000000},"success":true}`,
		}
		success, message, detail := query(t, channel, cashReplies)
		require.True(t, success, message)
		assert.JSONEq(t, `{"amount":73,"currency":"CNY","unlimited":false,"windows":[]}`, detail)
		assert.InDelta(t, 10.0, storedGapsChannel(t, channel.Id).Balance, 1e-9, "CNY converts at the exchange rate setting")
		success, message, detail = query(t, channel, with(cashReplies, map[string]string{zhipuQuotaPath: ""}))
		require.True(t, success, message)
		assert.JSONEq(t, `{"amount":73,"currency":"CNY","unlimited":false,"windows":[]}`, detail)
		success, _, _ = query(t, channel, map[string]string{})
		assert.False(t, success)
		stored := storedGapsChannel(t, channel.Id).GetBalanceDetail()
		assert.True(t, stored.BalanceUnknown)
		require.NotNil(t, stored.Amount)
		assert.Equal(t, 73.0, *stored.Amount)
	})

	t.Run("a rejected key keeps the last result", func(t *testing.T) {
		channel := insert(t, 1)
		success, message, _ := query(t, channel, zhipuPlanReplies)
		require.True(t, success, message)
		rejected := map[string]string{zhipuQuotaPath: zhipuRejectedReply, zhipuSubscriptionPath: zhipuRejectedReply, zhipuAccountPath: zhipuRejectedReply}
		success, message, _ = query(t, channel, rejected)
		assert.False(t, success)
		assert.Contains(t, message, "code 1000")
		var stored model.ChannelBalanceDetail
		require.NoError(t, common.Unmarshal([]byte(storedDetail(t, channel.Id)), &stored))
		assert.Len(t, stored.Windows, 2)
		assert.Len(t, stored.Subscriptions, 1)
		assert.True(t, stored.BalanceUnknown)
		assert.Contains(t, stored.Error, "身份验证失败")
	})

	t.Run("a percentage-only quota stays a percentage", func(t *testing.T) {
		channel := insert(t, 1)
		quota := with(zhipuPlanReplies, map[string]string{
			zhipuQuotaPath: `{"success":true,"data":{"limits":[{"type":"TOKENS_LIMIT","unit":3,"number":5,"percentage":32}]}}`,
		})
		success, message, _ := query(t, channel, quota)
		require.True(t, success, message)
		detail := storedGapsChannel(t, channel.Id).GetBalanceDetail()
		require.Len(t, detail.Windows, 1)
		assert.Equal(t, "%", detail.Windows[0].Unit)
		assert.Equal(t, 32.0, detail.Windows[0].Used)
		assert.Equal(t, 100.0, detail.Windows[0].Limit)
		assert.Nil(t, detail.Amount)
	})

	t.Run("an active plan with unreadable quota cannot be disabled as unfunded", func(t *testing.T) {
		for _, limits := range []string{`[]`, `null`, `[{"usage":2000,"currentValue":2}]`} {
			channel := insert(t, 1)
			quota := with(zhipuPlanReplies, map[string]string{
				zhipuQuotaPath: `{"success":true,"data":{"limits":` + limits + `}}`,
			})
			replies.Store(&quota)
			updateBalanceInRun(storedGapsChannel(t, channel.Id))
			stored := storedGapsChannel(t, channel.Id)
			assert.Equal(t, common.ChannelStatusEnabled, stored.Status)
			detail := stored.GetBalanceDetail()
			require.NotNil(t, detail)
			assert.True(t, detail.BalanceUnknown)
			assert.NotEmpty(t, detail.Error)
			assert.Nil(t, detail.Amount)
			require.Len(t, detail.Subscriptions, 1)
			assert.Zero(t, stored.BalanceUpdatedTime)
		}
	})

	t.Run("a balance that could not be stored cannot trigger a disable", func(t *testing.T) {
		channel := &model.Channel{Id: -1, Key: "zhipu-key"}
		replies.Store(&zhipuPlanReplies)
		result, err := updateZhipuGLMBalance(channel)
		require.Error(t, err)
		assert.Nil(t, result.Detail)
	})

	t.Run("a part that fails keeps its last value", func(t *testing.T) {
		channel := insert(t, 1)
		success, message, _ := query(t, channel, zhipuPlanReplies)
		require.True(t, success, message)
		success, message, detail := query(t, channel, with(zhipuPlanReplies, map[string]string{
			zhipuQuotaPath:        strings.Replace(zhipuPlanReplies[zhipuQuotaPath], `"currentValue":284`, `"currentValue":300`, 1),
			zhipuSubscriptionPath: "",
			zhipuAccountPath:      zhipuRejectedReply,
		}))
		require.True(t, success, message)
		assert.JSONEq(t, strings.Replace(zhipuPlanDetail, `"used":284`, `"used":300`, 1), detail)
	})

	// A plan's channel with automatic disabling on is not taken for used up by
	// its zero pay-as-you-go balance. TestGapsBalanceRunDisablesOnlyWhatIsUsedUp
	// covers what an update of all balances disables.
	t.Run("an update of all balances keeps a plan", func(t *testing.T) {
		for name, planReplies := range map[string]map[string]string{
			"with no pay-as-you-go balance": zhipuPlanReplies,
			"whose quota could not be read": with(zhipuPlanReplies, map[string]string{zhipuQuotaPath: ""}),
		} {
			t.Run(name, func(t *testing.T) {
				channel := insert(t, 1)
				require.NoError(t, model.DB.Model(&model.Channel{}).Where("id = ?", channel.Id).Update("balance", 0).Error, "a new channel has no USD balance")
				replies.Store(&planReplies)
				updateBalanceInRun(storedGapsChannel(t, channel.Id))
				assert.Equal(t, common.ChannelStatusEnabled, storedGapsChannel(t, channel.Id).Status)
			})
		}
	})
}
