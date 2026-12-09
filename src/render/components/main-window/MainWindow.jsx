import React, { Component } from 'react'
import { debounce } from 'debounce'
import { v4 as uuidv4 } from 'uuid'

import ProjectSidebar from './ProjectSidebar'
import AlertDialog from './dialogs/AlertDialog'

import TEIEditor from './tei-editor/TEIEditor'
import ResourceBrowser from './resource-browser/ResourceBrowser'
import EditResourceDialog from './dialogs/EditResourceDialog'
import IIIFImportDialog from './dialogs/IIIFImportDialog'
import AddImageDialog from './dialogs/AddImageDialog'
import LoginDialog from './dialogs/LoginDialog'
import PopupMenu from '../common/PopupMenu'
import TEIDocument from '../../model/TEIDocument'
import { mapResource } from '../../model/id-map'
import { serializeText } from '../../model/xml'
import FacsEditor from './facs-editor/FacsEditor'
import SnackAlert from '../common/SnackAlert'
import EditSurfaceInfoDialog from './dialogs/EditSurfaceInfoDialog'
import MoveResourceDialog from './dialogs/MoveResourceDialog'
import MainWindowStatusBar from './MainWindowStatusBar'
import ReleaseNotesDialog from './dialogs/ReleaseNotesDialog'
import EditorDraggingElement from './tei-editor/EditorDraggingElement'
import ImportTextsDialog from './dialogs/ImportTextsDialog'
import ImportConsoleDialog from './dialogs/ImportConsoleDialog'
import {
  highlightSearchResults,
  scrollToSearchResult,
  searchResource,
} from '../../model/search'
import SearchDialog from './dialogs/SearchDialog'
import CheckInDialog from './dialogs/CheckInDialog'
import CheckOutDialog from './dialogs/CheckOutDialog'
import { bigRingSpinner } from '../common/ring-spinner'
import { SplitPaneView } from '../common/SplitPaneView'
import AbandonedResourcesDialog from './dialogs/AbandonedResourcesDialog'

const fairCopy = window.fairCopy

const initialLeftPaneWidth = 250
const initialRightPaneWidth = 1120
const resizeRefreshRate = 100
const resetSearchRate = 100
const initialRowsPerPage = 50

const closePopUpState = {
  popupMenuOptions: null,
  popupMenuAnchorEl: null,
  popupMenuPlacement: null,
}

export default class MainWindow extends Component {
  constructor() {
    super()

    this.filterInitialState = {
      orderBy: 'name',
      order: 'ascending',
      nameFilter: null,
      rowsPerPage: initialRowsPerPage,
    }
    this.agentRuns = {}
    this.state = {
      selectedResource: null,
      openResources: {},
      resourceViews: {
        currentView: 'home',
        remote: {
          indexParentID: null,
          parentEntry: null,
          totalRows: 0,
          currentPage: 1,
          ...this.filterInitialState,
          loading: true,
        },
        home: {
          indexParentID: null,
          parentEntry: null,
          totalRows: 0,
          currentPage: 1,
          ...this.filterInitialState,
          loading: true,
        },
      },
      allResourcesCheckmarked: false,
      resourceCheckmarks: {},
      resourceIndex: [],
      requestedResources: [],
      localResources: [],
      resourceBrowserOpen: true,
      alertDialogMode: 'closed',
      alertOptions: null,
      exitOnClose: false,
      editDialogMode: false,
      addImagesMode: false,
      releaseNotesMode: false,
      loginMode: false,
      draggingElementActive: false,
      dragInfo: null,
      editSurfaceInfoMode: false,
      moveResourceMode: false,
      checkInMode: false,
      checkInResources: [],
      checkInAll: false,
      editTEIDocDialogMode: false,
      moveResources: null,
      surfaceInfo: null,
      popupMenuOptions: null,
      popupMenuAnchorEl: null,
      popupMenuPlacement: null,
      alertMessage: null,
      iiifDialogMode: false,
      textImportDialogMode: false,
      checkOutMode: false,
      checkOutStatus: null,
      checkOutError: null,
      searchQuery: null,
      searchResults: {},
      searchFilterOptions: { active: false, elementName: '', attrQs: [] },
      searchSelectionIndex: 0,
      searchFilterMode: false,
      searchEnabled: false,
      searchScope: 'file',
      showSearchBar: false,
      leftPaneWidth: initialLeftPaneWidth,
      rightPaneWidth: initialRightPaneWidth,
      migratingResources: new Set(),
      publishingResources: false,
      abandonedDialogMode: false,
      abandonedLocalResources: [],
      awaitingCheckIn: 0,
      checkInPendingIDs: new Set(),
      agentPendingIDs: new Set(),
      agentNotifications: [],
    }
  }

  onResourceOpened = (event, resourceData) => {
    const { fairCopyProject } = this.props
    const { requestedResources, agentPendingIDs } = this.state
    const { resourceEntry, parentEntry, resource } = resourceData

    // if this is a resource we asked for, then open it.
    // (resources can also be asked for by FacsDocument, maybe others in future)
    if (requestedResources.includes(resourceEntry.id)) {
      const nextRequestedResources = requestedResources.filter(
        (r) => r !== resourceEntry.id
      )
      if (agentPendingIDs.has(resourceEntry.id)) {
        this.setState((prevState) => ({
          requestedResources: prevState.requestedResources.filter((id) => id !== resourceEntry.id),
        }))
        try {
          if (!resource) throw new Error('Resource contents could not be read.')
          const doc = new TEIDocument(resourceEntry, parentEntry, fairCopyProject)
          doc.load(resource)
          this.agentRuns[resourceEntry.id].doc = doc
          this.startAgent(doc)
        } catch (error) {
          this.onAgentFailed(event, { docID: resourceEntry.id, error: error.message })
        }
        return
      }
      const doc = fairCopyProject.onResourceOpened(resourceEntry, parentEntry, resource)
      if (doc) {
        this.setState((prevState) => ({
          openResources: { ...prevState.openResources, [resourceEntry.id]: doc },
          requestedResources: prevState.requestedResources.filter((id) => id !== resourceEntry.id),
        }))
      } else {
        this.setState({
          ...this.state,
          requestedResources: nextRequestedResources,
        })
      }
    }
  }

  onRequestExitApp = () => this.requestExitApp()
  onSearchSystemStatus = (event, status) => {
    if (status !== this.state.searchEnabled) {
      this.setState({ ...this.state, searchEnabled: status })
    }
  }

  setResourceCheckmark = (resourceEntry, checked, stateUpdate = true) => {
    const { resourceCheckmarks } = this.state
    const nextCheckmarks = { ...resourceCheckmarks }
    nextCheckmarks[resourceEntry.id] = checked ? resourceEntry : null
    if (stateUpdate)
      this.setState({ ...this.state, resourceCheckmarks: nextCheckmarks })
    return nextCheckmarks
  }

  setAllCheckmarks = (checked, stateUpdate = true) => {
    const { resourceCheckmarks, resourceIndex, agentPendingIDs, checkInPendingIDs } = this.state
    const nextCheckmarks = { ...resourceCheckmarks }
    for (const resourceEntry of resourceIndex) {
      if (resourceEntry.type !== 'header' && (!checked || (!agentPendingIDs.has(resourceEntry.id) &&
          !checkInPendingIDs.has(resourceEntry.id) && !resourceEntry.status?.is_processing))) {
        nextCheckmarks[resourceEntry.id] = checked ? resourceEntry : null
      }
    }
    if (stateUpdate)
      this.setState({
        ...this.state,
        resourceCheckmarks: nextCheckmarks,
        allResourcesCheckmarked: checked,
      })
    else
      return {
        resourceCheckmarks: nextCheckmarks,
        allResourcesCheckmarked: checked,
      }
  }

  onResourceViewUpdate = (event, resourceData) => {
    const { resourceViews } = this.state
    const { currentView } = resourceViews
    const resourceView = resourceViews[currentView]
    const {
      resourceViews: nextResourceViews,
      resourceIndex: nextResourceIndex,
      published,
    } = resourceData
    const { currentView: nextCurrentView } = nextResourceViews
    const nextResourceView = nextResourceViews[nextCurrentView]

    // set publishingResources false if we got here from publish response
    let publishingResourcesState = {}
    if (published) {
      publishingResourcesState = { publishingResources: false }
    }

    // if the indexParentID or the currentView changed, clear checkmarks
    if (
      currentView !== nextCurrentView ||
      resourceView.indexParentID !== nextResourceView.indexParentID
    ) {
      const checkmarkState = this.setAllCheckmarks(false, false)
      this.setState({
        ...this.state,
        ...checkmarkState,
        ...publishingResourcesState,
        resourceViews: nextResourceViews,
        resourceIndex: nextResourceIndex,
      })
    } else {
      this.setState({
        ...this.state,
        ...publishingResourcesState,
        resourceViews: nextResourceViews,
        resourceIndex: nextResourceIndex,
      })
    }
  }

  onCheckOutResults = (event, checkOutStatus, checkOutError) => {
    this.setState({
      ...this.state,
      checkOutMode: true,
      checkOutStatus,
      checkOutError,
    })
  }

  onCheckInStarted = (event, resourceIDBatches) => {
    this.setState((prevState) => {
      // mark the resources as pending so they are grayed out in the resource browser
      const checkInPendingIDs = new Set(prevState.checkInPendingIDs)
      for (const batch of resourceIDBatches) {
        for (const resourceID of batch) {
          checkInPendingIDs.add(resourceID)
        }
      }
      return {
        ...prevState,
        awaitingCheckIn: prevState.awaitingCheckIn + resourceIDBatches.length,
        checkInPendingIDs,
      }
    })
  }

  onCheckInResults = (event, checkInResult) => {
    const { resourceStatus, error } = checkInResult
    if (error) {
      this.onAlertMessage(`Check in failed: ${error}`)
    }
    this.setState((prevState) => {
      const awaitingCheckIn = prevState.awaitingCheckIn - 1
      let checkInPendingIDs = new Set()
      // if no more batches remain to check in, just clear status
      // for all resources so nothing is stuck pending forever
      if (awaitingCheckIn > 0) {
        checkInPendingIDs = new Set(prevState.checkInPendingIDs)
        for (const resourceID of Object.keys(resourceStatus)) {
          checkInPendingIDs.delete(resourceID)
        }
      }
      return {
        ...prevState,
        awaitingCheckIn,
        checkInPendingIDs,
      }
    })
  }

  onResourceEntryUpdated = (e, resourceEntry) => {
    const { fairCopyProject } = this.props
    fairCopyProject.notifyListeners('resourceEntryUpdated', resourceEntry)
    this.setState((prevState) => {
      // if updated resource entry was part of migration in progress, mark it migrated
      const migratingResources = new Set(prevState.migratingResources)
      migratingResources.delete(resourceEntry.id)
      return {
        ...prevState,
        migratingResources,
      }
    })
    this.refreshWindow()
  }

  onMigrateResource = (e, resourceID) => {
    // add resource id to set of migration in progress resources
    this.setState((prevState) => ({
      ...prevState,
      migratingResources: new Set(prevState.migratingResources).add(resourceID),
    }))
  }

  onPublishResource = (e) => {
    this.setState((prevState) => ({
      ...prevState,
      publishingResources: true,
    }))
  }

  onCompletePublishResource = (e) => {
    this.setState((prevState) => ({
      ...prevState,
      publishingResources: false,
    }))
  }

  onProcessingWarning = (e, { name, warning }) => {
    const message = name ? `"${name}" finished processing: ${warning}` : warning
    this.setState((prevState) => ({
      agentNotifications: [...prevState.agentNotifications, { id: uuidv4(), message, severity: 'warning' }],
    }))
  }

  onMarkAbandoned = (e, resources) => {
    this.setState((prevState) => ({
      ...prevState,
      abandonedDialogMode: true,
      abandonedLocalResources: resources,
    }))
  }

  onReceiveAbandonedResourcesData = (e, resources) => {
    const { fairCopyProject } = this.props
    const { abandonedLocalResources } = this.state

    // should be here from "create new" option in abandoned resources dialog, which kicked off
    // a read operation for each resource's contents; if not, bail
    if (!abandonedLocalResources) {
      return
    }

    // merge local resources with content
    const resourceMap = new Map(resources.map((r) => [r.resourceID, r.content]))
    const localWithContent = abandonedLocalResources.map((resource) => ({
      ...resource,
      content: resourceMap.get(resource.id),
    }))

    // kick off "create new" operation and deletion of originals
    fairCopyProject.duplicateDocuments(localWithContent)
    const abandonedDocs = abandonedLocalResources.filter(
      (r) => r.type === 'teidoc'
    )
    fairCopyProject.forceDeleteResources(abandonedDocs)

    this.setState((prevState) => ({
      ...prevState,
      abandonedDialogMode: false,
      abandonedLocalResources: [],
    }))
  }

  onResourceContentUpdated = (e, resourceUpdate) => {
    const { fairCopyProject } = this.props
    fairCopyProject.notifyListeners('resourceContentUpdated', resourceUpdate)
    this.refreshWindow()
  }

  onUpdateProjectInfo = (e, projectInfo) => {
    const { fairCopyProject } = this.props
    fairCopyProject.updateProjectInfo(projectInfo)
  }

  componentDidMount() {
    fairCopy.ipcRegisterCallback('resourceOpened', this.onResourceOpened)
    fairCopy.ipcRegisterCallback(
      'resourceViewUpdate',
      this.onResourceViewUpdate
    )
    fairCopy.ipcRegisterCallback(
      'resourceMigrationStarted',
      this.onMigrateResource
    )
    fairCopy.ipcRegisterCallback('requestExitApp', this.onRequestExitApp)
    fairCopy.ipcRegisterCallback(
      'searchSystemStatus',
      this.onSearchSystemStatus
    )
    fairCopy.ipcRegisterCallback('checkOutResults', this.onCheckOutResults)
    fairCopy.ipcRegisterCallback(
      'resourceEntryUpdated',
      this.onResourceEntryUpdated
    )
    fairCopy.ipcRegisterCallback(
      'resourceContentUpdated',
      this.onResourceContentUpdated
    )
    fairCopy.ipcRegisterCallback('updateProjectInfo', this.onUpdateProjectInfo)
    fairCopy.ipcRegisterCallback('localResources', this.onLocalResources)
    fairCopy.ipcSend('requestLocalResources')
    fairCopy.ipcRegisterCallback(
      'publishingResourceStarted',
      this.onPublishResource
    )
    fairCopy.ipcRegisterCallback('markAbandoned', this.onMarkAbandoned)
    fairCopy.ipcRegisterCallback('processingWarning', this.onProcessingWarning)
    fairCopy.ipcRegisterCallback(
      'abandonedResourcesData',
      this.onReceiveAbandonedResourcesData
    )
    fairCopy.ipcRegisterCallback('checkInStarted', this.onCheckInStarted)
    fairCopy.ipcRegisterCallback('checkInResults', this.onCheckInResults)
    fairCopy.ipcRegisterCallback('runAgentResult', this.onRunAgentResults)
    fairCopy.ipcRegisterCallback('runAgentFailed', this.onAgentFailed)
    fairCopy.ipcRegisterCallback('agentSaveResult', this.onAgentSaveResult)
  }

  componentWillUnmount() {
    fairCopy.ipcRemoveListener('resourceOpened', this.onResourceOpened)
    fairCopy.ipcRemoveListener('resourceViewUpdate', this.onResourceViewUpdate)
    fairCopy.ipcRemoveListener('requestExitApp', this.onRequestExitApp)
    fairCopy.ipcRemoveListener('searchSystemStatus', this.onSearchSystemStatus)
    fairCopy.ipcRemoveListener('checkOutResults', this.onCheckOutResults)
    fairCopy.ipcRemoveListener(
      'resourceEntryUpdated',
      this.onResourceEntryUpdated
    )
    fairCopy.ipcRemoveListener(
      'resourceContentUpdated',
      this.onResourceContentUpdated
    )
    fairCopy.ipcRemoveListener('updateProjectInfo', this.onUpdateProjectInfo)
    fairCopy.ipcRemoveListener('localResources', this.onLocalResources)
    fairCopy.ipcRemoveListener(
      'resourceMigrationStarted',
      this.onMigrateResource
    )
    fairCopy.ipcRemoveListener(
      'publishingResourceStarted',
      this.onPublishResource
    )
    fairCopy.ipcRemoveListener('markAbandoned', this.onMarkAbandoned)
    fairCopy.ipcRemoveListener('processingWarning', this.onProcessingWarning)
    fairCopy.ipcRemoveListener(
      'abandonedResourcesData',
      this.onReceiveAbandonedResourcesData
    )
    fairCopy.ipcRemoveListener('checkInStarted', this.onCheckInStarted)
    fairCopy.ipcRemoveListener('checkInResults', this.onCheckInResults)
    fairCopy.ipcRemoveListener('runAgentResult', this.onRunAgentResults)
    fairCopy.ipcRemoveListener('runAgentFailed', this.onAgentFailed)
    fairCopy.ipcRemoveListener('agentSaveResult', this.onAgentSaveResult)
  }

  refreshWindow() {
    const { selectedResource, openResources } = this.state

    if (selectedResource) {
      const resource = openResources[selectedResource]
      if (resource instanceof TEIDocument && resource.editorView) {
        this.setState({ ...this.state })
      }
    }
  }

  requestExitApp = () => {
    const { openResources, agentPendingIDs } = this.state
    if (agentPendingIDs.size > 0) {
      fairCopy.ipcSend('cancelCloseProject')
      this.onAlertMessage('Wait for the automated workflow to finish before closing the project.')
      return
    }
    const resourceIDs = Object.keys(openResources)
    if (resourceIDs.length > 0) {
      this.closeResources(resourceIDs, true)
    } else {
      fairCopy.ipcSend('exitApp')
    }
  }

  isResourceOpen(resourceEntries) {
    const { openResources } = this.state
    for (const resourceEntry of resourceEntries) {
      if (openResources[resourceEntry.id]) {
        return true
      }
    }
    return false
  }

  selectTEIDoc(teiDocID) {
    const { resourceViews, resourceIndex } = this.state
    const { currentView } = resourceViews
    const currentParentEntry = resourceViews[currentView].parentEntry

    let teiDocEntry
    if (currentParentEntry && teiDocID === currentParentEntry.id) {
      teiDocEntry = currentParentEntry
    } else {
      teiDocEntry = resourceIndex.find(
        (resourceEntry) =>
          resourceEntry.id === teiDocID && resourceEntry.type === 'teidoc'
      )
    }
    if (!teiDocEntry) return false

    const indexParentID = teiDocEntry.id
    const parentEntry = teiDocEntry
    const currentPage = 1
    const resourceViewRequest = {
      currentView,
      indexParentID,
      parentEntry,
      currentPage,
      ...this.filterInitialState,
    }
    fairCopy.ipcSend('requestResourceView', resourceViewRequest)

    const nextResourceViews = { ...resourceViews }
    const currentResourceView = resourceViews[currentView]
    nextResourceViews[currentView] = {
      ...currentResourceView,
      indexParentID,
      parentEntry,
      currentPage,
      loading: true,
    }

    const nextResourceIndex = currentView === 'home' ? resourceIndex : []

    const checkmarkState = this.setAllCheckmarks(false, false)
    const nextState = { ...this.state, ...checkmarkState }

    this.setState({
      ...nextState,
      selectedResource: null,
      resourceBrowserOpen: true,
      resourceViews: nextResourceViews,
      resourceIndex: nextResourceIndex,
      ...closePopUpState,
    })
    return true
  }

  selectResources(resourceIDs) {
    const { fairCopyProject } = this.props
    const {
      openResources,
      selectedResource,
      requestedResources,
      checkInPendingIDs,
      agentPendingIDs,
    } = this.state

    // Resources being checked in or processed by an agent can't be opened.
    resourceIDs = resourceIDs.filter((id) => !checkInPendingIDs.has(id) && !agentPendingIDs.has(id))
    if (resourceIDs.length === 0) return

    let nextSelection = resourceIDs[0]

    if (this.selectTEIDoc(nextSelection)) {
      return
    }
    let change = selectedResource !== nextSelection
    const nextRequestedResources = [...requestedResources]

    for (const resourceID of resourceIDs) {
      if (!openResources[resourceID]) {
        nextRequestedResources.push(resourceID)
        fairCopyProject.openResource(resourceID)
      }
    }

    if (change) {
      this.setState({
        ...this.state,
        selectedResource: nextSelection,
        resourceBrowserOpen: false,
        requestedResources: nextRequestedResources,
        currentSubmenuID: 0,
        searchSelectionIndex: 0,
        popupMenuOptions: null,
        popupMenuAnchorEl: null,
        popupMenuPlacement: null,
      })
      const nextResource = openResources[nextSelection]
      if (nextResource instanceof TEIDocument) {
        const { searchQuery, searchResults } = this.state
        this.refreshWhenReady(searchQuery, searchResults, false)
      }
    } else {
      this.setState({
        ...this.state,
        resourceBrowserOpen: false,
        requestedResources: nextRequestedResources,
        popupMenuOptions: null,
        popupMenuAnchorEl: null,
        popupMenuPlacement: null,
      })
    }
  }

  closeResources = (resourceIDs, exitOnClose = false, promptSave = true) => {
    const { fairCopyProject } = this.props
    const { openResources, selectedResource, resourceBrowserOpen, agentPendingIDs } = this.state

    if (resourceIDs.some((id) => agentPendingIDs.has(id))) {
      this.onAlertMessage('Wait for the automated workflow to finish before closing the resource.')
      return
    }

    if (promptSave) {
      for (const resourceID of resourceIDs) {
        const resource = openResources[resourceID]
        if (resource && resource.changedSinceLastSave) {
          const alertOptions = {
            resource,
            resourceIDs,
          }
          this.setState({
            ...this.state,
            exitOnClose,
            alertDialogMode: 'confirmSave',
            alertOptions,
          })
          return
        }
      }
    }

    let nextResourceArr = []
    for (const openResourceID of Object.keys(openResources)) {
      if (!resourceIDs.find((id) => id === openResourceID)) {
        // this id is not on the close list
        nextResourceArr.push(openResources[openResourceID])
      } else {
        // closing this resource
        fairCopyProject.onResourceClosed(openResources[openResourceID])
      }
    }

    let nextSelection,
      nextBrowserOpen,
      nextResources = {}
    if (nextResourceArr.length > 0) {
      for (const resource of nextResourceArr) {
        nextResources[resource.resourceID] = resource
      }
      nextSelection = resourceIDs.find((id) => id === selectedResource)
        ? nextResourceArr[0].resourceID
        : selectedResource
      nextBrowserOpen = resourceBrowserOpen
    } else {
      nextSelection = null
      nextBrowserOpen = true
    }

    this.setState({
      ...this.state,
      selectedResource: nextSelection,
      openResources: nextResources,
      resourceBrowserOpen: nextBrowserOpen,
      alertDialogMode: 'closed',
      alertOptions: null,
      popupMenuOptions: null,
      popupMenuAnchorEl: null,
      popupMenuPlacement: null,
    })

    if (exitOnClose) {
      fairCopy.ipcSend('exitApp')
    }
  }

  // a bit of a hack - need to refresh after it renders
  refreshWhenReady(searchQuery, searchResults, openToSearchResult) {
    setTimeout(() => {
      const { selectedResource, openResources } = this.state
      const resource = openResources[selectedResource]
      if (resource && resource.getActiveView()) {
        this.updateSearchResults(resource, searchQuery, searchResults)
        resource.refreshView()
        if (openToSearchResult) {
          scrollToSearchResult(resource, 0)
        }
      } else {
        this.refreshWhenReady(searchQuery, searchResults, openToSearchResult)
      }
    }, 60)
  }

  saveResources(resourceIDs) {
    const { openResources, selectedResource } = this.state
    for (const resourceID of resourceIDs) {
      const resource = openResources[resourceID]
      if (resource && resource.changedSinceLastSave) {
        resource.save()
        if (resource.resourceID === selectedResource) resource.refreshView()
      }
    }
  }

  checkInResources(checkInResources) {
    this.setState({
      ...this.state,
      checkInMode: true,
      checkInResources,
      ...closePopUpState,
    })
  }

  checkOutResources(resourceEntries) {
    const { fairCopyProject } = this.props
    const { userID, serverURL, projectID } = fairCopyProject
    fairCopy.ipcSend('checkOut', userID, serverURL, projectID, resourceEntries)
  }

  onLocalResources = (event, localResources) => {
    this.setState({ ...this.state, localResources })
  }

  onOpenPopupMenu = (
    popupMenuOptions,
    popupMenuAnchorEl,
    popupMenuPlacement
  ) => {
    this.setState({
      ...this.state,
      popupMenuOptions,
      popupMenuAnchorEl,
      popupMenuPlacement,
    })
  }

  onClosePopupMenu = () => {
    this.setState({ ...this.state, ...closePopUpState })
  }

  onLogin = () => {
    this.setState({ ...this.state, loginMode: true })
  }

  onLoggedIn = () => {
    const { resourceViews } = this.state
    const nextResourceViews = { ...resourceViews }
    nextResourceViews['remote'].loading = true
    this.setState({
      ...this.state,
      resourceViews: nextResourceViews,
      loginMode: false,
    })
    fairCopy.ipcSend('reopenProject')
  }

  onEditResource = () => {
    this.setState({ ...this.state, editDialogMode: true })
  }

  onImportResource = (importType) => {
    if (importType === 'xml') {
      this.setState({ ...this.state, textImportDialogMode: true })
    } else {
      this.setState({ ...this.state, iiifDialogMode: true })
    }
  }

  onRunAgentResults = (e, obj) => {
    const { xml, docID } = obj
    const run = this.agentRuns[docID]
    try {
      if (!run?.doc || typeof xml !== 'string' || !xml.trim()) {
        throw new Error('The workflow did not return resource markup.')
      }
      const parsed = new DOMParser().parseFromString(xml, 'text/xml')
      if (parsed.querySelector('parsererror') || !parsed.getElementsByTagName(run.doc.resourceType)[0]) {
        throw new Error('The workflow returned invalid resource markup.')
      }
      const { resourceEntry, parentEntry, fairCopyProject } = run.doc
      const result = new TEIDocument(resourceEntry, parentEntry, fairCopyProject)
      result.load(xml)
      const content = serializeText(result.initialState.doc, result, result.getTEISchema())
      const resourceMap = mapResource(resourceEntry, result.initialState.doc)
      run.requestID = uuidv4()
      run.content = content
      fairCopy.ipcSend('saveAgentResource', run.requestID, docID, content, resourceMap)
    } catch (error) {
      this.onAgentFailed(e, { docID, error: error.message })
    }
  }

  onAgentSaveResult = (e, obj) => {
    const { resourceID, requestID, error } = obj
    const run = this.agentRuns[resourceID]
    if (!run || run.requestID !== requestID) {
      console.error(`Unexpected automated workflow save result: ${requestID}`)
      return
    }
    const resource = this.state.openResources[resourceID]
    if (error) {
      let updateError = ''
      if (resource) {
        try {
          resource.replaceDocument(run.content)
          resource.gutterMarkCacheDirty = true
        } catch (editorError) {
          updateError = ` The open editor could not be refreshed: ${editorError.message}.`
        }
      }
      this.onAgentFailed(e, { docID: resourceID, error: `Could not save result: ${error}. The result remains in project memory and may be written by a later save.${updateError}` })
      return
    }

    if (resource) {
      try {
        resource.replaceDocument(run.content)
        resource.gutterMarkCacheDirty = true
        resource.changedSinceLastSave = false
      } catch (updateError) {
        this.props.fairCopyProject.onResourceClosed(resource)
        this.setState((prevState) => {
          const openResources = { ...prevState.openResources }
          delete openResources[resourceID]
          return { openResources }
        })
        this.finishAgent(resourceID, `Workflow saved "${run.name}", but its open editor could not be refreshed: ${updateError.message}. Reopen the resource.`, 'error')
        return
      }
    }
    this.finishAgent(resourceID, `Automated workflow completed and saved "${run.name}".`, 'success')
  }

  onAgentFailed = (e, obj) => {
    const { error, docID } = obj
    const name = this.agentRuns[docID]?.name || docID
    this.finishAgent(docID, `Automated workflow failed for "${name}": ${error}`, 'error')
  }

  finishAgent = (docID, message, severity) => {
    delete this.agentRuns[docID]
    this.setState((prevState) => {
      const agentPendingIDs = new Set(prevState.agentPendingIDs)
      agentPendingIDs.delete(docID)
      return {
        agentPendingIDs,
        agentNotifications: [...prevState.agentNotifications, { id: uuidv4(), message, severity }],
      }
    })
  }

  onAddImages = () => {
    this.setState({ ...this.state, addImagesMode: true })
  }

  onAlertMessage = (message) => {
    this.setState({ alertMessage: message, ...closePopUpState })
  }

  onEditSurfaceInfo = (surfaceInfo) => {
    this.setState({
      ...this.state,
      surfaceInfo: surfaceInfo,
      editSurfaceInfoMode: true,
    })
  }

  onDragElement = (elementID, clientOffset, startingPoint, dragTarget) => {
    const dragInfo = { elementID, clientOffset, dragTarget, startingPoint }
    this.setState({ ...this.state, draggingElementActive: true, dragInfo })
  }

  onResourceViewChange = (nextView) => {
    const { resourceViews } = this.state
    const { currentView } = resourceViews
    const resourceView = resourceViews[currentView]
    const { indexParentID, parentEntry } = resourceView
    const resourceViewRequest = {
      currentView,
      indexParentID,
      parentEntry,
      ...nextView,
    }
    fairCopy.ipcSend('requestResourceView', resourceViewRequest)
    const checkMarkState = this.setAllCheckmarks(false, false)
    const nextResourceViews = { ...resourceViews }
    nextResourceViews[currentView].loading = true
    this.setState({
      ...this.state,
      ...checkMarkState,
      resourceViews: nextResourceViews,
    })
  }

  onResourceAction = (actionID, resourceIDs, resourceEntries) => {
    if (['check-in', 'delete', 'move', 'revert', 'abandon'].includes(actionID) &&
        this.hasAgentInResources(resourceIDs)) {
      this.onAlertMessage('Wait for the automated workflow to finish before changing these resources.')
      return
    }
    // all actions that use nextState clear the checkmarks
    const checkmarkState = this.setAllCheckmarks(false, false)
    const nextState = { ...this.state, ...checkmarkState }

    switch (actionID) {
      case 'open':
        this.selectResources(resourceIDs)
        break
      case 'open-search-result':
        this.selectResources(resourceIDs, true)
        break
      case 'check-in':
        {
          // don't check in if there are unsaved files being committed
          if (this.hasUnsavedResources(resourceIDs)) {
            this.onAlertMessage('You must save all files that are being checked in.')
            return
          }
          this.setState({
            ...nextState,
            checkInMode: true,
            checkInResources: resourceIDs,
            ...closePopUpState,
          })
        }
        break
      case 'check-out':
        this.checkOutResources(resourceEntries)
        this.setState({ ...nextState, ...closePopUpState })
        break
      case 'close':
        this.closeResources(resourceIDs)
        break
      case 'remote':
        {
          const { resourceViews } = this.state
          if (
            resourceViews.currentView === 'home' &&
            !resourceViews.home.loading
          ) {
            const nextResourceViews = { ...resourceViews }
            nextResourceViews.currentView = 'remote'
            nextResourceViews.remote.loading = true
            const { indexParentID, parentEntry, currentPage } =
              resourceViews.remote
            const resourceViewRequest = {
              currentView: 'remote',
              indexParentID,
              parentEntry,
              currentPage,
              ...this.filterInitialState,
            }
            fairCopy.ipcSend('requestResourceView', resourceViewRequest)
            this.setState({
              ...nextState,
              selectedResource: null,
              resourceBrowserOpen: true,
              resourceViews: nextResourceViews,
              resourceIndex: [],
            })
          }
        }
        break
      case 'home':
        {
          const { resourceViews } = this.state
          if (
            resourceViews.currentView === 'remote' &&
            !resourceViews.remote.loading
          ) {
            const { indexParentID, parentEntry, currentPage } =
              resourceViews.home
            const resourceViewRequest = {
              currentView: 'home',
              indexParentID,
              parentEntry,
              currentPage,
              ...this.filterInitialState,
            }
            fairCopy.ipcSend('requestResourceView', resourceViewRequest)
            const nextResourceViews = { ...resourceViews }
            nextResourceViews.currentView = 'home'
            nextResourceViews.home.loading = true
            this.setState({
              ...nextState,
              selectedResource: null,
              resourceBrowserOpen: true,
              resourceViews: nextResourceViews,
            })
          }
        }
        break
      case 'root':
        {
          const { resourceViews, resourceIndex } = this.state
          const { currentView } = resourceViews
          const currentResourceView = resourceViews[currentView]
          const { currentPage } = currentResourceView
          const resourceViewRequest = {
            currentView,
            indexParentID: null,
            parentEntry: null,
            currentPage,
          }
          fairCopy.ipcSend('requestResourceView', resourceViewRequest)
          const nextResourceViews = { ...resourceViews }
          const nextResourceIndex = currentView === 'home' ? resourceIndex : []
          nextResourceViews[currentView] = {
            ...currentResourceView,
            indexParentID: null,
            parentEntry: null,
            loading: true,
          }
          this.setState({
            ...nextState,
            selectedResource: null,
            resourceBrowserOpen: true,
            resourceViews: nextResourceViews,
            resourceIndex: nextResourceIndex,
          })
        }
        break
      case 'move':
        if (this.isResourceOpen(resourceEntries)) {
          this.onAlertMessage(
            'You must close open editor windows before moving a resource.'
          )
        } else if (resourceEntries.find((r) => r.type === 'teidoc')) {
          this.onAlertMessage('Cannot move TEIDocument type resources.')
        } else {
          const { fairCopyProject } = this.props
          const onMove = (movingItems, parentEntry) => {
            fairCopyProject.moveResources(movingItems, parentEntry)
          }
          const moveResourceProps = {
            resourceType: 'teidoc',
            allowRoot: true,
            movingItems: resourceEntries,
            onMove,
          }
          this.setState({
            ...nextState,
            moveResourceMode: true,
            moveResourceProps,
            ...closePopUpState,
          })
        }
        break
      case 'save':
        this.saveResources(resourceIDs)
        break
      case 'delete':
        {
          const { fairCopyProject } = this.props
          const { openResources } = this.state
          const alertOptions = { resourceIDs, openResources }
          if (fairCopyProject.areEditable(resourceEntries)) {
            this.setState({
              ...nextState,
              alertDialogMode: 'confirmDelete',
              alertOptions,
              ...closePopUpState,
            })
          } else {
            this.onAlertMessage(
              'To delete a resource, you must first check it out.'
            )
          }
        }
        break
      case 'recover':
        {
          const { fairCopyProject } = this.props
          fairCopyProject.recoverResources(resourceIDs)
          this.setState({ ...nextState, ...closePopUpState })
        }
        break
      case 'export':
        fairCopy.ipcSend('requestExport', resourceEntries)
        this.setState({ ...nextState, ...closePopUpState })
        break
      case 'revert':
        {
          const alertOptions = {
            onAbandon: () => fairCopy.ipcSend('abandon', resourceEntries),
            resource: resourceEntries[0],
          }
          this.setState({
            ...nextState,
            alertDialogMode: 'confirmRevert',
            alertOptions,
            ...closePopUpState,
          })
        }
        break
      case 'abandon':
        {
          const alertOptions = {
            onAbandon: () => fairCopy.ipcSend('abandon', resourceEntries),
            resource: resourceEntries[0],
          }
          this.setState({
            ...nextState,
            alertDialogMode: 'confirmAbandonCheckout',
            alertOptions,
            ...closePopUpState,
          })
        }
        break
      default:
        console.error(`Unrecognized resource action id: ${actionID}`)
        break
    }
  }

  onCheckInAll = () => {
    const { localResources } = this.state
    // check in all TEI docs by id
    const teiDocs = Object.entries(localResources).filter(
      ([id, resource]) => resource.type === 'teidoc' && !resource.parentResource
    )
    const resourceIDs = teiDocs.map(([id, resource]) => id)
    // don't check in if there are unsaved files being committed
    if (this.hasAgentInResources(resourceIDs)) {
      this.onAlertMessage('Wait for the automated workflow to finish before checking in these documents.')
      return
    }
    if (this.hasUnsavedResources(resourceIDs)) {
      this.onAlertMessage('You must save all files that are being checked in.')
      return
    }
    this.setState((prevState) => ({
      ...prevState,
      checkInMode: true,
      checkInResources: resourceIDs,
      checkInAll: true,
      ...closePopUpState,
    }))
  }

  onSearchResults = (
    searchQuery,
    searchResults,
    popupMenuOptions,
    searchBarEl
  ) => {
    const { selectedResource, openResources } = this.state

    if (selectedResource) {
      const resource = openResources[selectedResource]
      this.updateSearchResults(resource, searchQuery, searchResults)
    }
    if (popupMenuOptions.length === 0) {
      this.setState({
        ...this.state,
        searchQuery,
        searchResults,
        searchSelectionIndex: 0,
        ...closePopUpState,
      })
    } else {
      const popupMenuPlacement = { vertical: 'top', horizontal: 'left' }
      this.setState({
        ...this.state,
        searchQuery,
        searchResults,
        searchSelectionIndex: 0,
        popupMenuOptions,
        popupMenuAnchorEl: searchBarEl,
        popupMenuPlacement,
      })
    }
  }

  onSearchFilter = () => {
    this.setState({ ...this.state, searchFilterMode: true })
  }

  onResetSearch = () => {
    const resetSearch = debounce(() => {
      this.setState({
        ...this.state,
        searchQuery: '',
        searchResults: {},
        searchSelectionIndex: 0,
      })
    }, resetSearchRate)
    resetSearch()
  }

  hasAgentInResources = (resourceIDs) => {
    const { agentPendingIDs, localResources } = this.state
    return [...agentPendingIDs].some((id) =>
      resourceIDs.includes(id) || resourceIDs.includes(localResources[id]?.parentResource)
    )
  }

  hasUnsavedResources = (resourceIDs) => {
    return Object.values(this.state.openResources).some((resource) =>
      resource.changedSinceLastSave &&
      (resourceIDs.includes(resource.resourceID) || resourceIDs.includes(resource.resourceEntry.parentResource))
    )
  }

  onRunAgent = (resource) => {
    const { fairCopyProject } = this.props
    const { openResources, requestedResources, agentPendingIDs, checkInPendingIDs } = this.state
    const doc = openResources[resource.id]
    if (agentPendingIDs.has(resource.id) || checkInPendingIDs.has(resource.id) ||
        requestedResources.includes(resource.id) || doc?.changedSinceLastSave) return

    this.agentRuns[resource.id] = { doc, name: resource.name || resource.localID || resource.id }
    this.setState((prevState) => ({
      ...closePopUpState,
      agentPendingIDs: new Set(prevState.agentPendingIDs).add(resource.id),
      requestedResources: doc ? prevState.requestedResources : [...prevState.requestedResources, resource.id],
      resourceCheckmarks: { ...prevState.resourceCheckmarks, [resource.id]: null },
      allResourcesCheckmarked: false,
    }), () => {
      if (doc) this.startAgent(doc)
      else fairCopyProject.openResource(resource.id)
    })
  }

  startAgent = (doc) => {
    try {
      doc.runAgent()
    } catch (error) {
      this.onAgentFailed(null, { docID: doc.resourceID, error: error.message })
    }
  }

  updateSearchFilter = (elementName, attrQs, active, open) => {
    const { searchQuery, searchScope, selectedResource, openResources } =
      this.state
    const searchFilterOptions = { elementName, attrQs, active }
    const query = searchQuery ? searchQuery.query : ''
    const searchQ = { query, elementName, attrQs }

    // run the search based on the new filter settings
    if (searchScope === 'project') {
      this.setState({
        ...this.state,
        searchQuery: searchQ,
        searchFilterOptions,
        searchFilterMode: open,
      })
      fairCopy.ipcSend('searchProject', searchQ)
    } else {
      const currentResource = selectedResource
        ? openResources[selectedResource]
        : null
      if (currentResource) {
        const searchResults = searchResource(currentResource, searchQ)
        this.setState({
          ...this.state,
          searchQuery: searchQ,
          searchFilterOptions,
          searchFilterMode: open,
        })
        this.updateSearchResults(currentResource, searchQuery, searchResults)
      }
    }
  }

  updateSearchResults(resource, searchQuery, searchResults) {
    const { resourceID } = resource
    const resourceSearchResults = searchResults[resourceID]
      ? searchResults[resourceID]
      : -1
    highlightSearchResults(resource, searchQuery, resourceSearchResults)
  }

  closeSearchBar() {
    const { selectedResource, openResources } = this.state
    if (selectedResource) {
      const resource = openResources[selectedResource]
      highlightSearchResults(resource, null, -1)
      resource.getActiveView().focus()
    }
    this.setState({
      ...this.state,
      showSearchBar: false,
      searchQuery: '',
      searchResults: {},
      searchSelectionIndex: 0,
      ...closePopUpState,
    })
  }

  toggleSearchScope() {
    const { searchScope } = this.state
    const nextScope = searchScope === 'file' ? 'project' : 'file'
    this.setState({ ...this.state, searchScope: nextScope })
  }

  renderEditors() {
    const {
      openResources,
      selectedResource,
      leftPaneWidth,
      resourceViews,
    } = this.state
    const { fairCopyProject, onProjectSettings } = this.props
    const { currentView } = resourceViews

    const editors = []
    let visible = false
    for (const resource of Object.values(openResources)) {
      const hidden = selectedResource !== resource.resourceID
      if (!hidden) visible = true
      const key = `editor-${resource.resourceID}`
      const { resourceEntry, parentEntry } = resource

      const onSave = () => {
        this.onResourceAction('save', [resource.resourceID])
      }
      const onConfirmDeleteImages = (alertOptions) => {
        this.setState({
          ...this.state,
          alertDialogMode: 'confirmDeleteImages',
          alertOptions,
        })
      }
      const onMoveSurfaces = (facsDocument, surfaces, onMoved) => {
        const onMove = (movingItems, parentEntry) => {
          facsDocument.moveSurfaces(movingItems, parentEntry, onMoved)
        }
        const moveResourceProps = {
          resourceType: 'facs',
          allowRoot: false,
          movingItems: surfaces,
          onMove,
          onMoved,
        }
        this.setState({
          ...this.state,
          moveResourceMode: true,
          moveResourceProps,
          ...closePopUpState,
        })
      }
      const onToggleSearchBar = (showSearchBar) => {
        if (!showSearchBar) {
          this.closeSearchBar()
        } else {
          this.setState({ ...this.state, showSearchBar: true })
        }
      }

      // bump state to update sidebar
      const onErrorCountChange = () => {
        this.setState({ ...this.state })
      }

      if (resource instanceof TEIDocument) {
        editors.push(
          <TEIEditor
            key={key}
            hidden={hidden}
            teiDocument={resource}
            onOpenElementMenu={this.onOpenElementMenu}
            onProjectSettings={onProjectSettings}
            onDragElement={this.onDragElement}
            onEditResource={this.onEditResource}
            onAlertMessage={this.onAlertMessage}
            onResourceAction={this.onResourceAction}
            onErrorCountChange={onErrorCountChange}
            onToggleSearchBar={onToggleSearchBar}
            onResetSearch={this.onResetSearch}
            onSave={onSave}
            leftPaneWidth={leftPaneWidth}
            currentView={currentView}
          ></TEIEditor>
        )
      } else {
        editors.push(
          <FacsEditor
            key={key}
            hidden={hidden}
            facsDocument={resource}
            resourceEntry={resourceEntry}
            parentResource={parentEntry}
            fairCopyProject={fairCopyProject}
            onEditResource={this.onEditResource}
            onResourceAction={this.onResourceAction}
            onAddImages={this.onAddImages}
            onOpenPopupMenu={this.onOpenPopupMenu}
            onConfirmDeleteImages={onConfirmDeleteImages}
            onMoveSurfaces={onMoveSurfaces}
            onEditSurfaceInfo={this.onEditSurfaceInfo}
            currentView={currentView}
          ></FacsEditor>
        )
      }
    }

    // no visible editors have been added to the list, render a spinner
    if (selectedResource && !visible) {
      editors.push(<div key='spinner'>{bigRingSpinner()}</div>)
    }

    return editors
  }

  renderContentPane() {
    const { fairCopyProject } = this.props
    const {
      checkInPendingIDs,
      resourceBrowserOpen,
      resourceViews,
      rightPaneWidth,
      resourceIndex,
      allResourcesCheckmarked,
      resourceCheckmarks,
      migratingResources,
      publishingResources,
      agentPendingIDs,
      openResources,
      requestedResources,
      localResources,
    } = this.state
    const { currentView } = resourceViews
    const resourceView = resourceViews[currentView]
    const { parentEntry } = resourceView

    return (
      <div className='content-pane'>
        {resourceBrowserOpen &&
          (migratingResources.size > 0 ? (
            <div id='ResourceBrowser'>{bigRingSpinner()}</div>
          ) : (
            <ResourceBrowser
              onResourceAction={this.onResourceAction}
              onOpenPopupMenu={this.onOpenPopupMenu}
              onEditResource={this.onEditResource}
              onEditTEIDoc={() => {
                this.setState({ ...this.state, editTEIDocDialogMode: true })
              }}
              onImportResource={this.onImportResource}
              onCheckInAll={this.onCheckInAll}
              onLogin={this.onLogin}
              teiDoc={parentEntry}
              setResourceCheckmark={this.setResourceCheckmark}
              setAllCheckmarks={this.setAllCheckmarks}
              allResourcesCheckmarked={allResourcesCheckmarked}
              resourceCheckmarks={resourceCheckmarks}
              onResourceViewChange={this.onResourceViewChange}
              currentView={currentView}
              resourceView={resourceView}
              resourceIndex={resourceIndex}
              checkInPendingIDs={checkInPendingIDs}
              agentPendingIDs={agentPendingIDs}
              openResources={openResources}
              requestedResources={requestedResources}
              localResources={localResources}
              onRunAgent={this.onRunAgent}
              fairCopyProject={fairCopyProject}
              panelWidth={rightPaneWidth}
              publishingResources={publishingResources}
            ></ResourceBrowser>
          ))}
        {this.renderEditors()}
      </div>
    )
  }

  renderAlertDialog() {
    const { fairCopyProject } = this.props
    const { alertDialogMode, alertOptions, exitOnClose } = this.state

    const onCloseAlert = () => {
      this.setState({
        ...this.state,
        alertDialogMode: 'closed',
        alertOptions: null,
      })
    }

    return (
      <AlertDialog
        alertDialogMode={alertDialogMode}
        alertOptions={alertOptions}
        onCloseAlert={onCloseAlert}
        closeResources={this.closeResources}
        exitOnClose={exitOnClose}
        fairCopyProject={fairCopyProject}
      ></AlertDialog>
    )
  }

  renderDialogs() {
    const {
      abandonedDialogMode,
      abandonedLocalResources,
      editDialogMode,
      searchFilterMode,
      searchFilterOptions,
      moveResourceProps,
      checkInAll,
      checkInResources,
      checkInPendingIDs,
      checkOutMode,
      checkOutStatus,
      checkOutError,
      loginMode,
      checkInMode,
      addImagesMode,
      releaseNotesMode,
      dragInfo,
      draggingElementActive,
      moveResourceMode,
      editTEIDocDialogMode,
      openResources,
      selectedResource,
      localResources,
      resourceViews,
      agentNotifications,
    } = this.state

    const { fairCopyProject, appConfig } = this.props
    const { idMap, ssoURL, serverURL } = fairCopyProject
    const resourceView = resourceViews[resourceViews.currentView]
    const { indexParentID, parentEntry: teiDocEntry } = resourceView

    const selectedDoc = selectedResource
      ? openResources[selectedResource]
      : null
    const resourceEntry = selectedDoc ? selectedDoc.resourceEntry : null

    const {
      alertMessage,
      editSurfaceInfoMode,
      iiifDialogMode,
      textImportDialogMode,
      surfaceInfo,
    } = this.state
    const { popupMenuOptions, popupMenuAnchorEl, popupMenuPlacement } =
      this.state
    const agentNotification = alertMessage === null ? agentNotifications[0] : null

    const onSaveResource = (name, localID, type) => {
      if (resourceEntry) {
        fairCopyProject.updateResource({
          ...resourceEntry,
          name,
          localID,
          type,
        })
      } else {
        fairCopyProject.newResource(name, localID, type, indexParentID)
      }
      this.setState({ ...this.state, editDialogMode: false })
    }

    const onSaveTEIDoc = (name, localID, type) => {
      fairCopyProject.updateResource({ ...teiDocEntry, name, localID, type })
      this.setState({ ...this.state, editTEIDocDialogMode: false })
    }

    const onSaveSurfaceInfo = (surfaceInfo) => {
      const facsDocument = openResources[surfaceInfo.resourceID]
      facsDocument.updateSurfaceInfo(surfaceInfo)
      this.setState({
        ...this.state,
        surfaceInfo: null,
        editSurfaceInfoMode: false,
      })
    }

    const onCreateFromAbandoned = () => {
      // create duplicates of local copies of abandoned resources, then delete
      const resourceIDs = abandonedLocalResources.map((r) => r.id)
      // need to read contents of each in order to create duplicates
      fairCopy.ipcSend('read-resources', resourceIDs, true)
    }

    const onDeleteAbandoned = () => {
      // immediately force-delete local copies of abandoned resources
      const abandonedDocs = abandonedLocalResources.filter(
        (r) => r.type === 'teidoc'
      )
      fairCopyProject.forceDeleteResources(abandonedDocs)
      this.setState((prevState) => ({
        ...prevState,
        abandonedDialogMode: false,
        abandonedLocalResources: [],
      }))
    }

    return (
      <div className='dialog-container'>
        {this.renderAlertDialog()}
        <ImportConsoleDialog
          fairCopyProject={fairCopyProject}
          parentEntry={teiDocEntry}
        ></ImportConsoleDialog>
        {editDialogMode && (
          <EditResourceDialog
            idMap={idMap}
            resourceEntry={resourceEntry}
            parentEntry={teiDocEntry}
            onSave={onSaveResource}
            onClose={() => {
              this.setState({ ...this.state, editDialogMode: false })
            }}
          ></EditResourceDialog>
        )}
        {editTEIDocDialogMode && (
          <EditResourceDialog
            idMap={idMap}
            resourceEntry={teiDocEntry}
            parentEntry={null}
            onSave={onSaveTEIDoc}
            onClose={() => {
              this.setState({ ...this.state, editTEIDocDialogMode: false })
            }}
          ></EditResourceDialog>
        )}
        {iiifDialogMode && (
          <IIIFImportDialog
            fairCopyProject={fairCopyProject}
            teiDocEntry={teiDocEntry}
            onClose={() => {
              this.setState({ ...this.state, iiifDialogMode: false })
            }}
          ></IIIFImportDialog>
        )}
        {textImportDialogMode && (
          <ImportTextsDialog
            fairCopyProject={fairCopyProject}
            parentResourceID={indexParentID}
            onClose={() => {
              this.setState({ ...this.state, textImportDialogMode: false })
            }}
          ></ImportTextsDialog>
        )}
        {addImagesMode && (
          <AddImageDialog
            idMap={idMap}
            facsDocument={selectedDoc}
            onClose={() => {
              this.setState({ ...this.state, addImagesMode: false })
            }}
          ></AddImageDialog>
        )}
        {draggingElementActive && (
          <EditorDraggingElement
            elementID={dragInfo.elementID}
            teiDocument={selectedDoc}
            onAlertMessage={this.onAlertMessage}
            dragTarget={dragInfo.dragTarget}
            startingPoint={dragInfo.startingPoint}
            clientOffset={dragInfo.clientOffset}
            onDraggedAway={() => {}}
            onDrop={() => {
              this.setState({
                ...this.state,
                dragInfo: null,
                draggingElementActive: false,
              })
            }}
          ></EditorDraggingElement>
        )}
        {moveResourceMode && (
          <MoveResourceDialog
            {...moveResourceProps}
            localResources={localResources}
            onClose={() => {
              this.setState({
                ...this.state,
                moveResourceMode: false,
                moveResourceProps: null,
              })
            }}
          ></MoveResourceDialog>
        )}
        {popupMenuAnchorEl && (
          <PopupMenu
            menuOptions={popupMenuOptions}
            anchorEl={popupMenuAnchorEl}
            placement={popupMenuPlacement}
            onClose={this.onClosePopupMenu}
          ></PopupMenu>
        )}
        {releaseNotesMode && (
          <ReleaseNotesDialog
            appConfig={appConfig}
            onClose={() => {
              this.setState({ ...this.state, releaseNotesMode: false })
            }}
          ></ReleaseNotesDialog>
        )}
        {editSurfaceInfoMode && (
          <EditSurfaceInfoDialog
            surfaceInfo={surfaceInfo}
            onSave={onSaveSurfaceInfo}
            onClose={() => {
              this.setState({
                ...this.state,
                editSurfaceInfoMode: false,
                surfaceInfo: null,
              })
            }}
          ></EditSurfaceInfoDialog>
        )}
        {searchFilterMode && (
          <SearchDialog
            searchFilterOptions={searchFilterOptions}
            updateSearchFilter={this.updateSearchFilter}
            onClose={() => {
              this.setState({ ...this.state, searchFilterMode: false })
            }}
          ></SearchDialog>
        )}
        {checkInMode && (
          <CheckInDialog
            fairCopyProject={fairCopyProject}
            checkInResources={checkInResources}
            checkInAll={checkInAll}
            checkInPendingIDs={checkInPendingIDs}
            localResources={localResources}
            onClose={() => {
              this.setState({
                ...this.state,
                checkInMode: false,
                checkInAll: false,
              })
            }}
          ></CheckInDialog>
        )}
        {checkOutMode && (
          <CheckOutDialog
            checkOutStatus={checkOutStatus}
            checkOutError={checkOutError}
            onClose={() => {
              this.setState({
                ...this.state,
                checkOutMode: false,
                checkOutStatus: null,
                checkOutError: null,
              })
            }}
          ></CheckOutDialog>
        )}
        {loginMode && (
          <LoginDialog
            onClose={() => {
              this.setState({ ...this.state, loginMode: false })
            }}
            ssoUrl={ssoURL}
            onLoggedIn={this.onLoggedIn}
          ></LoginDialog>
        )}
        {abandonedDialogMode && (
          <AbandonedResourcesDialog
            abandonedResources={abandonedLocalResources}
            onCreateFromAbandoned={onCreateFromAbandoned}
            onDelete={onDeleteAbandoned}
          ></AbandonedResourcesDialog>
        )}
        <SnackAlert
          key={agentNotification?.id || 'alert'}
          open={alertMessage !== null || !!agentNotification}
          message={agentNotification ? agentNotification.message : alertMessage}
          severity={agentNotification?.severity}
          autoHideDuration={agentNotification?.severity === 'success' ? 6000 : null}
          handleClose={() => {
            if (agentNotification) {
              this.setState((prevState) => ({
                agentNotifications: prevState.agentNotifications.filter((item) => item.id !== agentNotification.id),
              }))
            } else {
              this.setState({ alertMessage: null })
            }
          }}
        ></SnackAlert>
      </div>
    )
  }

  renderProjectSidebar() {
    const { openResources, selectedResource, leftPaneWidth } = this.state
    const { fairCopyProject, onProjectSettings } = this.props

    const onSelectResource = (resourceID) => {
      this.onResourceAction('open', [resourceID])
    }

    const onCloseResource = (resourceID) => {
      this.onResourceAction('close', [resourceID])
    }

    return (
      <ProjectSidebar
        fairCopyProject={fairCopyProject}
        panelWidth={leftPaneWidth}
        openResources={openResources}
        selectedResource={selectedResource}
        onSelectResource={onSelectResource}
        onCloseResource={onCloseResource}
        onEditProjectInfo={onProjectSettings}
      ></ProjectSidebar>
    )
  }

  onKeyDown = (event) => {
    const ctrlDown = event.ctrlKey
    const commandDown = event.metaKey
    const { key } = event

    if (ctrlDown || commandDown) {
      switch (key) {
        case '/':
          {
            const { selectedResource, openResources } = this.state
            const currentResource = selectedResource
              ? openResources[selectedResource]
              : null
            if (currentResource instanceof TEIDocument) {
              const { expandedGutter } = currentResource
              currentResource.setExpandedGutter(!expandedGutter)
              currentResource.refreshView()
            }
          }
          break
        // TODO
        // case ' ':
        //     const activeMenu = 'structure'
        //     this.onOpenElementMenu({ menuGroup: activeMenu, action: 'replace' })
        //     break
        case 's':
          const { selectedResource } = this.state
          if (selectedResource) {
            this.onResourceAction('save', [selectedResource])
          }
          break
        default:
          break
      }
    }
  }

  render() {
    const { appConfig, hidden } = this.props
    const {
      searchEnabled,
      showSearchBar,
      searchScope,
      searchFilterOptions,
      selectedResource,
      openResources,
      searchSelectionIndex,
    } = this.state

    const onDragSplitPane = debounce((leftPaneWidth, rightPaneWidth) => {
      this.setState({ ...this.state, leftPaneWidth, rightPaneWidth })
    }, resizeRefreshRate)

    // TODO fix for search ( selectedResource && isIndexable(openResources[selectedResource].resourceType) )
    const currentResource = selectedResource
      ? openResources[selectedResource]
      : null

    // hide the interface (to suspend state)
    const style = hidden ? { display: 'none' } : {}

    return (
      <div id='MainWindow' style={style}>
        <div onKeyDown={this.onKeyDown}>
          <SplitPaneView
            leftPane={this.renderProjectSidebar()}
            rightPane={this.renderContentPane()}
            onWidth={onDragSplitPane}
          />
          <MainWindowStatusBar
            appConfig={appConfig}
            onSearchResults={this.onSearchResults}
            onSearchFilter={this.onSearchFilter}
            onAlertMessage={this.onAlertMessage}
            currentResource={currentResource}
            searchSelectionIndex={searchSelectionIndex}
            searchFilterOptions={searchFilterOptions}
            searchEnabled={searchEnabled}
            searchScope={searchScope}
            showSearchBar={showSearchBar}
            onUpdateSearchSelection={(searchSelectionIndex) => {
              this.setState({ ...this.state, searchSelectionIndex })
            }}
            onResourceAction={this.onResourceAction}
            onToggleSearch={() => {
              this.toggleSearchScope()
            }}
            onCloseSearch={() => {
              this.closeSearchBar()
            }}
            onQuitAndInstall={() => {
              this.requestExitApp()
            }}
            onDisplayNotes={() => {
              this.setState({ ...this.state, releaseNotesMode: true })
            }}
          ></MainWindowStatusBar>
        </div>
        {this.renderDialogs()}
      </div>
    )
  }
}
