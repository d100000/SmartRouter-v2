package model

import (
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
)

// channelBalanceDetailKey is the other_info member of the last balance query.
const channelBalanceDetailKey = "balance_detail"

// ChannelBalanceDetail is the last balance query of a channel, kept in
// other_info: the result in its own currency, the last failure, and for a
// multi-key plugin channel the result of each key by its 0-based index. An
// upstream that reports its plans has them in Subscriptions, and its
// pay-as-you-go balance in AccountBalance when the plan's quota windows are
// the balance.
type ChannelBalanceDetail struct {
	jsplugin.BalanceResult
	Error          string                          `json:"error,omitempty"`
	BalanceUnknown bool                            `json:"balance_unknown,omitempty"`
	Keys           map[string]ChannelBalanceDetail `json:"keys,omitempty"`
	Subscriptions  []ChannelSubscription           `json:"subscriptions,omitempty"`
	AccountBalance *ChannelAccountBalance          `json:"account_balance,omitempty"`
}

// ChannelSubscription is a plan of the upstream account. Times are unix
// seconds, 0 when the upstream does not report them; NextRenewDate is the
// upstream's own calendar date, YYYY-MM-DD.
type ChannelSubscription struct {
	Name           string   `json:"name"`
	Status         string   `json:"status"`
	BillingCycle   string   `json:"billing_cycle,omitempty"`
	ValidFrom      int64    `json:"valid_from,omitempty"`
	ValidUntil     int64    `json:"valid_until,omitempty"`
	NextRenewDate  string   `json:"next_renew_date,omitempty"`
	AutoRenew      bool     `json:"auto_renew"`
	PaymentPending bool     `json:"payment_pending"`
	RenewPrice     *float64 `json:"renew_price,omitempty"`
	Currency       string   `json:"currency,omitempty"`
}

// ChannelAccountBalance is an amount in its currency.
type ChannelAccountBalance struct {
	Amount   float64 `json:"amount"`
	Currency string  `json:"currency"`
}

// GetBalanceDetail returns the channel's last balance query, nil before the
// first one.
func (channel *Channel) GetBalanceDetail() *ChannelBalanceDetail {
	value, ok := channel.GetOtherInfo()[channelBalanceDetailKey]
	if !ok || value == nil {
		return nil
	}
	encoded, err := common.Marshal(value)
	if err != nil {
		return nil
	}
	var detail ChannelBalanceDetail
	if err = common.Unmarshal(encoded, &detail); err != nil {
		return nil
	}
	return &detail
}

// UpdateChannelBalanceDetail stores a balance query of a channel. update gets
// the stored detail, nil before the first query, and returns the detail to
// store, or nil to store nothing, and the new USD balance, if any. When
// another writer changes other_info between the read and the write, on any
// node, update runs again on the newer detail (see UpdateChannelOtherInfo).
// The update time moves when the stored detail has no error, so it is the
// time of the last query that returned a balance.
func UpdateChannelBalanceDetail(channelID int, update func(stored *ChannelBalanceDetail) (*ChannelBalanceDetail, *float64)) (*ChannelBalanceDetail, error) {
	var detail *ChannelBalanceDetail
	_, err := UpdateChannelOtherInfo(channelID, func(channel *Channel) (map[string]any, error) {
		var balance *float64
		detail, balance = update(channel.GetBalanceDetail())
		if detail == nil {
			return nil, nil
		}
		if detail.Windows == nil {
			detail.Windows = []jsplugin.BalanceWindow{}
		}
		info := channel.GetOtherInfo()
		info[channelBalanceDetailKey] = detail
		channel.SetOtherInfo(info)
		updates := map[string]any{}
		if detail.Error == "" {
			updates["balance_updated_time"] = common.GetTimestamp()
		}
		if balance != nil {
			updates["balance"] = *balance
		}
		return updates, nil
	})
	return detail, err
}
