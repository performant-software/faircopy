import { logout } from "./auth"

// If the server rejected the request as unauthorized, the token it was made with is no good:
// forget it. Returns true if the request was unauthorized.
export function handleUnauthorized(userID, serverURL, errorResponse) {
    if (errorResponse?.response?.status !== 401) return false
    // user is either logged out on server or is making unauthorized requests
    const authHeader = errorResponse.config?.headers?.Authorization
    const staleToken = typeof authHeader === 'string' ? authHeader.replace(/^Bearer /, '') : null
    logout(userID, serverURL, staleToken)
    return true
}

// A message to show for a failed request
export function errorMessage(errorResponse) {
    if (errorResponse?.response) {
        if (errorResponse.response.status === 401) return "Your login has expired. Please log in again."
        const error = errorResponse.response.data?.error
        if (error) return typeof error === 'string' ? error : JSON.stringify(error)
        return errorResponse.message || `Request failed with status ${errorResponse.response.status}.`
    }
    if (errorResponse?.request) return "Unable to connect to server."
    if (typeof errorResponse === 'string') return errorResponse
    return errorResponse?.message || "Unable to connect to server."
}

// a standard function for passing on error responses
export function standardErrorHandler(userID,serverURL,onFail) {
    return (errorResponse) => {
        handleUnauthorized(userID, serverURL, errorResponse)
        onFail( errorMessage(errorResponse) )
    }
}
