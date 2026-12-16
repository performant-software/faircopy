/**
 * @jest-environment jsdom
 */
import { getAuthToken, isLoggedIn, logout, getTokenExpiry, sameServerURL, getUserOrganizations } from '../src/render/model/cloud-api/auth'
import { standardErrorHandler, handleUnauthorized } from '../src/render/model/cloud-api/error-handler'

const userID = 7
const serverURL = 'https://faircopy.example.org'

function storeToken(key, entry) {
    const authTokens = JSON.parse(localStorage.getItem('authTokens') || '{}')
    authTokens[key] = entry
    localStorage.setItem('authTokens', JSON.stringify(authTokens))
}

function makeJWT(payload) {
    const encode = (obj) => btoa(JSON.stringify(obj)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
    return `${encode({ alg: 'HS256' })}.${encode(payload)}.signature`
}

function unauthorizedError(token) {
    return {
        response: { status: 401, data: { error: 'Not authorized' } },
        config: { headers: { Authorization: `Bearer ${token}` } }
    }
}

beforeEach(() => localStorage.clear())

describe('token expiry', () => {
    test('a token with no known expiry is used', () => {
        storeToken(`${userID} ${serverURL}`, { token: 'abc', expiresAt: null })
        expect(getAuthToken(userID, serverURL)).toBe('abc')
        expect(isLoggedIn(userID, serverURL)).toBe(true)
    })

    test('an expired token is not used, and is removed', () => {
        storeToken(`${userID} ${serverURL}`, { token: 'abc', organizations: [], expiresAt: Date.now() - 1000 })
        expect(getAuthToken(userID, serverURL)).toBeNull()
        expect(isLoggedIn(userID, serverURL)).toBe(false)
        expect(getUserOrganizations(userID, serverURL)).toBeUndefined()
        expect(JSON.parse(localStorage.getItem('authTokens'))[`${userID} ${serverURL}`]).toBeNull()
    })

    test('a token about to expire is treated as expired', () => {
        storeToken(`${userID} ${serverURL}`, { token: 'abc', expiresAt: Date.now() + 5000 })
        expect(getAuthToken(userID, serverURL)).toBeNull()
    })

    test('a token that expires later is used', () => {
        storeToken(`${userID} ${serverURL}`, { token: 'abc', expiresAt: Date.now() + 60 * 60 * 1000 })
        expect(getAuthToken(userID, serverURL)).toBe('abc')
    })

    test('expiry is read from the server, in seconds, ms or ISO form, or from a JWT exp claim', () => {
        expect(getTokenExpiry({ token: 'abc', expires_at: 1700000000 })).toBe(1700000000000)
        expect(getTokenExpiry({ token: 'abc', expires_at: 1700000000000 })).toBe(1700000000000)
        expect(getTokenExpiry({ token: 'abc', expires_at: '2023-11-14T22:13:20Z' })).toBe(1700000000000)
        expect(getTokenExpiry({ token: makeJWT({ exp: 1700000000 }) })).toBe(1700000000000)
        expect(getTokenExpiry({ token: 'not-a-jwt' })).toBeNull()
    })
})

describe('server URLs', () => {
    test('a trailing slash does not change which token is found', () => {
        storeToken(`${userID} ${serverURL}`, { token: 'abc' })
        expect(getAuthToken(userID, `${serverURL}/`)).toBe('abc')
        expect(sameServerURL(serverURL, `${serverURL}/`)).toBe(true)
        expect(sameServerURL(serverURL, 'https://other.example.org')).toBe(false)
    })

    test('a token stored under an unnormalized URL is still found', () => {
        storeToken(`${userID} ${serverURL}/`, { token: 'abc' })
        expect(getAuthToken(userID, `${serverURL}/`)).toBe('abc')
    })
})

describe('logging out on 401', () => {
    test('a 401 removes the token the request was made with', () => {
        storeToken(`${userID} ${serverURL}`, { token: 'old' })
        const onFail = jest.fn()
        standardErrorHandler(userID, serverURL, onFail)(unauthorizedError('old'))
        expect(getAuthToken(userID, serverURL)).toBeNull()
        expect(onFail).toHaveBeenCalledWith('Your login has expired. Please log in again.')
    })

    test('a late 401 for an old token does not remove a newer token', () => {
        storeToken(`${userID} ${serverURL}`, { token: 'new' })
        expect(handleUnauthorized(userID, serverURL, unauthorizedError('old'))).toBe(true)
        expect(getAuthToken(userID, serverURL)).toBe('new')
    })

    test('other errors leave the token alone', () => {
        storeToken(`${userID} ${serverURL}`, { token: 'abc' })
        const onFail = jest.fn()
        standardErrorHandler(userID, serverURL, onFail)({ response: { status: 403, data: { error: 'Forbidden' } } })
        expect(getAuthToken(userID, serverURL)).toBe('abc')
        expect(onFail).toHaveBeenCalledWith('Forbidden')
    })

    test('a request with no response reports that the server cannot be reached', () => {
        const onFail = jest.fn()
        standardErrorHandler(userID, serverURL, onFail)({ request: {}, message: 'Network Error' })
        expect(onFail).toHaveBeenCalledWith('Unable to connect to server.')
    })

    test('logout with no token given always removes the token', () => {
        storeToken(`${userID} ${serverURL}`, { token: 'abc' })
        logout(userID, serverURL)
        expect(getAuthToken(userID, serverURL)).toBeNull()
    })
})
