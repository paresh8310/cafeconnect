export type Cafe = {
  id: string
  name: string
  qr_token: string
  inactive_days: number
  welcome_discount: number
  birthday_discount: number
  winback_discount: number
}

export type DashboardCounts = {
  total_customers: number
  active_customers: number
  inactive_customers: number
  birthdays_today: number
  total_visits: number
  coupons_redeemed: number
  winback_recovered: number
}

export type MessageRow = {
  id: string
  kind: 'welcome' | 'birthday' | 'winback'
  status: 'pending' | 'sending' | 'sent' | 'failed'
  error: string | null
  created_at: string
  sent_at: string | null
  customers: { name: string } | null
}

export type Coupon = {
  code: string
  kind: 'welcome' | 'birthday' | 'winback'
  discount_percent: number
  expires_at: string
}
