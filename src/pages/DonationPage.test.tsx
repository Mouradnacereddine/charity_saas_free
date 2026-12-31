import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import DonationPage from './DonationPage'
import { lemonSqueezyApi } from '../lib/api'
import i18n from '../i18n'
import frCommon from '../i18n/locales/fr/common.json'
import enCommon from '../i18n/locales/en/common.json'
import arCommon from '../i18n/locales/ar/common.json'

vi.mock('../lib/api', () => ({
  lemonSqueezyApi: {
    getConfig: vi.fn(),
    createCheckout: vi.fn(),
  },
}))

const mockedGetConfig = vi.mocked(lemonSqueezyApi.getConfig)
const mockedCreateCheckout = vi.mocked(lemonSqueezyApi.createCheckout)

describe('DonationPage', () => {
  const assignMock = vi.fn()

  afterEach(async () => {
    await i18n.changeLanguage('ar')
  })

  beforeEach(() => {
    vi.clearAllMocks()
    Object.defineProperty(window, 'location', {
      value: { assign: assignMock },
      writable: true,
    })
    mockedGetConfig.mockResolvedValue({
      data: { enabled: true, currency: 'DZD', minAmount: 67 },
      status: 200,
      statusText: 'OK',
      headers: {},
      config: {},
    } as any)
    mockedCreateCheckout.mockResolvedValue({
      data: { checkoutUrl: 'https://checkout.lemonsqueezy.com/abc' },
      status: 200,
      statusText: 'OK',
      headers: {},
      config: {},
    } as any)
  })

  it('renders the title and the quick amount buttons in DZD (ar → « دج »)', async () => {
    const { container } = render(<DonationPage />)
    expect(await screen.findByText('ادعم المطوّر')).toBeInTheDocument()
    const text = (container.textContent || '').replace(/[\u202f\u00a0\u2009]/g, ' ')
    expect(text).toContain('500,00 دج')
    expect(text).toContain('1 000,00 دج')
    expect(text).toContain('2 000,00 دج')
    expect(text).toContain('5 000,00 دج')
  })

  it('affiche le symbole « DA » en français', async () => {
    i18n.changeLanguage('fr')
    i18n.addResourceBundle('fr', 'common', frCommon)
    const { container } = render(<DonationPage />)
    expect(await screen.findByText('Soutenir le développeur')).toBeInTheDocument()
    const text = (container.textContent || '').replace(/[\u202f\u00a0\u2009]/g, ' ')
    expect(text).toContain('500,00 DA')
    expect(text).toContain('1 000,00 DA')
    expect(text).toContain('2 000,00 DA')
    expect(text).toContain('5 000,00 DA')
  })

  it('displays the "DZD" symbol in English', async () => {
    i18n.changeLanguage('en')
    i18n.addResourceBundle('en', 'common', enCommon)
    const { container } = render(<DonationPage />)
    expect(await screen.findByText('Support the Developer')).toBeInTheDocument()
    const text = container.textContent || ''
    expect(text).toContain('500.00 DZD')
    expect(text).toContain('1,000.00 DZD')
    expect(text).toContain('2,000.00 DZD')
    expect(text).toContain('5,000.00 DZD')
  })

  it('displays the "دج" symbol in Arabic', async () => {
    i18n.changeLanguage('ar')
    i18n.addResourceBundle('ar', 'common', arCommon)
    const { container } = render(<DonationPage />)
    expect(await screen.findByText('ادعم المطوّر')).toBeInTheDocument()
    const text = (container.textContent || '').replace(/[\u202f\u00a0\u2009]/g, ' ')
    expect(text).toContain('500,00 دج')
    expect(text).toContain('1 000,00 دج')
    expect(text).toContain('2 000,00 دج')
    expect(text).toContain('5 000,00 دج')
  })

  it('limite la saisie personnalisée à deux chiffres après la virgule', async () => {
    i18n.changeLanguage('fr')
    i18n.addResourceBundle('fr', 'common', frCommon)
    render(<DonationPage />)
    const input = await screen.findByRole('textbox')
    fireEvent.change(input, { target: { value: '1 500,567' } })
    expect((input as HTMLInputElement).value).toBe('1500,56')
    fireEvent.change(input, { target: { value: 'abc120,9' } })
    expect((input as HTMLInputElement).value).toBe('120,9')
    fireEvent.click(screen.getByRole('button', { name: /Faire un don/ }))
    await waitFor(() => expect(mockedCreateCheckout).toHaveBeenCalledWith({ amount: 120.9 }))
  })

  it('creates a checkout and redirects on submit with the default DZD amount', async () => {
    render(<DonationPage />)
    const submit = await screen.findByRole('button', { name: /تبرع/ })
    fireEvent.click(submit)

    await waitFor(() => expect(mockedCreateCheckout).toHaveBeenCalledWith({ amount: 1000 }))
    await waitFor(() =>
      expect(assignMock).toHaveBeenCalledWith('https://checkout.lemonsqueezy.com/abc')
    )
  })

  it('shows an inline error when the checkout fails', async () => {
    mockedCreateCheckout.mockRejectedValue(new Error('boom'))
    render(<DonationPage />)
    const submit = await screen.findByRole('button', { name: /تبرع/ })
    fireEvent.click(submit)

    expect(await screen.findByText('حدث خطأ. يرجى المحاولة مرة أخرى.')).toBeInTheDocument()
    expect(assignMock).not.toHaveBeenCalled()
  })

  it('affiche la VRAIE raison retournée par le backend quand le checkout échoue (503 produit non configuré)', async () => {
    mockedCreateCheckout.mockRejectedValue({
      response: { data: { error: 'Le produit de don (store/variant) n’est pas encore configuré' } },
    })
    render(<DonationPage />)
    const submit = await screen.findByRole('button', { name: /تبرع/ })
    fireEvent.click(submit)

    expect(
      await screen.findByText('Le produit de don (store/variant) n’est pas encore configuré')
    ).toBeInTheDocument()
    expect(assignMock).not.toHaveBeenCalled()
  })

  it('affiche la vraie raison backend même pour une erreur 4xx (montant invalide)', async () => {
    mockedCreateCheckout.mockRejectedValue({
      response: { data: { error: 'Le montant minimal est de 67 DZD' } },
    })
    render(<DonationPage />)
    const submit = await screen.findByRole('button', { name: /تبرع/ })
    fireEvent.click(submit)

    expect(await screen.findByText('Le montant minimal est de 67 DZD')).toBeInTheDocument()
    expect(assignMock).not.toHaveBeenCalled()
  })
})