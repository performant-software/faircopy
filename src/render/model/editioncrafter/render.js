import { buildSquareFragment, buildPolygonSvg } from "./svg"
import { domToHTML5, convertToHTML } from "./convert"
import { manifestTemplate, canvasTemplate, annotationPageTemplate, annotationTemplate } from "./iiif-templates"

// Profile ID for EditionCrafter text partials
const textPartialResourceProfileID = 'https://github.com/cu-mkp/editioncrafter-project/text-partial-resource.md'

const manifestTemplateJSON = manifestTemplate()
const canvasTemplateJSON = canvasTemplate()
const annotationTemplateJSON = annotationTemplate()
const annotationPageTemplateJSON = annotationPageTemplate()

function scrubTree( el, direction ) {
    let nextEl = direction === 'prev' ? el.previousSibling : el.nextSibling
    while( nextEl ) {
        const nextNextEl = direction === 'prev' ? nextEl.previousSibling : nextEl.nextSibling
        nextEl.parentNode.removeChild(nextEl)
        nextEl = nextNextEl
    }
    if( el.parentNode ) {
        scrubTree( el.parentNode, direction )
    }
}

function generateTextPartial( surfaceID, teiDocumentID, textEl, resourceType ) {
    const partialTextEl = textEl.cloneNode(true)
    const facsElement = resourceType === 'sourceDoc' ? 'surface' : 'pb'
    const facsEls = partialTextEl.getElementsByTagName(facsElement)

    if( facsElement === 'pb' ) {
        return extractPb( facsEls, partialTextEl, surfaceID, teiDocumentID )
    } else if( facsElement === 'surface' ) {
        return extractSurface( facsEls, surfaceID, teiDocumentID )
    }

    return null
}

function extractPb(pbEls, partialTextEl, surfaceID, teiDocumentID) {
    for( let i=0; i < pbEls.length; i++ ) {
        const pbEl = pbEls[i]
        const pbSurfaceID = pbEl.getAttribute('facs')

        if ( pbSurfaceID && matchID( pbSurfaceID, surfaceID, teiDocumentID ) ) {
            const nextPbEl = pbEls[i+1]
            scrubTree( pbEl, 'prev' )
            if( nextPbEl ) {
                scrubTree( nextPbEl, 'next' )
                nextPbEl.parentNode.removeChild(nextPbEl)
            }
            return partialTextEl.outerHTML
        }
    }
    return null
}

function extractSurface(surfaceEls, surfaceID, teiDocumentID) {
    for( let i=0; i < surfaceEls.length; i++ ) {
        const surfaceEl = surfaceEls[i]
        const surfaceElID = surfaceEl.getAttribute('facs')

        if ( surfaceElID && matchID( surfaceElID, surfaceID, teiDocumentID ) ) {
            return surfaceEl.outerHTML
        }
    }
    return null
}

function matchID( facsURL, surfaceID, teiDocumentID ) {
    const idParts = facsURL.split('#')
    return ( idParts.length > 1 && idParts[1] === surfaceID && (idParts[0] === '' || idParts[0] === teiDocumentID) )
}

// Split resources are named `<base>-part-NN` (two or more digits). The base can
// itself end in a number, e.g. `transcription-2-part-01` belongs to `transcription-2`.
// Kept in step with partialLayerIDs in faircopy-cloud-2's publishing code.
const PART_ID = /^(.+)-part-(\d{2,})$/

// Maps text and sourceDoc xml:ids to the EditionCrafter layer their page partials
// are shown under. Resources of the same type named `<base>-part-NN` share the
// `<base>` layer. A group stays unmerged when its parts are not numbered 1 to N
// without gaps, when its base is already an ID in the document or another group's
// base, or when two of its resources cover the same page.
export function partialLayerIDs( textEls, sourceDocEls ) {
    const elements = [
        ...Array.from(textEls).map( el => ({ el, type: 'text' }) ),
        ...Array.from(sourceDocEls).map( el => ({ el, type: 'sourceDoc' }) )
    ]
    const ids = new Set( elements.map( ({ el }) => el.getAttribute('xml:id') ) )

    const groups = new Map()
    for( const { el, type } of elements ) {
        const match = el.getAttribute('xml:id')?.match(PART_ID)
        if( !match ) continue
        const key = `${type}:${match[1]}`
        if( !groups.has(key) ) groups.set(key, { base: match[1], type, members: [] })
        groups.get(key).members.push(el)
    }

    const merged = [...groups.values()].filter( g => g.members.length > 1 )
    const layers = new Map()
    for( const { base, type, members } of merged ) {
        const numbers = members
            .map( el => Number(el.getAttribute('xml:id').match(PART_ID)[2]) )
            .sort( (a, b) => a - b )
        if( numbers.some( (n, i) => n !== i + 1 ) ) continue
        if( ids.has(base) || merged.filter( g => g.base === base ).length > 1 ) continue

        const pageTag = type === 'sourceDoc' ? 'surface' : 'pb'
        const seen = new Set()
        let overlap = false
        for( const el of members ) {
            const pages = new Set(
                Array.from(el.getElementsByTagName(pageTag))
                    .map( page => page.getAttribute('facs')?.split('#')[1] )
                    .filter( page => !!page )
            )
            for( const page of pages ) {
                if( seen.has(page) ) overlap = true
                seen.add(page)
            }
        }
        if( overlap ) continue

        for( const el of members ) layers.set(el.getAttribute('xml:id'), base)
    }
    return layers
}

function generateTextPartials( surfaceID, teiDocumentID, textEls, resourceType, layers ) {
    const xmls = {}
    for( const textEl of textEls ) {
        const localID = textEl.getAttribute('xml:id')
        const xml = generateTextPartial( surfaceID, teiDocumentID, textEl, resourceType )
        if( xml ) xmls[layers.get(localID) ?? localID] = xml
    }
    return xmls
}

function generateWebPartials( xmls ) {
    const htmls = {}
    for( const id of Object.keys(xmls) ) {
        const xml = xmls[id]
        htmls[id] = convertToHTML( xml )
    }
    return htmls
}

function renderTextAnnotation( annotationPageID, canvasID, textURL, annoID, format) {
    const annotation = JSON.parse(annotationTemplateJSON)
    annotation.id = `${annotationPageID}/annotation/${annoID}`
    annotation.motivation = "supplementing"
    annotation.target = canvasID
    annotation.body.id = textURL
    annotation.body.type = "TextPartial"
    annotation.body.profile = textPartialResourceProfileID
    annotation.body.format = format
    return annotation
}

function renderTextAnnotationPage( baseURI, canvasID, surface, apIndex ) {
    const { id: surfaceID, xmls, htmls } = surface
    if( Object.keys(xmls).length === 0 && Object.keys(htmls).length === 0 ) return null
    const annotationPageID = `${canvasID}/annotationPage/${apIndex}`
    const annotationPage = JSON.parse(annotationPageTemplateJSON)
    annotationPage.id = annotationPageID
    let i = 0
    for( const localID of Object.keys(xmls) ) {
        const xmlURL = `${baseURI}/tei/${localID}/${surfaceID}.xml`
        const annotation = renderTextAnnotation( annotationPageID, canvasID, xmlURL, i++, "text/xml" )
        annotationPage.items.push(annotation)
    }
    for( const localID of Object.keys(htmls) ) {
        const htmlURL = `${baseURI}/html/${localID}/${surfaceID}.html`
        const annotation = renderTextAnnotation( annotationPageID, canvasID, htmlURL, i++, "text/html" )
        annotationPage.items.push(annotation)
    }
    return annotationPage
}

// Builds a painting annotation for the `items` array
function buildItemAnnotation (canvas, surface, thumbnailWidth, thumbnailHeight) {
    const annotation = JSON.parse(annotationTemplateJSON)
    const { imageURL, width, height } = surface

    annotation.id = `${canvas.items[0].id}/annotation/0`
    annotation.motivation = 'painting'
    annotation.target = canvas.id
    annotation.body.id = imageURL
    annotation.body.type = "Image"
    annotation.body.format = "image/jpeg"
    annotation.body.height = height
    annotation.body.width = width
    annotation.body.service = [{
        id: imageURL,
        type: "ImageService2",
        profile: "http://iiif.io/api/image/2/level2.json",
    }]
    annotation.body.thumbnail = [{
        id: `${imageURL}/full/${thumbnailWidth},${thumbnailHeight}/0/default.jpg`,
        format: "image/jpeg",
        type: "ImageService2",
        profile: "http://iiif.io/api/image/2/level2.json",
    }]

    return annotation
}

// Builds a tagging annotation for the `annotations` array
function buildTagAnnotations (surface) {
    const { zones } = surface;

    return zones.map(zone => {
        const annotation = JSON.parse(annotationTemplateJSON)

        annotation.id = `#${zone.id}`
        annotation.motivation = 'tagging'
        annotation.body = [{
            type: 'TextualBody',
            purpose: 'tagging',
            format: 'text/html',
            // Fill value with the first HTML string in the surface
            value: surface.htmls[Object.keys(surface.htmls)[0]]
        }]

        if (zone.points) {
            const svg = buildPolygonSvg(zone.points)
            annotation.target = {
                selector: [{
                    type: 'SvgSelector',
                    value: svg
                }]
            }
        } else if (zone.ulx && zone.uly && zone.lrx && zone.lry) {
            const fragment = buildSquareFragment(zone.ulx, zone.uly, zone.lrx, zone.lry)
            annotation.target = {
                selector: [{
                    conformsTo: 'http://www.w3.org/TR/media-frags/',
                    type: 'FragmentSelector',
                    value: fragment
                }]
            }
        } else {
            console.log('Missing one or more position properties for ', annotation.id)
        }

        return annotation
    })
}

function renderManifest( manifestLabel, baseURI, surfaces, thumbnailWidth, thumbnailHeight) {
    const manifest = JSON.parse(manifestTemplateJSON)
    manifest.id = `${baseURI}/iiif/manifest.json`
    manifest.label = { en: [manifestLabel] }

    for( const surface of Object.values(surfaces) ) {
        const { id, label, width, height } = surface

        const canvas = JSON.parse(canvasTemplateJSON)
        canvas.id = `${baseURI}/iiif/canvas/${id}`
        canvas.height = height
        canvas.width = width
        canvas.label = { "none": [ label ] }
        canvas.items[0].id = `${canvas.id}/annotationpage/0`

        const itemAnnotation = buildItemAnnotation(canvas, surface, thumbnailWidth, thumbnailHeight)

        canvas.items[0].items.push(itemAnnotation)

        canvas.annotations = buildTagAnnotations(surface)
        const annotationPage = renderTextAnnotationPage(baseURI, canvas.id, surface, 1)
        if( annotationPage ) canvas.annotations.push(annotationPage)
        manifest.items.push( canvas )
    }

    const manifestJSON = JSON.stringify(manifest, null, '\t')
    return manifestJSON
}

function parseSurfaces(doc, teiDocumentID, layers) {
    // gather resource elements
    const facsEl = doc.getElementsByTagName('facsimile')[0]
    if( !facsEl ) return null

    const textEls = doc.getElementsByTagName('text')
    const sourceDocEls = doc.getElementsByTagName('sourceDoc')
    const surfaceEls = facsEl.getElementsByTagName('surface')
    if( !surfaceEls || surfaceEls.length === 0 ) return null   

    // parse invididual surfaces and partials
    const surfaces = {}
    for( const surfaceEl of surfaceEls ) {
        const id = surfaceEl.getAttribute('xml:id')
        const labelEl = surfaceEl.getElementsByTagName('label')[0]
        const label = labelEl.textContent
        const graphicEl = surfaceEl.getElementsByTagName('graphic')[0]
        const imageURL = graphicEl.getAttribute('url')
        const width = parseInt(surfaceEl.getAttribute('lrx'))
        const height = parseInt(surfaceEl.getAttribute('lry'))
        const surface = { id, label, imageURL, width, height }
        const textXMLs = generateTextPartials(id, teiDocumentID, textEls, 'text', layers)
        const sourceDocXMLs = generateTextPartials(id, teiDocumentID, sourceDocEls, 'sourceDoc', layers)
        surface.xmls = { ...textXMLs, ...sourceDocXMLs }
        surface.htmls = generateWebPartials(surface.xmls)

        const zoneEls = surfaceEl.getElementsByTagName('zone')
        if (zoneEls.length > 0) {
            surface.zones = []

            for (const zoneEl of zoneEls) {
                surface.zones.push({
                    id: zoneEl.getAttribute('xml:id'),
                    ulx: zoneEl.getAttribute('ulx'),
                    uly: zoneEl.getAttribute('uly'),
                    lrx: zoneEl.getAttribute('lrx'),
                    lry: zoneEl.getAttribute('lry'),
                    points: zoneEl.getAttribute('points')
                })
            }
        } else {
            surface.zones = []
        }

        surfaces[id] = surface
    }

    return surfaces
}

function renderResources( doc, htmlDoc ) {
    const resourceTypes = [ 'text', 'sourceDoc' ]
    const resources = {}

    for( const resourceType of resourceTypes ) {
        const resourceEls = doc.getElementsByTagName(resourceType)
        const resourceHTMLEls = htmlDoc.getElementsByTagName(`tei-${resourceType}`)

        for( const resourceEl of resourceEls ) {
            const resourceID = resourceEl.getAttribute('xml:id')
            if( !resources[resourceID] ) resources[resourceID] = {}
            resources[resourceID].xml = resourceEl.outerHTML
        }

        for( const resourceHTMLEl of resourceHTMLEls ) {
            const resourceID = resourceHTMLEl.getAttribute('xml:id')
            if( !resources[resourceID] ) resources[resourceID] = {}
            resources[resourceID].html = resourceHTMLEl.outerHTML
        }
    }

    return resources
}

export function renderTEIDocument(xml, options) {
    const { baseURL, teiDocumentID, thumbnailWidth, thumbnailHeight } = options

    // render complete HTML
    const xmlDoc = new DOMParser().parseFromString(xml,"text/xml")
    const htmlDoc = domToHTML5(xmlDoc.documentElement)

    // render resources
    const resources = renderResources( xmlDoc, htmlDoc )

    // render manifest and partials
    const layers = partialLayerIDs( xmlDoc.getElementsByTagName('text'), xmlDoc.getElementsByTagName('sourceDoc') )
    const surfaces = parseSurfaces(xmlDoc, teiDocumentID, layers)
    const documentURL = `${baseURL}/${teiDocumentID}`
    const validModes = surfaces ? [ 'reading', 'documentary' ] : [ 'reading' ]

    const manifest = surfaces ? renderManifest( teiDocumentID, documentURL, surfaces, thumbnailWidth, thumbnailHeight ) : null
    const html = htmlDoc.outerHTML

    return {
        id: teiDocumentID,
        xml,
        html,
        manifest,
        resources,
        layers: Object.fromEntries(layers),
        validModes,
        surfaces
    }
}