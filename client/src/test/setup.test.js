import { describe, it, expect } from 'vitest'

describe('test setup', () => {
  it('vitest is configured correctly', () => {
    expect(true).toBe(true)
  })

  it('jsdom environment is available', () => {
    expect(typeof document).toBe('object')
    expect(typeof window).toBe('object')
  })

  it('jest-dom matchers are available', () => {
    const div = document.createElement('div')
    div.textContent = 'hello'
    document.body.appendChild(div)
    expect(div).toBeInTheDocument()
    document.body.removeChild(div)
  })
})
