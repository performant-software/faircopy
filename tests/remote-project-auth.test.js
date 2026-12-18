/**
 * @jest-environment jsdom
 */

// The worker's network calls are mocked: these tests cover how it reacts to a login's token
// reaching it through localStorage, which the main window writes.
jest.mock('../src/render/model/cloud-api/projects', () => ({ getProject: jest.fn(), runAgent: jest.fn(), publishCss: jest.fn() }))
jest.mock('../src/render/model/cloud-api/config', () => ({ getConfig: jest.fn(), initConfig: jest.fn(), checkInConfig: jest.fn(), checkOutConfig: jest.fn() }))
jest.mock('../src/render/model/cloud-api/id-map', () => ({ getIDMap: jest.fn() }))
jest.mock('../src/render/model/cloud-api/resources', () => ({ getResource: jest.fn(), getResources: jest.fn() }))
jest.mock('../src/render/model/cloud-api/tei-documents', () => ({ getTeiDocument: jest.fn(), publishTeiDocument: jest.fn() }))
jest.mock('../src/render/model/cloud-api/resource-management', () => ({ abandonCheckout: jest.fn() }))
jest.mock('../src/render/model/cloud-api/reconciliation', () => ({ getReconciliationManifest: jest.fn(), queryReconciliationAPI: jest.fn() }))
jest.mock('../src/render/model/cloud-api/activity-cable', () => ({ connectCable: jest.fn() }))

const workerData = { userID: 171, serverURL: 'https://faircopy.example.org', projectID: 'p1' }
const key = `${workerData.userID} ${workerData.serverURL}`

const setToken = (token) => localStorage.setItem('authTokens', JSON.stringify({ [key]: token ? { token } : null }))
// what another window's write looks like to this one
const storageEvent = (eventKey = 'authTokens') => window.dispatchEvent(new StorageEvent('storage', { key: eventKey }))

let remoteProject, projects, logout, postMessage, workerMethods

beforeEach(() => {
    jest.resetModules()
    localStorage.clear()
    remoteProject = require('../src/render/workers/remote-project-worker').remoteProject
    projects = require('../src/render/model/cloud-api/projects')
    logout = require('../src/render/model/cloud-api/auth').logout
    postMessage = jest.fn()
    workerMethods = { postMessage, close: jest.fn() }
})

const open = () => remoteProject({ messageType: 'open' }, workerMethods, workerData)
const authChangedCount = () => postMessage.mock.calls.filter(([m]) => m.messageType === 'auth-changed').length

test('opening without a token makes no requests', () => {
    open()
    expect(projects.getProject).not.toHaveBeenCalled()
})

test('a reopen that ran before the token arrived is repeated when it arrives', () => {
    // project load: the stored token has expired, and requests with it fail
    setToken('expired')
    open()
    // ...and logged it out
    setToken(null)

    // login: the reopen request wins the race, so the worker can't see the token yet
    open()
    expect(projects.getProject).toHaveBeenCalledTimes(1)

    // then the token arrives
    setToken('new')
    storageEvent()
    expect(authChangedCount()).toBe(1)

    // the main process answers with a reopen, which loads with the new token
    open()
    expect(projects.getProject).toHaveBeenCalledTimes(2)
    expect(projects.getProject.mock.calls[1][3]).toBe('new')
})

test('when the token arrives before the reopen request, the project loads once', () => {
    setToken('expired')
    open()
    setToken(null)

    setToken('new')
    storageEvent()
    expect(authChangedCount()).toBe(0)
    open()
    expect(projects.getProject).toHaveBeenCalledTimes(2)
    expect(projects.getProject.mock.calls[1][3]).toBe('new')
})

test('a project opened with no stored token loads once when the token arrives first', () => {
    open()
    setToken('new')
    storageEvent()
    // reopen from the main window, and the one asked for by auth-changed
    open()
    open()
    expect(projects.getProject).toHaveBeenCalledTimes(1)
})

test('other localStorage keys are ignored', () => {
    open()
    setToken('new')
    storageEvent('somethingElse')
    expect(authChangedCount()).toBe(0)
})

test('logout writes nothing when there is no token to remove', () => {
    const setItem = jest.spyOn(Storage.prototype, 'setItem')
    logout(workerData.userID, workerData.serverURL)
    expect(setItem).not.toHaveBeenCalled()
    setItem.mockRestore()
})
