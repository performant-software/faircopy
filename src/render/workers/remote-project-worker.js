import { getResource, getResources } from "../model/cloud-api/resources"
import { getProject, runAgent, publishCss } from "../model/cloud-api/projects"
import { getAuthToken } from '../model/cloud-api/auth'
import { getIDMap } from "../model/cloud-api/id-map"
import { connectCable, disconnectCable } from "../model/cloud-api/activity-cable"
import { getConfig, initConfig, checkInConfig, checkOutConfig } from "../model/cloud-api/config"
import { getTeiDocument, publishTeiDocument } from "../model/cloud-api/tei-documents"
import { abandonCheckout } from "../model/cloud-api/resource-management"
import { getReconciliationManifest, queryReconciliationAPI } from "../model/cloud-api/reconciliation"

// one ActionCable consumer per remote project worker
let actionCable = null
// the token we last reported as no longer valid, so that parallel failures report it once
let reportedStaleToken = null

// Log a failed request. If it cost us the token it was made with, tell the main process so
// the UI can show that the user is logged out.
function reportError(error, userID, serverURL, authToken, postMessage) {
    console.log(error)
    if (authToken && !getAuthToken(userID, serverURL) && reportedStaleToken !== authToken) {
        reportedStaleToken = authToken
        disconnectCable(actionCable)
        actionCable = null
        postMessage({ messageType: 'logged-out' })
    }
}

function emptyResourceView(resourceView) {
    return {
        indexParentID: null,
        parentEntry: null,
        currentPage: 1,
        rowsPerPage: resourceView.rowsPerPage,
        totalRows: 0,
        loading: false
    }
}

function updateIDMap(userID, serverURL, authToken, projectID, postMessage) {
    getIDMap(userID, serverURL, authToken, projectID, (idMapData) => {
        postMessage({ messageType: 'id-map-update', idMapData })
    }, (error) => {
        reportError(error, userID, serverURL, authToken, postMessage)
    })
}

function updateResourceView(userID, serverURL, projectID, resourceView, published, authToken, postMessage) {
    if (authToken) {
        const { currentPage, rowsPerPage, nameFilter, order, orderBy, parentEntry: viewParentEntry } = resourceView
        getResources(userID, serverURL, authToken, projectID, viewParentEntry, currentPage, rowsPerPage, nameFilter, order, orderBy, (resourceData) => {
            const { parentEntry, remoteResources, totalRows } = resourceData
            // ensure lastAction is preserved after retrieving remote parent entry
            resourceView.parentEntry = parentEntry ? {
                ...parentEntry,
                lastAction: parentEntry?.lastAction || resourceView.parentEntry?.lastAction
            } : parentEntry
            resourceView.totalRows = totalRows
            resourceView.loading = false
            // update resource view with remote resources
            if (parentEntry) {
                // inside a TEI document, get parent document's draft/published/processing status
                const { localID } = parentEntry
                getTeiDocument(userID, serverURL, authToken, projectID, localID, (teiDocData) => {
                    resourceView.parentEntry.status = teiDocData
                    postMessage({ messageType: 'resource-view-update', resourceView, remoteResources, published })
                },
                    (error) => {
                        // show the resources without the parent's status rather than nothing
                        postMessage({ messageType: 'resource-view-update', resourceView, remoteResources, published })
                        reportError(error, userID, serverURL, authToken, postMessage)
                    })
            } else {
                // at the remote project root, update view
                postMessage({ messageType: 'resource-view-update', resourceView, remoteResources, published })
            }
        },
            (error) => {
                // don't leave the view loading forever: show an empty list, back at the root if
                // the failure logged the user out
                const failedView = getAuthToken(userID, serverURL) ? { ...resourceView, loading: false } : emptyResourceView(resourceView)
                postMessage({ messageType: 'resource-view-update', resourceView: failedView, remoteResources: [], published })
                reportError(error, userID, serverURL, authToken, postMessage)
            })
    } else {
        // user is not logged in, remote list is empty
        postMessage({ messageType: 'resource-view-update', resourceView: emptyResourceView(resourceView), remoteResources: [] })
    }
}

function onPublishTeiDocument(userID, serverURL, projectID, teiDoc, authToken, postMessage) {
    const { localID } = teiDoc
    publishTeiDocument(userID, serverURL, authToken, projectID, localID, () => {
        // refresh the current view's resources to show updated document's "published/processing" status
        postMessage({ messageType: 'resources-updated', published: true })
    },
        (error) => {
            reportError(error, userID, serverURL, authToken, postMessage)
        })
}

function onPublishCss(userID, serverURL, projectID, authToken, postMessage) {
    publishCss(userID, projectID, serverURL, authToken, (projectInfo) => {
        postMessage({ messageType: 'project-info-update', projectInfo })
    },
        (error) => {
            reportError(error, userID, serverURL, authToken, postMessage)
        })
}

function onRunAgent(userID, serverURL, projectID, authToken, fileContents, docID, postMessage) {
    runAgent(userID, serverURL, projectID, authToken, fileContents, (data) => {
        postMessage({ messageType: 'agent-updated', xml: data, docID })
    },
        (error) => {
            postMessage({ messageType: 'agent-failed', error })
            reportError(error, userID, serverURL, authToken, postMessage)
        })
}
function onGetReconciliationManifest(endpoint, requestID, postMessage) {
    getReconciliationManifest(endpoint, (data) => {
        postMessage({ messageType: 'reconciliation-manifest-result', data, requestID })
    }, (error) => {
        postMessage({ messageType: 'reconciliation-manifest-failed', error, requestID })
    })
}

function onQueryReconciliation(endpoint, query, dataType, requestID, postMessage) {
    queryReconciliationAPI(endpoint, query, dataType, (results) => {
        postMessage({ messageType: 'reconciliation-result', results, requestID })
    },
        (error) => {
            postMessage({ messageType: 'reconciliation-failed', error, requestID })
        })
}

function updateProjectInfo(userID, serverURL, authToken, projectID, postMessage) {
    getProject(userID, projectID, serverURL, authToken, (projectInfo) => {
        postMessage({ messageType: 'project-info-update', projectInfo })
    },
        (error) => {
            reportError(error, userID, serverURL, authToken, postMessage)
        })
}

function updateConfig(userID, serverURL, authToken, projectID, postMessage) {
    getConfig(userID, projectID, serverURL, authToken, (config, configLastAction) => {
        postMessage({ messageType: 'config-update', config, configLastAction })
    },
        (error) => {
            reportError(error, userID, serverURL, authToken, postMessage)
        })
}

function checkInFairCopyConfig(userID, serverURL, projectID, fairCopyConfig, firstAction, authToken, postMessage) {
    const onSuccess = (config, configLastAction) => {
        postMessage({ messageType: 'config-update', config, configLastAction })
    }

    const onFail = (error) => {
        postMessage({ messageType: 'config-check-out-result', status: error })
        reportError(error, userID, serverURL, authToken, postMessage)
    }

    if (firstAction) {
        initConfig(fairCopyConfig, userID, projectID, serverURL, authToken, onSuccess, onFail)
    } else {
        checkInConfig(fairCopyConfig, userID, projectID, serverURL, authToken, onSuccess, onFail)
    }
}

function checkOutFairCopyConfig(userID, serverURL, projectID, authToken, postMessage) {
    const onSuccess = (status) => {
        postMessage({ messageType: 'config-check-out-result', status })
    }

    const onFail = (error) => {
        postMessage({ messageType: 'config-check-out-result', status: error })
        reportError(error, userID, serverURL, authToken, postMessage)
    }

    checkOutConfig(projectID, userID, serverURL, authToken, onSuccess, onFail)
}

function getParentResource(userID, serverURL, authToken, resourceEntry, content, xmlID, postMessage) {
    getResource(userID, serverURL, authToken, resourceEntry.parentResource, (response) => {
        const { resourceEntry: parentEntry } = response
        postMessage({ messageType: 'got-parent', resourceEntry, parentEntry, content, xmlID })
    }, (errorMessage) => {
        const parentEntry = {
            id: resourceEntry.parentResource,
            localID: '___offline___',
            name: '*OFFLINE*',
            type: 'teidoc',
            remote: true,
            parentResource: null,
            deleted: false,
            gitHeadRevision: null,
            lastAction: null
        }
        postMessage({ messageType: 'got-parent', resourceEntry, parentEntry, content, xmlID })
        reportError(errorMessage, userID, serverURL, authToken, postMessage)
    })
}

const onNotification = (data, workerData, postMessage) => {
    const { userID, serverURL, projectID } = workerData
    const authToken = getAuthToken(userID, serverURL)
    const { notification_type: notification } = data

    if (notification === "resources_checked_in") {
        const { resources } = data
        updateIDMap(userID, serverURL, authToken, projectID, postMessage)
        postMessage({ messageType: 'resources-updated', resources })
    }
    console.log(`received cable message: ${notification}`)
    
    // other possible notifications:
    // resources_checked_out
    // config_created
    // config_checked_out
    // config_checked_in
}

export function remoteProject(msg, workerMethods, workerData) {
    const { messageType } = msg
    const { postMessage, close } = workerMethods
    const { userID, serverURL, projectID } = workerData
    const authToken = getAuthToken(userID, serverURL)

    switch (messageType) {
        case 'open':
            updateProjectInfo(userID, serverURL, authToken, projectID, postMessage)
            updateConfig(userID, serverURL, authToken, projectID, postMessage)
            updateIDMap(userID, serverURL, authToken, projectID, postMessage)
            disconnectCable(actionCable)
            actionCable = connectCable(projectID, serverURL, authToken, (data) => onNotification(data, workerData, postMessage))
            break
        case 'get-resource':
            {
                const { resourceID, xmlID } = msg
                getResource(userID, serverURL, authToken, resourceID, (response) => {
                    const { resourceEntry, parentEntry, content } = response
                    postMessage({ messageType: 'resource-data', resourceEntry, parentEntry, content, xmlID })
                }, (errorMessage) => {
                    reportError(errorMessage, userID, serverURL, authToken, postMessage)
                })
            }
            break
        case 'get-parent':
            {
                const { resourceEntry, content, xmlID } = msg
                getParentResource(userID, serverURL, authToken, resourceEntry, content, xmlID, postMessage)
            }
            break
        case 'checkin-config':
            const { config: fairCopyConfig, firstAction } = msg
            checkInFairCopyConfig(userID, serverURL, projectID, fairCopyConfig, firstAction, authToken, postMessage)
            break
        case 'checkout-config':
            checkOutFairCopyConfig(userID, serverURL, projectID, authToken, postMessage)
            break
        case 'request-view':
            const { resourceView, published } = msg
            updateResourceView(userID, serverURL, projectID, resourceView, published, authToken, postMessage)
            break
        case 'publish':
            const { teiDoc } = msg
            onPublishTeiDocument(userID, serverURL, projectID, teiDoc, authToken, postMessage)
            break
        case 'abandon':
            const { resource } = msg
            abandonCheckout(userID, serverURL, authToken, projectID, resource, () => {
                postMessage({ messageType: 'resources-updated', resources: [resource] })
            }, (errorMessage) => {
                reportError(errorMessage, userID, serverURL, authToken, postMessage)
            })
            break
        case 'check-abandoned':
            {
                const { resources: localResources, resourceView } = msg
                const { currentPage, rowsPerPage, nameFilter, order, orderBy, indexParentID } = resourceView
                getResources(userID, serverURL, authToken, projectID, indexParentID, currentPage, rowsPerPage, nameFilter, order, orderBy, (resourceData) => {
                    const { remoteResources } = resourceData
                    postMessage({ messageType: 'process-abandoned', localResources, remoteResources })
                }, (errorMessage) => {
                    reportError(errorMessage, userID, serverURL, authToken, postMessage)
                })
            }
            break
        case 'publish-css':
            onPublishCss(userID, serverURL, projectID, authToken, postMessage)
            break
        case 'run-agent':
            const { fileContents, docID } = msg
            onRunAgent(userID, serverURL, projectID, authToken, fileContents, docID, postMessage)
            break
        case 'query-reconciliation':
            const { endpoint, query, dataType, requestID } = msg
            onQueryReconciliation(endpoint, query, dataType, requestID, postMessage)
            break
        case 'get-reconciliation-manifest':
            const { endpoint: manifestEndpoint, requestID: manifestReqID } = msg
            onGetReconciliationManifest(manifestEndpoint, manifestReqID, postMessage)
            break
        case 'refresh-project-info':
            updateProjectInfo(userID, serverURL, authToken, projectID, postMessage)
            break
        case 'close':
            disconnectCable(actionCable)
            actionCable = null
            close()
            break
        default:
            throw new Error(`Unrecognized message type: ${messageType}`)
    }
}
