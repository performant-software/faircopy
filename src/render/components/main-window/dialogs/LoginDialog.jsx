import React, { Component } from 'react'
import { Dialog, DialogActions, DialogContent, DialogTitle, Button, TextField, Typography } from '@material-ui/core'

import { login, sameServerURL } from '../../../model/cloud-api/auth'

export default class LoginDialog extends Component {

    constructor(props) {
        super(props)
        this.initialState = {
            waiting: false,
            errorMessage: null
        }
        this.state = this.initialState
    }

    componentWillUnmount() {
        window.fairCopy.stopAuthServer()
    }

    render() {      
        const { onClose, onLoggedIn, ssoUrl, userID, serverURL } = this.props
        const { errorMessage } = this.state
        
        const onLogin = () => {
            const onSuccess = (id, backendUrl, authToken) => {
                // the project looks up its token by its own user and server: a login as anyone
                // else, or on another server, doesn't log in to this project
                if( String(id) !== String(userID) ) {
                    onFail("You logged in as a different user than the one this project belongs to. Please log in as the project's user.")
                } else if( !sameServerURL(backendUrl, serverURL) ) {
                    onFail(`The server you logged in to (${backendUrl}) is not this project's server (${serverURL}).`)
                } else {
                    onLoggedIn()
                }
            }
            const onFail = (error) => {
                this.setState({...this.state, errorMessage: error, waiting: false})
            }
            login(ssoUrl, onSuccess, onFail)
            window.fairCopy.getSsoUrl().then((result) => {
                this.setState({ ...this.state, waiting: true, ssoUrl: result })
            })
        }
        const onKeyPress = (e) => {
            if( e.key === 'Enter' ) {
                onLogin()
            }
        }

        return (
            <Dialog
                id="LoginDialog"
                open={true}
                onClose={onClose}
                aria-labelledby="login-title"
            >
                <DialogTitle id="login-title">Log in with FairCopy Server</DialogTitle>
                <DialogContent onKeyPress={onKeyPress}>
                    <ul>
                        <li>
                            <TextField 
                                className="login-field"
                                label="FairCopy Server" 
                                value={ssoUrl}
                                disabled
                            />
                        </li>
                    </ul>
                    { errorMessage && (
                        <Typography variant="body2" color="error">{errorMessage}</Typography>
                    )}
                </DialogContent>
                <DialogActions>
                    <Button onClick={onLogin} color='primary' variant='contained'>Log in</Button>
                    <Button className='action-button' onClick={onClose} variant='contained'>Cancel</Button>
                </DialogActions>
            </Dialog>
        )
    }
}
