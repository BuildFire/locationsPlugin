/**
 * Which Google Maps key a page loads Maps with, and which address search it runs.
 * Only `googleMapKeyV2` decides:
 * - it has a value: load Maps with it and search with Places API (New);
 * - it is absent (never saved; null counts as absent): load Maps with `googleMapKey` and keep
 *   Google's SearchBox;
 * - it is empty (saved, then cleared): no key, as for an app without one; SearchBox stays.
 */

export const MAPS_PATHS = {
  NEW: 'new',
  LEGACY: 'legacy',
  NONE: 'none',
};

/**
 * @param {Object} [apiKeys] `context.apiKeys`
 * @returns {{key: (string|undefined), path: string}} the key to load Maps with and a `MAPS_PATHS`
 */
export const chooseGoogleMapsKey = (apiKeys) => {
  const keys = apiKeys || {};
  const newKey = keys.googleMapKeyV2;
  if (newKey === undefined || newKey === null) {
    return { key: keys.googleMapKey, path: MAPS_PATHS.LEGACY };
  }
  if (newKey) return { key: newKey, path: MAPS_PATHS.NEW };
  return { key: undefined, path: MAPS_PATHS.NONE };
};

let pageChoice = null;
let pageChoicePromise = null;

/**
 * Reads the keys once and keeps the choice for the life of the page, so its Maps loaders,
 * searches and missing-key message always agree.
 * @returns {Promise<{key: (string|undefined), path: string}>}
 */
export const loadGoogleMapsKey = () => {
  if (!pageChoicePromise) {
    pageChoicePromise = new Promise((resolve) => {
      buildfire.getContext((error, context) => {
        pageChoice = chooseGoogleMapsKey(context && context.apiKeys);
        resolve(pageChoice);
      });
    });
  }
  return pageChoicePromise;
};

/** @returns {?{key: (string|undefined), path: string}} the choice, or null before it is read */
export const getGoogleMapsKey = () => pageChoice;
