import { injectPacStyles } from './pacStyles';
import { MAPS_PATHS, getGoogleMapsKey } from './key';
import { getSearchLanguage } from './language';

/** Place fields read after a pick, the same ones the plugin reads from SearchBox's places. */
const PLACE_FIELDS = ['location', 'viewport', 'formattedAddress'];

const KEYS = {
  TAB: 9,
  ENTER: 13,
  ESCAPE: 27,
  UP: 38,
  DOWN: 40,
};

/**
 * Gives a place the shape the plugin reads from `SearchBox.getPlaces()`.
 * @param {google.maps.places.Place} place
 * @returns {{geometry: (Object|undefined), formatted_address: string}}
 */
const toLegacyPlace = (place) => ({
  geometry: place.location ? { location: place.location, viewport: place.viewport } : undefined,
  formatted_address: place.formattedAddress,
});

/** The largest circle Places API (New) accepts as a bias, in metres. */
const MAX_BIAS_RADIUS = 50000;

/**
 * @param {google.maps.LatLng} a
 * @param {google.maps.LatLng} b
 * @returns {number} the distance between two points, in metres
 */
const distance = (a, b) => {
  const rad = Math.PI / 180;
  const halfLat = ((b.lat() - a.lat()) * rad) / 2;
  const halfLng = ((b.lng() - a.lng()) * rad) / 2;
  const h = Math.sin(halfLat) ** 2
    + Math.cos(a.lat() * rad) * Math.cos(b.lat() * rad) * Math.sin(halfLng) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
};

/**
 * The search area as a text-search bias: a circle around its centre that reaches its corners,
 * at most 50 km. Text search follows a rectangle only loosely (a chain's name can come back from
 * the user's own country) and refuses one wider than 180° of longitude; an area that wide, a
 * zoomed-out map, gets no bias.
 * @param {google.maps.LatLngBounds|google.maps.LatLngBoundsLiteral} [bounds]
 * @returns {google.maps.CircleLiteral|undefined}
 */
const textSearchBias = (bounds) => {
  if (!bounds) return undefined;
  const area = typeof bounds.toSpan === 'function' ? bounds : new google.maps.LatLngBounds(bounds);
  if (area.toSpan().lng() > 180) return undefined;
  const center = area.getCenter();
  return { center, radius: Math.min(distance(center, area.getNorthEast()), MAX_BIAS_RADIUS) };
};

/**
 * Writes a suggestion's text into an element and wraps the parts matching the typed text in
 * `.pac-matched`. Offsets count Unicode characters.
 * @param {HTMLElement} element
 * @param {google.maps.places.FormattableText} formattable
 */
const appendMatchedText = (element, formattable) => {
  const chars = Array.from(formattable.text || '');
  const ranges = (formattable.matches || []).slice()
    .sort((a, b) => (a.startOffset || 0) - (b.startOffset || 0));
  let at = 0;
  ranges.forEach((range) => {
    const start = range.startOffset || 0;
    const end = Math.min(range.endOffset || 0, chars.length);
    if (start < at || end <= start) return;
    if (start > at) element.appendChild(document.createTextNode(chars.slice(at, start).join('')));
    const matched = document.createElement('span');
    matched.className = 'pac-matched';
    matched.textContent = chars.slice(start, end).join('');
    element.appendChild(matched);
    at = end;
  });
  if (at < chars.length) element.appendChild(document.createTextNode(chars.slice(at).join('')));
};

/** What search boxes on one field share: a session token and the current event's requests. */
const sharedByField = new WeakMap();

const sharedOf = (input) => {
  if (!sharedByField.has(input)) sharedByField.set(input, { sessionToken: null, requests: {} });
  return sharedByField.get(input);
};

/**
 * Sends a request once for all the search boxes on a field. A page can attach several to the same
 * field; they handle each event one after another, and the first one's request serves the rest.
 * @param {HTMLInputElement} input
 * @param {string} name what is requested
 * @param {function(): Promise} send
 * @returns {Promise}
 */
const requestOnce = (input, name, send) => {
  const { requests } = sharedOf(input);
  if (!requests[name]) {
    requests[name] = send();
    setTimeout(() => { delete requests[name]; }, 0);
  }
  return requests[name];
};

/**
 * Address search on Places API (New) that stands in for `google.maps.places.SearchBox`:
 * same events and methods, Google's dropdown markup and classes, and the same keyboard and mouse.
 * The list is a `.pac-container` created at attach and appended to `document.body`.
 * Google does not offer query predictions here, so the list only holds places.
 */
export class PlacesSearchBox {
  /**
   * @param {HTMLInputElement} input the page's own search field
   * @param {{bounds: google.maps.LatLngBounds}} [options] SearchBox options: only `bounds` applies
   * @param {{followField: boolean}} [extras] `followField` is for a field that also changes without
   * typing. Focus then suggests places for a text the page filled in, Enter searches for it, and
   * the list follows the field when the window changes size, as with SearchBox.
   */
  constructor(input, options, extras) {
    this.input = input;
    this.followField = !!(extras && extras.followField);
    this.mvc = new google.maps.MVCObject();
    this.places = undefined;
    this.predictions = [];
    this.selected = -1;
    this.typed = input.value;
    // What the suggestions answer (see `suggestionsKey`), and the text of the last pick.
    this.suggestedFor = null;
    this.picked = '';
    this.suggestionsRequest = 0;
    this.placesRequest = 0;
    // Set by Escape: suggestions that arrive later are kept but not shown.
    this.dismissed = false;
    // Whether Enter has a text to search for: one typed since the last pick or search.
    this.edited = false;
    if (options && options.bounds) this.setBounds(options.bounds);

    const { placeholder, rtl } = getSearchLanguage();
    injectPacStyles(rtl);
    input.classList.add('pac-target-input');
    input.setAttribute('autocomplete', 'off');
    if (!input.hasAttribute('placeholder')) input.setAttribute('placeholder', placeholder);
    this.container = document.createElement('div');
    this.container.className = window.devicePixelRatio > 1 ? 'pac-container pac-logo hdpi' : 'pac-container pac-logo';
    this.container.style.display = 'none';
    document.body.appendChild(this.container);

    input.addEventListener('input', () => this.onInput());
    input.addEventListener('keydown', (event) => this.onKeyDown(event));
    input.addEventListener('focus', () => this.onFocus());
    input.addEventListener('blur', () => this.onBlur());
    if (this.followField) window.addEventListener('resize', () => this.position());
  }

  /**
   * @param {string} eventName `places_changed`
   * @param {Function} handler
   * @returns {google.maps.MapsEventListener}
   */
  addListener(eventName, handler) {
    return google.maps.event.addListener(this, eventName, handler);
  }

  /** Binds a property as `google.maps.MVCObject` does: `bindTo('bounds', map)` follows the map. */
  bindTo(key, target, targetKey, noNotify) {
    this.mvc.bindTo(key, target, targetKey, noNotify);
  }

  /** @returns {google.maps.LatLngBounds|undefined} the area results are biased to */
  getBounds() {
    return this.mvc.get('bounds');
  }

  /** @param {google.maps.LatLngBounds} bounds the area to bias results to */
  setBounds(bounds) {
    this.mvc.set('bounds', bounds);
  }

  /** @returns {Array<Object>|undefined} places of the last pick or search, in SearchBox's shape */
  getPlaces() {
    return this.places;
  }

  /** Typing asks for suggestions, and lets them show again after Escape. */
  onInput() {
    this.dismissed = false;
    this.suggest();
  }

  /** @returns {string} what suggestions depend on: a text and the area they are biased to */
  suggestionsKey(text) {
    return `${text} ${this.getBounds()}`;
  }

  /** Fetches suggestions for the field's text, one request per change. */
  suggest() {
    const { value } = this.input;
    const key = this.suggestionsKey(value);
    this.typed = value;
    this.edited = true;
    this.suggestionsRequest += 1;
    if (!value) {
      this.suggestedFor = key;
      this.setPredictions([]);
      return;
    }
    const requestId = this.suggestionsRequest;
    requestOnce(this.input, `suggestions ${key}`, () => this.fetchSuggestions(value))
      .then(({ suggestions }) => {
        if (requestId !== this.suggestionsRequest) return;
        this.suggestedFor = key;
        this.setPredictions(suggestions.map((item) => item.placePrediction).filter(Boolean));
      })
      .catch((error) => {
        console.error(error);
        if (requestId !== this.suggestionsRequest) return;
        this.suggestedFor = null;
        this.setPredictions([]);
      });
  }

  /**
   * @param {string} text
   * @returns {Promise<{suggestions: Array<google.maps.places.AutocompleteSuggestion>}>}
   */
  fetchSuggestions(text) {
    const shared = sharedOf(this.input);
    if (!shared.sessionToken) {
      shared.sessionToken = new google.maps.places.AutocompleteSessionToken();
    }
    const request = { input: text, sessionToken: shared.sessionToken };
    const bounds = this.getBounds();
    if (bounds) request.locationBias = bounds;
    return google.maps.places.AutocompleteSuggestion.fetchAutocompleteSuggestions(request);
  }

  /** Arrows move through the list and back to the typed text, Enter and Tab pick, Escape closes. */
  onKeyDown(event) {
    // Keys that confirm or browse an input method's composition belong to the composition. With
    // `followField` only their key code (229) tells: a phone's keyboard can send a real Enter while
    // the last word is still being composed.
    if (event.isComposing && !this.followField) return;
    const open = this.isOpen();
    switch (event.keyCode) {
      case KEYS.DOWN:
      case KEYS.UP: {
        event.preventDefault();
        const count = this.predictions.length;
        if (!count) return;
        if (!open) {
          this.dismissed = false;
          this.show();
        }
        // Positions run from -1 (the typed text) to count - 1, and wrap around.
        const step = event.keyCode === KEYS.DOWN ? 1 : -1;
        this.select(((this.selected + 1 + step + count + 1) % (count + 1)) - 1);
        break;
      }
      case KEYS.ENTER:
        if (open && this.selected >= 0) this.pick(this.selected);
        else this.search();
        break;
      case KEYS.TAB:
        if (open && this.selected >= 0) this.pick(this.selected);
        break;
      case KEYS.ESCAPE:
        // Suggestions still on their way stay hidden too, until the text changes,
        // an arrow opens the list or the field gets focus again.
        this.dismissed = true;
        if (!open) return;
        if (this.selected >= 0) this.select(-1);
        this.hide();
        break;
      default:
    }
  }

  /**
   * Shows the last suggestions again. With `followField`, any text but the last pick can also be
   * searched with Enter, and gets new suggestions if the last ones were for another text or area.
   */
  onFocus() {
    this.dismissed = false;
    if (this.followField) {
      const { value } = this.input;
      this.edited = value !== this.picked;
      if (!this.edited) return;
      this.typed = value;
      if (this.suggestionsKey(value) !== this.suggestedFor) this.suggest();
    }
    if (this.predictions.length) this.show();
  }

  /** Leaving the field picks the highlighted suggestion, as SearchBox does, or closes the list. */
  onBlur() {
    if (this.isOpen() && this.selected >= 0) this.pick(this.selected);
    else this.hide();
  }

  /**
   * Replaces the list, and shows it while the field has focus, there is something to show and
   * Escape hasn't dismissed it.
   */
  setPredictions(predictions) {
    this.predictions = predictions;
    this.selected = -1;
    this.container.textContent = '';
    predictions.forEach((prediction, index) => {
      this.container.appendChild(this.renderItem(prediction, index));
    });
    if (predictions.length && document.activeElement === this.input && !this.dismissed) this.show();
    else this.hide();
  }

  /** @returns {HTMLElement} a `.pac-item` as Google renders it: icon, main text, secondary text */
  renderItem(prediction, index) {
    const item = document.createElement('div');
    item.className = 'pac-item';
    const icon = document.createElement('span');
    icon.className = 'pac-icon pac-icon-marker';
    const query = document.createElement('span');
    query.className = 'pac-item-query';
    appendMatchedText(query, prediction.mainText || prediction.text);
    const secondary = document.createElement('span');
    secondary.textContent = prediction.mainText && prediction.secondaryText ? prediction.secondaryText.text : '';
    item.appendChild(icon);
    item.appendChild(query);
    item.appendChild(secondary);
    item.addEventListener('mousedown', () => this.pick(index));
    return item;
  }

  /** Highlights a suggestion and shows its text in the field; -1 brings back the typed text. */
  select(index) {
    const items = this.container.children;
    if (items[this.selected]) items[this.selected].classList.remove('pac-item-selected');
    this.selected = index;
    if (index >= 0) {
      items[index].classList.add('pac-item-selected');
      this.input.value = this.predictions[index].text.text;
    } else {
      this.input.value = this.typed;
    }
  }

  /** Picks a suggestion: fills the field, empties the list and fetches the place. */
  pick(index) {
    const prediction = this.predictions[index];
    if (!prediction) return;
    this.input.value = prediction.text.text;
    this.picked = this.input.value;
    this.edited = false;
    this.suggestionsRequest += 1;
    this.suggestedFor = null;
    this.setPredictions([]);
    // The place's first fetchFields carries the session token and ends the session.
    sharedOf(this.input).sessionToken = null;
    const send = () => prediction.toPlace().fetchFields({ fields: PLACE_FIELDS })
      .then(({ place }) => [toLegacyPlace(place)]);
    this.publishPlaces(requestOnce(this.input, `place ${prediction.placeId}`, send));
  }

  /**
   * Enter with nothing highlighted: searches for the typed text and keeps its first result.
   * As with SearchBox, only text typed since the last pick or search is searched. With
   * `followField`, if the page has changed the text since then, the typed text comes back instead.
   */
  search() {
    const query = this.input.value;
    this.suggestionsRequest += 1;
    sharedOf(this.input).sessionToken = null;
    this.hide();
    if (this.followField && this.edited && query !== this.typed) {
      this.input.value = this.typed;
      this.edited = false;
      return;
    }
    if (!this.edited || !query.trim()) return;
    this.edited = false;
    const request = { textQuery: query, fields: ['id'] };
    const bias = textSearchBias(this.getBounds());
    if (bias) request.locationBias = bias;
    const send = () => google.maps.places.Place.searchByText(request).then(({ places }) => {
      if (!places || !places.length) return [];
      return places[0].fetchFields({ fields: PLACE_FIELDS })
        .then(({ place }) => [toLegacyPlace(place)]);
    });
    this.publishPlaces(requestOnce(this.input, `search ${query}`, send));
  }

  /**
   * Fires `places_changed` with the places of the latest pick or search. A failed request is
   * logged and fires it with no places, as SearchBox does when Google refuses its text search.
   * @param {Promise<Array<Object>>} placesPromise
   */
  publishPlaces(placesPromise) {
    this.placesRequest += 1;
    const requestId = this.placesRequest;
    const publish = (places) => {
      if (requestId !== this.placesRequest) return;
      this.places = places;
      google.maps.event.trigger(this, 'places_changed');
    };
    placesPromise.then(publish, (error) => {
      console.error(error);
      publish([]);
    });
  }

  /** @returns {boolean} whether the list is showing */
  isOpen() {
    return this.container.style.display !== 'none';
  }

  /** Shows the list under the field. */
  show() {
    this.position();
    this.container.style.display = '';
  }

  /**
   * Places the list under the field, as wide as the field inside its borders, on whole pixels.
   * The list sits on the page, or in the body where the body is positioned, as in the widget: it
   * then scrolls with the body's content.
   */
  position() {
    const { input, container } = this;
    const { body } = document;
    let scrollLeft = window.pageXOffset;
    let scrollTop = window.pageYOffset;
    if (window.getComputedStyle(body).position !== 'static') {
      const bodyRect = body.getBoundingClientRect();
      scrollLeft = body.scrollLeft - bodyRect.left;
      scrollTop = body.scrollTop - bodyRect.top;
    }
    const rect = input.getBoundingClientRect();
    const style = window.getComputedStyle(input);
    const borders = parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
    const width = input.offsetWidth - borders;
    container.style.width = `${width}px`;
    container.style.position = 'absolute';
    container.style.left = `${Math.round(rect.left + scrollLeft)}px`;
    container.style.top = `${Math.round(rect.bottom + scrollTop)}px`;
  }

  /** Hides the list and drops the highlight; the suggestions stay for the next focus. */
  hide() {
    const items = this.container.children;
    if (items[this.selected]) items[this.selected].classList.remove('pac-item-selected');
    this.selected = -1;
    this.container.style.display = 'none';
  }
}

/**
 * Creates the page's address search for the key chosen when the page booted:
 * this file's `PlacesSearchBox` on the new key, Google's `SearchBox` otherwise.
 * @param {HTMLInputElement} input
 * @param {Object} [options] SearchBox options
 * @param {{followField: boolean}} [extras] extras for `PlacesSearchBox`; Google's needs none
 * @returns {PlacesSearchBox|google.maps.places.SearchBox}
 */
export const createSearchBox = (input, options, extras) => {
  const choice = getGoogleMapsKey();
  if (choice && choice.path === MAPS_PATHS.NEW) return new PlacesSearchBox(input, options, extras);
  return new google.maps.places.SearchBox(input, options);
};
