/**
 * Graph route hash helpers: the search and hash query of a graph route, its graph path, and one hash param update.
 * Re-exported from LayoutRouter.js.
 * @module symbiote-ui/layout/LayoutRouter/graph-hash
 */

/**
 * Generic search parameters builder
 */
export function getGraphSearchString(locationObj = typeof window !== 'undefined' ? window.location : {}) {
  if (!locationObj || !locationObj.hash) return ''
  const params = new URLSearchParams(locationObj.search || '')
  const hashQuery = locationObj.hash.includes('?') ? locationObj.hash.split('?')[1] : ''
  const hashParams = new URLSearchParams(hashQuery)
  for (let [key, value] of hashParams) {
    params.set(key, value)
  }
  return params.toString()
}

export function getGraphUrlParams(locationObj = typeof window !== 'undefined' ? window.location : {}) {
  return new URLSearchParams(getGraphSearchString(locationObj))
}

/**
 * Reads the graph path and query of a graph route hash such as `#graph/src/ui?focus=a.js`.
 * A hash of another route (for example `#follow?project=p1` with the default prefix) has no graph path.
 * @param {string} [hash]
 * @param {string} [prefix] - route segment that owns the graph path
 */
export function parseGraphHash(hash = typeof window !== 'undefined' ? window.location.hash : '', prefix = 'graph') {
  if (!hash) return { path: '', params: new URLSearchParams() }
  const [hashBase, queryStr] = hash.replace('#', '').split('?')
  const hashParams = hashBase.split('/')
  const ownsPath = hashParams[0] === prefix
  return {
    path: ownsPath ? hashParams.slice(1).join('/') : '',
    params: new URLSearchParams(queryStr || ''),
  }
}

export function updateHashParam(key, value, locationObj = typeof window !== 'undefined' ? window.location : {}, historyObj = typeof history !== 'undefined' ? history : {}) {
  if (!locationObj || !locationObj.hash) return
  const [basePath, queryStr] = locationObj.hash.split('?')
  const params = new URLSearchParams(queryStr || '')
  if (value === null || value === undefined) {
    params.delete(key)
  } else {
    params.set(key, value)
  }
  const newQuery = params.toString()
  const newHash = newQuery ? `${basePath}?${newQuery}` : basePath
  if (locationObj.hash === newHash) return
  if (historyObj && typeof historyObj.replaceState === 'function') {
    historyObj.replaceState(null, '', newHash)
  }
}
