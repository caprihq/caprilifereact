import {
  billedPrice,
  freeTrialDays,
  hasPrices,
  priceLabelFor,
  renewalTerms,
  startsTrial,
} from './planPricing'
import type { PlanOption } from './planPricing'

const monthly: PlanOption = {
  id: 'capri_executive_monthly',
  label: 'Executive — Monthly',
  period: 'month',
}
const annual: PlanOption = { id: 'capri_executive_annual', label: 'Executive — Annual', period: 'year' }

const product = (id: string, priceString: string, trialDays: number | null = null) => ({
  id,
  priceString,
  trialDays,
})

describe('priceLabelFor', () => {
  it('puts the store price and how often it is charged on the button', () => {
    // Before this, the button said "Executive — Monthly" and the price appeared
    // only in Apple's confirmation sheet, after the user had committed to buying.
    expect(priceLabelFor(monthly, [product(monthly.id, '$4.99')])).toBe(
      'Executive — Monthly · $4.99/month',
    )
    expect(priceLabelFor(annual, [product(annual.id, '$39.99')])).toBe(
      'Executive — Annual · $39.99/year',
    )
  })

  it('uses whatever the store formatted, currency and all', () => {
    // Localisation is the store's job; formatting it ourselves gets it wrong abroad.
    expect(priceLabelFor(monthly, [product(monthly.id, '¥800')])).toContain('¥800')
  })

  it('still names the plan when the store is unreachable', () => {
    expect(priceLabelFor(monthly, [])).toBe('Executive — Monthly')
    expect(billedPrice(monthly, [])).toBeNull()
  })

  it('ignores a price for a different product', () => {
    expect(priceLabelFor(monthly, [product('something_else', '£9.99')])).toBe(
      'Executive — Monthly',
    )
  })
})

describe('hasPrices', () => {
  it('knows whether the store has answered', () => {
    expect(hasPrices([])).toBe(false)
    expect(hasPrices([product('x', '£1')])).toBe(true)
  })
})

describe('freeTrialDays', () => {
  const week = { price: 0, periodUnit: 'WEEK', periodNumberOfUnits: 1, cycles: 1 }

  it('reads a one-week free trial as seven days', () => {
    expect(freeTrialDays(week)).toBe(7)
    expect(freeTrialDays({ ...week, periodUnit: 'DAY', periodNumberOfUnits: 3 })).toBe(3)
  })

  it('is not a free trial when the offer costs something', () => {
    expect(freeTrialDays({ ...week, price: 0.99 })).toBeNull()
  })

  it('does not turn a month into a number of days it cannot promise', () => {
    expect(freeTrialDays({ ...week, periodUnit: 'MONTH' })).toBeNull()
  })

  it('is nothing when there is no offer', () => {
    expect(freeTrialDays(null)).toBeNull()
  })
})

describe('renewalTerms', () => {
  it('states the trial, the price after it, renewal and how to stop it', () => {
    const terms = renewalTerms(
      [monthly, annual],
      [product(monthly.id, '$4.99', 7), product(annual.id, '$39.99', 7)],
    )

    expect(terms).toBe(
      'Includes a 7-day free trial, then $4.99/month or $39.99/year. ' +
        'Your subscription renews automatically unless you cancel at least 24 hours before ' +
        'the trial ends. Cancel anytime in your Apple ID settings.',
    )
  })

  it('names only the plans that carry the trial', () => {
    const terms = renewalTerms(
      [monthly, annual],
      [product(monthly.id, '$4.99', 7), product(annual.id, '$39.99')],
    )

    expect(terms).toContain('then $4.99/month.')
    expect(terms).not.toContain('$39.99')
  })

  it('promises no trial to someone who cannot take one', () => {
    // Already used, or not set up: the store says null, and so does the screen.
    expect(renewalTerms([monthly, annual], [product(monthly.id, '$4.99')])).toBe(
      'Subscriptions renew automatically and can be canceled in your Apple ID settings.',
    )
  })
})

describe('startsTrial', () => {
  it('follows what the store says for that product', () => {
    expect(startsTrial(monthly, [product(monthly.id, '$4.99', 7)])).toBe(true)
    expect(startsTrial(monthly, [product(monthly.id, '$4.99')])).toBe(false)
    expect(startsTrial(monthly, [])).toBe(false)
  })
})
