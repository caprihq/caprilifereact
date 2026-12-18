import type { StoreProduct } from '@/services/native'

/**
 * What the subscription buttons and the terms under them say.
 *
 * The price belongs on the button, not behind it. Asking someone to tap *buy* to
 * discover the cost is both a poor way to ask for money and the thing App Review
 * checks on a subscription screen. So is the billing period: "$4.99" alone does not
 * say whether that is a month or a year.
 *
 * When the store cannot be reached the plan is still named, without a figure —
 * better a button that says what it is than one that invents a price or disappears.
 */

export type PlanOption = {
  readonly id: string
  readonly label: string
  /** How often the price is charged, shown after it: "$4.99/month". */
  readonly period: 'month' | 'year'
}

const productFor = (option: PlanOption, products: readonly StoreProduct[]) =>
  products.find((product) => product.id === option.id)

/** "$4.99/month", or null when the store has not said. */
export const billedPrice = (
  option: PlanOption,
  products: readonly StoreProduct[],
): string | null => {
  const price = productFor(option, products)?.priceString
  return price ? `${price}/${option.period}` : null
}

export const priceLabelFor = (
  option: PlanOption,
  products: readonly StoreProduct[],
): string => {
  const billed = billedPrice(option, products)
  return billed ? `${option.label} · ${billed}` : option.label
}

/** True once the store has answered, so the screen can wait rather than flash a price in. */
export const hasPrices = (products: readonly StoreProduct[]): boolean => products.length > 0

/** An introductory offer as the store describes it. */
export type IntroOffer = {
  readonly price: number
  readonly periodUnit: string
  readonly periodNumberOfUnits: number
  readonly cycles: number
}

const DAYS_PER_UNIT: Readonly<Record<string, number>> = { DAY: 1, WEEK: 7 }

/**
 * A free trial's length in days, or null when the offer is not a free trial.
 *
 * Only days and weeks are counted: "a 1-month free trial" is not a fixed number of
 * days, and saying one would be a promise the store does not keep. A trial in months
 * is still shown by Apple's own purchase sheet.
 */
export const freeTrialDays = (offer: IntroOffer | null): number | null => {
  if (!offer || offer.price !== 0) return null
  const perUnit = DAYS_PER_UNIT[offer.periodUnit]
  if (perUnit === undefined || offer.periodNumberOfUnits <= 0) return null
  return offer.periodNumberOfUnits * perUnit * Math.max(1, offer.cycles)
}

/** Whether buying this option starts a free trial for this person. */
export const startsTrial = (option: PlanOption, products: readonly StoreProduct[]): boolean =>
  (productFor(option, products)?.trialDays ?? null) !== null

const STANDARD_TERMS =
  'Subscriptions renew automatically and can be canceled in your Apple ID settings.'

/**
 * The terms under the buttons.
 *
 * With a trial, Apple requires the screen to say how long it lasts, what is charged
 * after it and how often, that it renews on its own, and how to stop it. Shown only
 * to someone the store says can still take the trial: promising one to a person who
 * has used it would charge them on the first tap.
 */
export const renewalTerms = (
  options: readonly PlanOption[],
  products: readonly StoreProduct[],
): string => {
  const withTrial = options.filter((option) => startsTrial(option, products))
  const days = withTrial
    .map((option) => productFor(option, products)?.trialDays ?? null)
    .find((value) => value !== null)
  if (days === undefined) return STANDARD_TERMS

  const prices = withTrial
    .map((option) => billedPrice(option, products))
    .filter((price): price is string => price !== null)
    .join(' or ')

  return (
    `Includes a ${String(days)}-day free trial, then ${prices}. ` +
    'Your subscription renews automatically unless you cancel at least 24 hours before ' +
    'the trial ends. Cancel anytime in your Apple ID settings.'
  )
}
