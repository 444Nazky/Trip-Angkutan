import { beforeEach, describe, expect, it } from 'vitest'
import { applyStoredMobileTheme, loadMobileTheme, saveMobileTheme } from './mobileTheme'

describe('mobile theme', () => {
  beforeEach(() => {
    localStorage.clear()
    delete document.documentElement.dataset.mobileTheme
  })

  it('default terang saat belum ada pilihan', () => {
    expect(loadMobileTheme()).toBe('light')
  })

  it('menyimpan dan menerapkan mode gelap', () => {
    saveMobileTheme('dark')
    expect(loadMobileTheme()).toBe('dark')
    expect(document.documentElement.dataset.mobileTheme).toBe('dark')
  })

  it('menerapkan tema tersimpan saat aplikasi dibuka', () => {
    localStorage.setItem('trip.mobile.theme.v1', 'dark')
    expect(applyStoredMobileTheme()).toBe('dark')
    expect(document.documentElement.dataset.mobileTheme).toBe('dark')
  })
})
