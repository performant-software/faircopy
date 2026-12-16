// Give a login attempt a few seconds' warning before the token actually expires
const EXPIRY_MARGIN_MS = 30 * 1000

export function login(ssoUrl, onSuccess, onFail) {
    window.fairCopy.ipcRegisterCallbackOnce('authTokenReceived', (event, tokenData) => {
        if (tokenData && tokenData.token) {
            setAuthToken(tokenData.id, tokenData.server, ssoUrl, tokenData)
            onSuccess(tokenData.id, tokenData.server, tokenData.token)
        } else {
            onFail('Authentication failed')
        }
    })
    
    window.fairCopy.startAuthServer(ssoUrl).then((result) => {
        if (!result.success) {
            onFail(result.error || 'Failed to start auth server')
            return
        }
    }).catch((error) => {
        onFail(error.message || 'Failed to start auth server')
    })
}

// Remove the stored token for this user and server. If staleToken is given, only remove the
// stored token if it is that token: a request made with an old token must not log out a newer one.
export function logout(userID, serverURL, staleToken = null) {
    const authTokens = readAuthTokens()
    const key = tokenKey(userID, serverURL)
    const authToken = authTokens[key]
    if (staleToken && authToken?.token && authToken.token !== staleToken) return
    authTokens[key] = null
    localStorage.setItem('authTokens', JSON.stringify(authTokens))
}

// Server URLs are compared without trailing slashes, so that the URL in the project file
// and the URL the server reports at login find the same token.
export function normalizeServerURL(serverURL) {
    return typeof serverURL === 'string' ? serverURL.trim().replace(/\/+$/, '') : serverURL
}

export function sameServerURL(a, b) {
    return normalizeServerURL(a) === normalizeServerURL(b)
}

function tokenKey(userID, serverURL) {
    return `${userID} ${normalizeServerURL(serverURL)}`
}

function readAuthTokens() {
    const authTokensJSON = localStorage.getItem('authTokens')
    try {
        return authTokensJSON ? JSON.parse(authTokensJSON) : {}
    } catch (e) {
        return {}
    }
}

function setAuthToken(userID, serverURL, ssoUrl, tokenData) {
    const { token, organizations } = tokenData
    const authTokens = readAuthTokens()

    authTokens[tokenKey(userID, serverURL)] = {
        token,
        organizations,
        ssoUrl,
        createdAt: Date.now(),
        expiresAt: getTokenExpiry(tokenData)
    }

    localStorage.setItem('authTokens', JSON.stringify(authTokens))
}

// Returns when the token expires, in ms since the epoch, or null if that can't be determined.
// Uses an expiry the server sent with the token if there is one, else the token's own
// exp claim if it is a JWT.
export function getTokenExpiry(tokenData) {
    const explicit = tokenData.expires_at ?? tokenData.expiresAt ?? tokenData.exp
    if (explicit !== undefined && explicit !== null) {
        const ms = toEpochMs(explicit)
        if (ms !== null) return ms
    }
    return getJWTExpiry(tokenData.token)
}

function toEpochMs(value) {
    if (typeof value === 'number') {
        // a value this small is in seconds, not ms
        return value < 1e12 ? value * 1000 : value
    }
    if (typeof value === 'string') {
        if (/^\d+$/.test(value)) return toEpochMs(Number(value))
        const ms = Date.parse(value)
        return isNaN(ms) ? null : ms
    }
    return null
}

function getJWTExpiry(token) {
    if (typeof token !== 'string') return null
    const parts = token.split('.')
    if (parts.length !== 3) return null
    try {
        const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
        const payload = JSON.parse(atob(base64.padEnd(base64.length + (4 - base64.length % 4) % 4, '=')))
        return typeof payload.exp === 'number' ? payload.exp * 1000 : null
    } catch (e) {
        return null
    }
}

function isExpired(authToken) {
    return !!authToken?.expiresAt && Date.now() >= authToken.expiresAt - EXPIRY_MARGIN_MS
}

function getStoredToken(userID, serverURL) {
    const authTokens = readAuthTokens()
    const key = tokenKey(userID, serverURL)
    // tokens stored before server URLs were normalized are under the raw URL
    const authToken = authTokens[key] || authTokens[`${userID} ${serverURL}`]
    if (!authToken) return null
    if (isExpired(authToken)) {
        logout(userID, serverURL)
        return null
    }
    return authToken
}

export function isLoggedIn(id, serverURL) {
    return !!getAuthToken(id, serverURL)
}

export function getAuthToken(userID, serverURL) {
    return getStoredToken(userID, serverURL)?.token || null
}

export function getUserOrganizations(userID, serverURL) {
    return getStoredToken(userID, serverURL)?.organizations
}

// Axios config object that uses authToken 
export function authConfig(authToken, timeout = 60000) {
    return {
        timeout: timeout,
        headers: {
            'Authorization': `Bearer ${authToken}`,
            'client': 'faircopy-desktop'
        } }
}
