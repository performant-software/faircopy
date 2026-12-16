import { createConsumer } from '@rails/actioncable';

// Returns the consumer; call disconnectCable() on it before connecting again, so that a
// consumer holding an old token doesn't keep reconnecting.
export function connectCable(projectID, serverURL, authToken, onNotification ) {
    if( !authToken ) return null
    const wsURL = getWebSocketURL(serverURL)
    const actionCable = createConsumer(`${wsURL}/api/cable?token=${encodeURIComponent(authToken)}`)
    actionCable.subscriptions.create(
        {
          channel: 'NotificationChannel',
          project_id: projectID,
        },
        {
          received(data) {
              onNotification(data)
          }
        }
    )
    return actionCable
}

export function disconnectCable( actionCable ) {
    if( actionCable ) actionCable.disconnect()
}

function getWebSocketURL( serverURL ) {
  if( serverURL.includes('http://') ) {
    return serverURL.replace('http://','ws://')
  } else if( serverURL.includes('https://') ) {
    return serverURL.replace('https://','wss://')
  } else {
    return `wss://${serverURL}`
  }
}
