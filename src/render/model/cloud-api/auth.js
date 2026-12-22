import axios from 'axios'

const AUTH_SERVER_PORT = 3847

export function login(ssoUrl, onSuccess, onFail) {
    window.fairCopy.ipcRegisterCallbackOnce('authTokenReceived', (event, tokenData) => {
        if (tokenData && tokenData.token) {
            setAuthToken(tokenData.id, tokenData.server, ssoUrl, tokenData.token, tokenData.organizations)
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

export function logout(userID, serverURL) {
    const authTokens = readAuthTokens()
    // nothing to remove: don't write. authTokens is one value shared by every window, and a
    // window whose copy is out of date would overwrite a token another window just stored.
    const keys = [tokenKey(userID, serverURL), `${userID} ${serverURL}`].filter((key) => authTokens[key])
    if (keys.length === 0) return
    for (const key of keys) authTokens[key] = null
    localStorage.setItem('authTokens', JSON.stringify(authTokens))
}

// Server URLs are compared without trailing slashes, so that the URL in the project file
// and the URL the server reports at login find the same token.
export function normalizeServerURL(serverURL) {
    return typeof serverURL === 'string' ? serverURL.trim().replace(/\/+$/, '') : serverURL
}

function tokenKey(userID, serverURL) {
    return `${userID} ${normalizeServerURL(serverURL)}`
}

function readAuthTokens() {
    const authTokensJSON = localStorage.getItem('authTokens')
    return authTokensJSON ? JSON.parse(authTokensJSON) : {}
}

// tokens stored before server URLs were normalized are under the raw URL
function getStoredToken(userID, serverURL) {
    const authTokens = readAuthTokens()
    return authTokens[tokenKey(userID, serverURL)] || authTokens[`${userID} ${serverURL}`]
}

function setAuthToken(userID, serverURL, ssoUrl, token, organizations) {
    const authTokens = readAuthTokens()

    authTokens[tokenKey(userID, serverURL)] = {
        token,
        organizations,
        ssoUrl,
        createdAt: Date.now()
    }

    localStorage.setItem('authTokens', JSON.stringify(authTokens))
}

export function isLoggedIn(id, serverURL) {
    return !!getAuthToken(id, serverURL)
}

export function getAuthToken(userID, serverURL) {
    // TODO check for expiry
    return getStoredToken(userID, serverURL)?.token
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