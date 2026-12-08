package controller

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/service"
)

// zhipuOpenPlatformURL is where the account of a Zhipu GLM channel is
// queried, whatever base URL the channel relays through, so that its key is
// sent to Zhipu only. Tests point it at a local server.
var zhipuOpenPlatformURL = "https://open.bigmodel.cn"

// zhipuRequestTimeout bounds each of the three requests of an account query,
// which together stay within balanceQueryTimeout.
const zhipuRequestTimeout = 8 * time.Second

const maxZhipuResponseBytes = 256 << 10

const zhipuQuotaEndpoint = "/api/monitor/usage/quota/limit"

// zhipuTimeZone is Beijing time, in which the open platform reports dates.
var zhipuTimeZone = time.FixedZone("CST", 8*60*60)

var zhipuDateTimePattern = regexp.MustCompile(`\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}`)

// isZhipuGLMChannel reports whether a channel relays to Zhipu's mainland open
// platform (bigmodel.cn) with its own key: a Zhipu channel on the default
// address or the GLM Coding Plan, or a channel of any type whose base URL is on
// bigmodel.cn. The international platform (z.ai) and relays in front of Zhipu
// are not: the account query would send the key to another account system.
// web/src/features/channels/lib/zhipu-glm.ts applies the same rule.
func isZhipuGLMChannel(channel *model.Channel) bool {
	baseURL := ""
	if channel.BaseURL != nil {
		baseURL = strings.TrimSpace(*channel.BaseURL)
	}
	if channel.Type == constant.ChannelTypeZhipu || channel.Type == constant.ChannelTypeZhipu_v4 {
		if baseURL == "" || baseURL == "glm-coding-plan" {
			return true
		}
	}
	parsed, err := url.Parse(baseURL)
	if err != nil || (parsed.Scheme != "https" && parsed.Scheme != "http") {
		return false
	}
	host := strings.ToLower(parsed.Hostname())
	return host == "open.bigmodel.cn" || host == "bigmodel.cn"
}

// zhipuEnvelope is a response of the open platform. A rejected key still
// answers HTTP 200, with success false and the reason in code and msg.
type zhipuEnvelope[T any] struct {
	Code    int    `json:"code"`
	Msg     string `json:"msg"`
	Success bool   `json:"success"`
	Data    T      `json:"data"`
}

// getZhipuAccountData reads one account endpoint of the open platform with a
// channel's key, through the channel's proxy.
func getZhipuAccountData[T any](channel *model.Channel, key string, path string) (T, error) {
	var envelope zhipuEnvelope[T]
	ctx, cancel := context.WithTimeout(context.Background(), zhipuRequestTimeout)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, zhipuOpenPlatformURL+path, nil)
	if err != nil {
		return envelope.Data, err
	}
	if path == zhipuQuotaEndpoint {
		request.Header.Set("Authorization", key)
	} else {
		request.Header.Set("Authorization", "Bearer "+key)
	}
	response, err := sendChannelRequest(channel, request)
	if err != nil {
		return envelope.Data, err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return envelope.Data, fmt.Errorf("%s status code: %d", path, response.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(response.Body, maxZhipuResponseBytes+1))
	if err != nil {
		return envelope.Data, err
	}
	if len(body) > maxZhipuResponseBytes {
		return envelope.Data, fmt.Errorf("%s response exceeds %d bytes", path, maxZhipuResponseBytes)
	}
	if err := common.Unmarshal(body, &envelope); err != nil {
		return envelope.Data, fmt.Errorf("%s invalid response: %w", path, err)
	}
	if !envelope.Success {
		return envelope.Data, fmt.Errorf("Zhipu rejected the query: code %d, %s", envelope.Code, envelope.Msg)
	}
	return envelope.Data, nil
}

// queryZhipuQuotaWindows reads the quota windows of the account's GLM Coding
// Plan, none without a plan.
func queryZhipuQuotaWindows(channel *model.Channel, key string) ([]jsplugin.BalanceWindow, error) {
	data, err := getZhipuAccountData[struct {
		Limits []struct {
			Type          string   `json:"type"`
			Unit          int      `json:"unit"`
			Number        int      `json:"number"`
			Usage         float64  `json:"usage"`
			CurrentValue  *float64 `json:"currentValue"`
			Remaining     *float64 `json:"remaining"`
			Percentage    *float64 `json:"percentage"`
			NextResetTime int64    `json:"nextResetTime"`
		} `json:"limits"`
	}](channel, key, zhipuQuotaEndpoint)
	if err != nil {
		return nil, err
	}
	if data.Limits == nil {
		return nil, errors.New("GLM quota report is missing limits")
	}
	windows := make([]jsplugin.BalanceWindow, 0, len(data.Limits))
	for _, limit := range data.Limits {
		if strings.TrimSpace(limit.Type) == "" {
			continue
		}
		window := jsplugin.BalanceWindow{
			Name:    zhipuQuotaWindowName(limit.Type, limit.Unit, limit.Number),
			ResetAt: limit.NextResetTime / 1000,
		}
		switch {
		case limit.Usage > 0 && limit.CurrentValue != nil && *limit.CurrentValue >= 0:
			window.Used, window.Limit = *limit.CurrentValue, limit.Usage
			if limit.Remaining != nil && *limit.Remaining >= 0 {
				window.Remaining = limit.Remaining
			}
		case limit.Percentage != nil && *limit.Percentage >= 0 && *limit.Percentage <= 100:
			window.Used, window.Limit, window.Unit = *limit.Percentage, 100, "%"
		default:
			continue
		}
		windows = append(windows, window)
	}
	if len(data.Limits) > 0 && len(windows) == 0 {
		return nil, errors.New("GLM quota report has no readable windows")
	}
	return windows, nil
}

// zhipuQuotaWindowName names a quota window by its period and what it counts.
// The open platform reports the period as number × unit: unit 3 is hours, as
// the 5-hour window shows; 6 is weeks and 5 months, as their reset times show.
// An unknown unit or type is named with its raw value.
func zhipuQuotaWindowName(limitType string, unit int, number int) jsplugin.LocalizedText {
	subjects := map[string][3]string{
		"CREDIT_LIMIT": {"credits", "积分", "積分"},
		"TOKENS_LIMIT": {"tokens", "Token", "Token"},
		"TIME_LIMIT":   {"MCP calls", "MCP 调用", "MCP 呼叫"},
	}
	subject, ok := subjects[limitType]
	if !ok {
		subject = [3]string{limitType, limitType, limitType}
	}
	var period [3]string
	switch {
	case unit == 3:
		period = [3]string{fmt.Sprintf("%d-hour ", number), fmt.Sprintf("%d 小时", number), fmt.Sprintf("%d 小時", number)}
	case unit == 6 && number == 1:
		period = [3]string{"Weekly ", "每周", "每週"}
	case unit == 6:
		period = [3]string{fmt.Sprintf("%d-week ", number), fmt.Sprintf("%d 周", number), fmt.Sprintf("%d 週", number)}
	case unit == 5 && number == 1:
		period = [3]string{"Monthly ", "每月", "每月"}
	case unit == 5:
		period = [3]string{fmt.Sprintf("%d-month ", number), fmt.Sprintf("%d 个月", number), fmt.Sprintf("%d 個月", number)}
	default:
		raw := fmt.Sprintf(" (%d × unit %d)", number, unit)
		return jsplugin.LocalizedText{"en": subject[0] + raw, "zh": subject[1] + raw, "zh-TW": subject[2] + raw}
	}
	return jsplugin.LocalizedText{"en": period[0] + subject[0], "zh": period[1] + subject[1], "zh-TW": period[2] + subject[2]}
}

// queryZhipuSubscriptions reads the plans of the account, keeping what the
// channel page shows and leaving out the customer, agreement and order numbers.
func queryZhipuSubscriptions(channel *model.Channel, key string) ([]model.ChannelSubscription, error) {
	data, err := getZhipuAccountData[[]struct {
		ProductName   string   `json:"productName"`
		Status        string   `json:"status"`
		Valid         string   `json:"valid"`
		AutoRenew     int      `json:"autoRenew"`
		RenewPrice    *float64 `json:"renewPrice"`
		NextRenewTime string   `json:"nextRenewTime"`
		PaymentType   string   `json:"paymentType"`
		BillingCycle  string   `json:"billingCycle"`
	}](channel, key, "/api/biz/subscription/list")
	if err != nil {
		return nil, err
	}
	if data == nil {
		return nil, errors.New("GLM subscription report is missing the subscription list")
	}
	subscriptions := make([]model.ChannelSubscription, 0, len(data))
	for _, item := range data {
		subscription := model.ChannelSubscription{
			Name:           item.ProductName,
			Status:         item.Status,
			BillingCycle:   item.BillingCycle,
			AutoRenew:      item.AutoRenew == 1,
			PaymentPending: item.PaymentType == "WAIT_PAY",
			RenewPrice:     item.RenewPrice,
			Currency:       "CNY",
		}
		// valid is "<from>-<until>", each "2006-01-02 15:04:05" in Beijing time.
		if bounds := zhipuDateTimePattern.FindAllString(item.Valid, 2); len(bounds) == 2 {
			from, fromErr := time.ParseInLocation(time.DateTime, bounds[0], zhipuTimeZone)
			until, untilErr := time.ParseInLocation(time.DateTime, bounds[1], zhipuTimeZone)
			if fromErr == nil && untilErr == nil {
				subscription.ValidFrom, subscription.ValidUntil = from.Unix(), until.Unix()
			}
		}
		// nextRenewTime is a date in Beijing time, kept as the date it is.
		if _, err := time.Parse(time.DateOnly, item.NextRenewTime); err == nil {
			subscription.NextRenewDate = item.NextRenewTime
		}
		subscriptions = append(subscriptions, subscription)
	}
	return subscriptions, nil
}

// queryZhipuAccountBalance reads the pay-as-you-go balance of the account in
// CNY.
func queryZhipuAccountBalance(channel *model.Channel, key string) (model.ChannelAccountBalance, error) {
	data, err := getZhipuAccountData[struct {
		AvailableBalance *float64 `json:"availableBalance"`
	}](channel, key, "/api/biz/account/query-customer-account-report")
	if err != nil {
		return model.ChannelAccountBalance{}, err
	}
	if data.AvailableBalance == nil {
		return model.ChannelAccountBalance{}, fmt.Errorf("account report is missing availableBalance")
	}
	return model.ChannelAccountBalance{Amount: *data.AvailableBalance, Currency: "CNY"}, nil
}

// updateZhipuGLMBalance queries the account of a Zhipu GLM channel and stores
// it as the channel's balance detail. The quota windows of a GLM Coding Plan
// are the balance, with the pay-as-you-go balance beside them; an account
// without a plan has its pay-as-you-go balance as the balance, in CNY and
// converted to the USD balance. The query fails when neither is read. A part
// that fails while the other parts are read keeps its last stored value.
func updateZhipuGLMBalance(channel *model.Channel) (channelBalanceResult, error) {
	key := strings.TrimSpace(channel.Key)
	windows, quotaErr := queryZhipuQuotaWindows(channel, key)
	subscriptions, subscriptionErr := queryZhipuSubscriptions(channel, key)
	account, accountErr := queryZhipuAccountBalance(channel, key)
	activePlan := slices.ContainsFunc(subscriptions, func(subscription model.ChannelSubscription) bool {
		return subscription.Status == "VALID"
	})
	// Accounts without a subscription can still report their cash balance
	// when the Coding Plan quota endpoint is unavailable.
	useCash := len(windows) == 0 && subscriptionErr == nil && !activePlan
	balance := jsplugin.BalanceResult{Windows: windows}
	var queryErr error
	switch {
	case useCash:
		queryErr = accountErr
		if accountErr == nil {
			balance.Amount, balance.Currency = &account.Amount, account.Currency
		}
	case quotaErr != nil:
		queryErr = quotaErr
	case len(windows) == 0:
		queryErr = errors.New("GLM plan quota is unavailable")
	}
	for _, partErr := range []error{quotaErr, subscriptionErr, accountErr} {
		if partErr != nil && partErr != queryErr {
			common.SysLog(common.LogText("Zhipu account query partly failed: channel_id=%d, error=%s", channel.Id, balanceErrorText(partErr, key)))
		}
	}
	if queryErr != nil {
		queryErr = errors.New(balanceErrorText(queryErr, key))
	}
	var usdBalance *float64
	if converted, ok := service.PluginBalanceUSD(balance); ok {
		usdBalance = &converted
	}
	detail, err := model.UpdateChannelBalanceDetail(channel.Id, func(stored *model.ChannelBalanceDetail) (*model.ChannelBalanceDetail, *float64) {
		next := &model.ChannelBalanceDetail{BalanceResult: balance, Subscriptions: subscriptions}
		if !useCash && accountErr == nil {
			next.AccountBalance = &account
		}
		if queryErr != nil {
			next.BalanceUnknown, next.Error = true, queryErr.Error()
		}
		if stored != nil {
			if next.BalanceUnknown && accountErr != nil {
				next.Amount, next.Currency = stored.Amount, stored.Currency
			}
			// Keep the previous windows beside the failure and last good time.
			if !useCash && next.BalanceUnknown {
				next.Windows = stored.Windows
			}
			if subscriptionErr != nil {
				next.Subscriptions = stored.Subscriptions
			}
			if !useCash && accountErr != nil {
				next.AccountBalance = stored.AccountBalance
			}
		}
		return next, usdBalance
	})
	if err != nil {
		common.SysError(common.LogText("failed to store balance detail: channel_id=%d, error=%v", channel.Id, err))
		return channelBalanceResult{}, err
	}
	if usdBalance != nil {
		channel.Balance, channel.BalanceUpdatedTime = *usdBalance, common.GetTimestamp()
	}
	return channelBalanceResult{Balance: channel.Balance, Detail: detail}, queryErr
}
