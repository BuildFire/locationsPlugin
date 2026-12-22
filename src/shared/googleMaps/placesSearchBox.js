import { injectPacStyles } from './pacStyles';
import { MAPS_PATHS, getGoogleMapsKey } from './key';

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
   */
  constructor(input, options) {
    this.input = input;
    this.mvc = new google.maps.MVCObject();
    this.places = undefined;
    this.predictions = [];
    this.selected = -1;
    this.typed = input.value;
    this.sessionToken = null;
    this.suggestionsRequest = 0;
    this.placesRequest = 0;
    // Set by Escape: suggestions that arrive later are kept but not shown.
    this.dismissed = false;
    // Whether the field was typed in since the page loaded or the last pick or search.
    this.edited = false;
    if (options && options.bounds) this.setBounds(options.bounds);

    injectPacStyles();
    input.classList.add('pac-target-input');
    input.setAttribute('autocomplete', 'off');
    this.container = document.createElement('div');
    this.container.className = window.devicePixelRatio > 1 ? 'pac-container pac-logo hdpi' : 'pac-container pac-logo';
    this.container.style.display = 'none';
    document.body.appendChild(this.container);

    input.addEventListener('input', () => this.onInput());
    input.addEventListener('keydown', (event) => this.onKeyDown(event));
    input.addEventListener('focus', () => this.onFocus());
    input.addEventListener('blur', () => this.onBlur());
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

  /** Fetches suggestions for the typed text, one request per change. */
  onInput() {
    const { value } = this.input;
    this.typed = value;
    this.dismissed = false;
    this.edited = true;
    this.suggestionsRequest += 1;
    if (!value) {
      this.setPredictions([]);
      return;
    }
    if (!this.sessionToken) this.sessionToken = new google.maps.places.AutocompleteSessionToken();
    const request = { input: value, sessionToken: this.sessionToken };
    const bounds = this.getBounds();
    if (bounds) request.locationBias = bounds;
    const requestId = this.suggestionsRequest;
    google.maps.places.AutocompleteSuggestion.fetchAutocompleteSuggestions(request)
      .then(({ suggestions }) => {
        if (requestId !== this.suggestionsRequest) return;
        this.setPredictions(suggestions.map((item) => item.placePrediction).filter(Boolean));
      })
      .catch((error) => {
        console.error(error);
        if (requestId === this.suggestionsRequest) this.setPredictions([]);
      });
  }

  /** Arrows move through the list and back to the typed text, Enter and Tab pick, Escape closes. */
  onKeyDown(event) {
    // Keys that confirm or browse an input method's composition belong to the composition.
    if (event.isComposing) return;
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

  /** Shows the last suggestions again, without a new request. */
  onFocus() {
    this.dismissed = false;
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
    this.edited = false;
    this.suggestionsRequest += 1;
    this.setPredictions([]);
    // The place's first fetchFields carries the session token and ends the session.
    this.sessionToken = null;
    this.publishPlaces(prediction.toPlace().fetchFields({ fields: PLACE_FIELDS })
      .then(({ place }) => [toLegacyPlace(place)]));
  }

  /**
   * Enter with nothing highlighted: searches for the typed text and keeps its first result.
   * As with SearchBox, only text typed since the last pick or search is searched.
   */
  search() {
    const query = this.input.value;
    this.suggestionsRequest += 1;
    this.sessionToken = null;
    this.hide();
    if (!this.edited || !query.trim()) return;
    this.edited = false;
    const request = { textQuery: query, fields: ['id'] };
    const bias = textSearchBias(this.getBounds());
    if (bias) request.locationBias = bias;
    this.publishPlaces(google.maps.places.Place.searchByText(request).then(({ places }) => {
      if (!places || !places.length) return [];
      return places[0].fetchFields({ fields: PLACE_FIELDS })
        .then(({ place }) => [toLegacyPlace(place)]);
    }));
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

  /** Shows the list under the field, as wide as the field inside its borders, on whole pixels. */
  show() {
    const { input, container } = this;
    const rect = input.getBoundingClientRect();
    const style = window.getComputedStyle(input);
    const borders = parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
    const width = input.offsetWidth - borders;
    container.style.width = `${width}px`;
    container.style.position = 'absolute';
    container.style.left = `${Math.round(rect.left + window.pageXOffset)}px`;
    container.style.top = `${Math.round(rect.bottom + window.pageYOffset)}px`;
    container.style.display = '';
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
 * @returns {PlacesSearchBox|google.maps.places.SearchBox}
 */
export const createSearchBox = (input, options) => {
  const choice = getGoogleMapsKey();
  if (choice && choice.path === MAPS_PATHS.NEW) return new PlacesSearchBox(input, options);
  return new google.maps.places.SearchBox(input, options);
};
