import { createPinia, setActivePinia } from 'pinia'
import { afterEach, describe, expect, it } from 'vitest'
import { setLocale } from '@/i18n'
import { usePropertyStore } from '@/stores/property'
import { formatBalance, formatDateTime, formatDateWeekday, formatDateWeekdayLong, formatMoney, formatMoneyCompact, formatNumber, formatPercent, localizeDates, setDisplayTimeZone, setMoneyDecimals } from './format'

describe('formatMoney', () => {
  afterEach(() => setLocale('en'))

  it('groups the digits with the separators of the language, as text', () => {
    expect(formatMoney('2442000')).toBe('2,442,000')
    expect(formatMoney('-15000.5')).toBe('-15,000.5')
    expect(formatMoney('999')).toBe('999')
    expect(formatMoney('12345678901234567890.123')).toBe('12,345,678,901,234,567,890.123')
    setLocale('id')
    expect(formatMoney('2442000')).toBe('2.442.000')
    expect(formatMoney('-15000.5')).toBe('-15.000,5')
  })

  it('leaves what is not an amount alone', () => {
    expect(formatMoney('')).toBe('')
    expect(formatMoney(null)).toBe('')
    expect(formatMoney('n/a')).toBe('n/a')
  })
})

describe('formatMoney and the decimals of the currency', () => {
  afterEach(() => {
    setLocale('en')
    setMoneyDecimals(null)
  })

  it('shows exactly the decimals of the property, without rounding', () => {
    setLocale('id')
    setMoneyDecimals(0) // rupiah
    expect(formatMoney('250000.000')).toBe('250.000')
    expect(formatMoney('-250000.000')).toBe('-250.000')
    expect(formatMoney('0.000')).toBe('0')
    expect(formatMoney('-0.000')).toBe('0')
    setMoneyDecimals(2)
    expect(formatMoney('1234.5')).toBe('1.234,50')
    expect(formatMoney('1234')).toBe('1.234,00')
    expect(formatMoney('-1234.500')).toBe('-1.234,50')
    expect(formatMoney(1234.5)).toBe('1.234,50')
  })

  it('keeps a digit beyond the decimals of the currency that is not zero, as it is: never rounded, never dropped', () => {
    setLocale('id')
    setMoneyDecimals(0)
    expect(formatMoney('100.500')).toBe('100,5')
    expect(formatMoney('-100.500')).toBe('-100,5')
    expect(formatMoney('0.001')).toBe('0,001')
    setMoneyDecimals(2)
    expect(formatMoney('1234.567')).toBe('1.234,567')
    expect(formatMoney('1234.5670')).toBe('1.234,567')
  })

  it('writes the same in English', () => {
    setMoneyDecimals(0)
    expect(formatMoney('250000.000')).toBe('250,000')
    expect(formatMoney('100.500')).toBe('100.5')
    setMoneyDecimals(2)
    expect(formatMoney('1234.5')).toBe('1,234.50')
    expect(formatMoney('-15000')).toBe('-15,000.00')
  })

  it('takes the decimals from the caller when it names them, and without a property shows no zeros it does not need', () => {
    setMoneyDecimals(0)
    expect(formatMoney('1234.5', 2)).toBe('1,234.50')
    expect(formatMoney('1500000.000', 3)).toBe('1,500,000.000')
    setMoneyDecimals(null)
    expect(formatMoney('1500000.000')).toBe('1,500,000')
    expect(formatMoney('1500000.250')).toBe('1,500,000.25')
  })

  it('follows the property that is open, also on a page drawn before it was loaded', () => {
    setActivePinia(createPinia())
    const property = usePropertyStore()
    expect(formatMoney('1234.5')).toBe('1,234.5')
    property.current = { id: 1, currency_decimals: 2 } as never
    expect(formatMoney('1234.5')).toBe('1,234.50')
    property.current = { id: 2, currency_decimals: 0 } as never
    expect(formatMoney('1234.500')).toBe('1,234.5')
    expect(formatMoney('1234.000')).toBe('1,234')
    property.current = null
    expect(formatMoney('1234.000')).toBe('1,234')
  })

  it('says "credit" with the same decimals, and leaves a number that is not money as the server sent it', () => {
    setMoneyDecimals(2)
    expect(formatBalance('-1200000')).toBe('1,200,000.00 credit')
    expect(formatBalance('1200000.5')).toBe('1,200,000.50')
    expect(formatBalance('-1200000.000', 0)).toBe('1,200,000 credit')
    expect(formatNumber('1250.50')).toBe('1,250.50')
    expect(formatNumber('12')).toBe('12')
    expect(formatMoneyCompact('999', 'IDR')).toBe('IDR 999')
  })
})

describe('formatDateTime', () => {
  afterEach(() => setDisplayTimeZone(null))

  it('shows an instant on the wall clock of the property, without seconds, never in UTC unless the property is', () => {
    setDisplayTimeZone('Asia/Jakarta')
    expect(formatDateTime('2026-09-30T06:05:00Z')).toBe('30 Sep 2026 13:05')
    expect(formatDateTime('2026-09-30T13:05:00+07:00')).toBe('30 Sep 2026 13:05')
    expect(formatDateTime('2026-09-30T23:30:00.123Z')).toBe('1 Oct 2026 06:30') // past midnight there: the next day
    setDisplayTimeZone('Asia/Jayapura')
    expect(formatDateTime('2026-09-30T06:05:00Z')).toBe('30 Sep 2026 15:05')
    setDisplayTimeZone('UTC')
    expect(formatDateTime('2026-09-30T06:05:00Z')).toBe('30 Sep 2026 06:05')
  })

  it('uses the zone of the browser until the clock of a property is loaded, and leaves what is not an instant alone', () => {
    const browser = new Intl.DateTimeFormat('en-GB', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date('2026-09-30T06:05:00Z'))
    const hh = browser.find((p) => p.type === 'hour')?.value
    expect(formatDateTime('2026-09-30T06:05:00Z')).toContain(` ${hh}:05`)
    expect(formatDateTime('soon')).toBe('soon')
    expect(formatDateTime('')).toBe('')
    setDisplayTimeZone('Not/AZone')
    expect(formatDateTime('2026-09-30T06:05:00Z')).toBe('2026-09-30T06:05:00Z')
  })
})

describe('formatPercent', () => {
  afterEach(() => setLocale('en'))

  it('uses the decimal separator of the language and keeps the digits the server sent', () => {
    expect(formatPercent('67.35')).toBe('67.35%')
    expect(formatPercent('0.00')).toBe('0.00%')
    setLocale('id')
    expect(formatPercent('67.35')).toBe('67,35%')
    expect(formatPercent('100')).toBe('100%')
    expect(formatPercent('n/a')).toBe('n/a')
    expect(formatPercent(null)).toBe('')
  })
})

describe('formatMoneyCompact', () => {
  afterEach(() => setLocale('en'))

  it('abbreviates a rupiah amount in Indonesian: rb, jt, M (miliar), T', () => {
    setLocale('id')
    expect(formatMoneyCompact('975000', 'IDR')).toBe('Rp 975 rb')
    expect(formatMoneyCompact('1250000', 'IDR')).toBe('Rp 1,25 jt')
    expect(formatMoneyCompact('12500000', 'IDR')).toBe('Rp 12,5 jt')
    expect(formatMoneyCompact('125000000', 'IDR')).toBe('Rp 125 jt')
    expect(formatMoneyCompact('1200000000', 'IDR')).toBe('Rp 1,2 M')
    expect(formatMoneyCompact('2500000000000', 'IDR')).toBe('Rp 2,5 T')
    expect(formatMoneyCompact('-1250000', 'IDR')).toBe('-Rp 1,25 jt')
  })

  it('abbreviates it in English: K, M, B', () => {
    expect(formatMoneyCompact('975000', 'IDR')).toBe('IDR 975K')
    expect(formatMoneyCompact('1250000', 'IDR')).toBe('IDR 1.25M')
    expect(formatMoneyCompact('1200000000', 'IDR')).toBe('IDR 1.2B')
  })

  it('shows a small amount whole, and handles zero and what is not an amount', () => {
    setLocale('id')
    expect(formatMoneyCompact('0', 'IDR')).toBe('Rp 0')
    expect(formatMoneyCompact('999', 'IDR')).toBe('Rp 999')
    expect(formatMoneyCompact('', 'IDR')).toBe('')
    expect(formatMoneyCompact('n/a', 'IDR')).toBe('n/a')
  })

  it('gives another currency its code and the compact notation of the browser', () => {
    expect(formatMoneyCompact('1250000', 'USD')).toBe('USD 1.25M')
    expect(formatMoneyCompact('975000', 'USD')).toBe('USD 975K')
  })
})

describe('formatBalance and formatDateWeekday', () => {
  afterEach(() => setLocale('en'))

  it('says "credit" for a negative balance instead of a bare minus sign', () => {
    expect(formatBalance('1200000')).toBe('1,200,000')
    expect(formatBalance('-1200000')).toBe('1,200,000 credit')
    setLocale('id')
    expect(formatBalance('-1200000')).toBe('1.200.000 kredit')
    expect(formatBalance('0')).toBe('0')
  })

  it('writes a date with its weekday for the line under a date input', () => {
    expect(formatDateWeekday('2026-10-10')).toBe('Sat, 10 Oct 2026')
    setLocale('id')
    expect(formatDateWeekday('2026-10-10')).toBe('Sab, 10 Okt 2026')
    expect(formatDateWeekday('')).toBe('')
    expect(formatDateWeekday('2026-13-45')).toBe('')
    expect(formatDateWeekday('soon')).toBe('')
  })
})

describe('localizeDates', () => {
  it('writes the business dates inside a sentence of the server in the language of the page', () => {
    expect(localizeDates('Day close 2026-09-02')).toBe('Day close 2 Sep 2026')
    expect(localizeDates('from 2026-09-01 to 2026-09-03')).toBe('from 1 Sep 2026 to 3 Sep 2026')
    expect(localizeDates('no date here 12345')).toBe('no date here 12345')
    expect(localizeDates(null)).toBe('')
  })
})

describe('formatDateWeekdayLong', () => {
  afterEach(() => setLocale('en'))

  it('writes the weekday in full for the line under a date field, and leaves the short form of formatDateWeekday as it is', () => {
    expect(formatDateWeekdayLong('2026-11-01')).toBe('Sunday, 1 Nov 2026')
    expect(formatDateWeekday('2026-11-01')).toBe('Sun, 1 Nov 2026')
    setLocale('id')
    expect(formatDateWeekdayLong('2026-11-01')).toBe('Minggu, 1 Nov 2026')
    expect(formatDateWeekdayLong('2026-11-04')).toBe('Rabu, 4 Nov 2026')
    expect(formatDateWeekday('2026-11-01')).toBe('Min, 1 Nov 2026')
    expect(formatDateWeekdayLong('')).toBe('')
    expect(formatDateWeekdayLong('2026-13-45')).toBe('')
    expect(formatDateWeekdayLong('soon')).toBe('')
  })
})
