/**
 * @jest-environment jsdom
 */

import { login, logout, getAuthToken, isLoggedIn, getUserOrganizations, normalizeServerURL } from '../src/render/model/cloud-api/auth'

const stored = () => JSON.parse(localStorage.getItem('authTokens'))

// Simulates a completed SSO login: the callback reports the server URL the backend knows itself by.
function completeLogin(tokenData) {
    let callback
    window.fairCopy = {
        ipcRegisterCallbackOnce: (_, cb) => { callback = cb },
        startAuthServer: () => Promise.resolve({ success: true })
    }
    login('https://sso.example.org', jest.fn(), jest.fn())
    callback(null, tokenData)
}

beforeEach(() => localStorage.clear())

test('normalizeServerURL strips trailing slashes and whitespace', () => {
    expect(normalizeServerURL(' https://api.example.org// ')).toBe('https://api.example.org')
    expect(normalizeServerURL('https://api.example.org')).toBe('https://api.example.org')
    expect(normalizeServerURL(undefined)).toBe(undefined)
})

test('a login reported with a trailing slash is found by the project URL without one', () => {
    completeLogin({ id: 171, server: 'https://api.example.org/', token: 'tok', organizations: [{ id: 1 }] })
    expect(isLoggedIn(171, 'https://api.example.org')).toBe(true)
    expect(getAuthToken(171, 'https://api.example.org')).toBe('tok')
    expect(getUserOrganizations(171, 'https://api.example.org')).toEqual([{ id: 1 }])
})

test('a project URL with a trailing slash finds a login reported without one', () => {
    completeLogin({ id: 171, server: 'https://api.example.org', token: 'tok' })
    expect(getAuthToken(171, 'https://api.example.org/')).toBe('tok')
})

test('a token stored under an unnormalized key before this change is still found and can be logged out', () => {
    localStorage.setItem('authTokens', JSON.stringify({ '171 https://api.example.org/': { token: 'old' } }))
    expect(getAuthToken(171, 'https://api.example.org/')).toBe('old')
    logout(171, 'https://api.example.org/')
    expect(getAuthToken(171, 'https://api.example.org/')).toBeUndefined()
    expect(stored()['171 https://api.example.org/']).toBeNull()
})

test('the user ID still has to match', () => {
    completeLogin({ id: 9, server: 'https://api.example.org', token: 'tok' })
    expect(isLoggedIn(171, 'https://api.example.org')).toBe(false)
})
