const http = require('http')
const { shell } = require('electron')

class AuthServer {
    constructor(port = 3847) {
        this.url = null
        this.port = port
        this.server = null
        this.pendingResolve = null
    }

    decodeToken(tokenStr) {
        return JSON.parse(atob(tokenStr))
    }

    async start(serverUrl) {
        // set the login page URL right away: get-sso-url may be asked for it before the port is free
        const callbackURL = `http://localhost:${this.port}/callback`
        this.url = `${serverUrl}/faircopy_login?redirect=${encodeURIComponent(callbackURL)}`

        // a new login attempt replaces any attempt still waiting on the port
        await this.stop()
        return new Promise((resolve, reject) => {

            this.server = http.createServer((req, res) => {
                const url = new URL(req.url, `http://localhost:${this.port}`)
                const tokenStr = url.searchParams.get('token')
                const token = tokenStr
                    ? this.decodeToken(tokenStr)
                    : null
                
                if (token) {
                    res.writeHead(200, { 'Content-Type': 'text/html' })
                    res.end('<html><body><h1>Authentication successful!</h1><p>You may close this window and return to FairCopy.</p></body></html>')
                    
                    if (this.pendingResolve) {
                        this.pendingResolve(token)
                    }
                    
                    setTimeout(() => this.stop(), 500)
                } else {
                    res.writeHead(400, { 'Content-Type': 'text/html' })
                    res.end('<html><body><h1>Authentication failed</h1></body></html>')
                }
            })

            shell.openExternal(this.url)

            this.server.listen(this.port, () => {
                console.log(`Auth server listening on port ${callbackURL}`)
                resolve()
            })

            this.server.on('error', reject)
        })
    }

    // resolves once the port is free
    stop() {
        if (!this.server) return Promise.resolve()
        const server = this.server
        this.server = null
        return new Promise((resolve) => {
            server.close(() => {
                console.log('Auth server stopped')
                resolve()
            })
            // don't let an open browser connection hold the port
            if (server.closeAllConnections) server.closeAllConnections()
        })
    }

    waitForToken() {
        return new Promise((resolve) => {
            this.pendingResolve = resolve
        })
    }
}

exports.AuthServer = AuthServer