/**
 * What Google's SearchBox takes from the user's language: the placeholder of a field that has none
 * of its own, and the side its list reads from. The plugin doesn't tell Maps a language, so Google
 * goes by the first one the browser asks for.
 */

/** Google's placeholder in every language it has one for. `-419` is the Americas. */
const PLACEHOLDERS = {
  en: 'Enter a query',
  af: "Voer 'n navraag in",
  am: 'መጠይቅ አስገባ',
  ar: 'أدخل طلب بحث',
  az: 'Sorğu daxil edin',
  be: 'Увядзіце запыт',
  bg: 'Въведете заявка',
  bn: 'আপনার প্রশ্ন লিখুন',
  bs: 'Unesite pitanje',
  ca: 'Introduïu una consulta',
  cs: 'Zadejte vyhledávací dotaz',
  da: 'Angiv en forespørgsel',
  de: 'Suchanfrage eingeben',
  el: 'Πληκτρολογήστε ένα ερώτημα',
  es: 'Escribe tu consulta',
  'es-419': 'Escribe una consulta.',
  et: 'Sisestage päring',
  eu: 'Sartu kontsulta',
  fa: 'وارد کردن پرسش',
  fi: 'Kirjoita kysely',
  fil: 'Maglagay ng isang query',
  fr: 'Saisissez une requête',
  'fr-CA': 'Entrez une requête',
  gl: 'Escribe unha consulta',
  gu: 'એક ક્વેરી દાખલ કરો',
  he: 'הזנת שאילתה',
  hi: 'क्वेरी दर्ज करें',
  hr: 'Unesite upit',
  hu: 'Adjon meg egy lekérdezést',
  hy: 'Մուտքագրեք հարցումը',
  id: 'Masukkan kueri',
  is: 'Sláðu inn fyrirspurn',
  it: 'Inserisci una query',
  ja: '検索キーワードを入力',
  ka: 'შეიყვანეთ შეკითხვა',
  kk: 'Сауалды енгізу',
  km: 'បញ្ចូលសំនួរមួយ',
  kn: 'ಪ್ರಶ್ನೆ ನಮೂದಿಸಿ',
  ko: '검색어를 입력하세요.',
  ky: 'Талап киргизиңиз',
  lo: 'ໃສ່ຄຳຊອກຫາ',
  lt: 'Įveskite užklausą',
  lv: 'Ievadiet vaicājumu',
  mk: 'Внесете барање',
  ml: 'ഒരു ചോദ്യം നൽകുക',
  mn: 'Асуулга оруулна уу',
  mr: 'एक क्वेरी एंटर करा',
  ms: 'Masukkan pertanyaan',
  my: 'ရှာဖွေရန် ဖြည့်ပါ။',
  ne: 'क्वेरि प्रविष्टि गर्नुहोस्',
  nl: 'Geef een zoekopdracht op',
  no: 'Skriv inn et søk',
  pa: 'ਕੋਈ ਪੁੱਛਗਿੱਛ ਦਾਖਲ ਕਰੋ',
  pl: 'Wpisz zapytanie',
  pt: 'Introduza uma consulta',
  'pt-419': 'Digite uma consulta',
  ro: 'Introdu o interogare',
  ru: 'Введите запрос',
  si: 'විමසුමක් ඇතුළු කරන්න',
  sk: 'Zadajte dopyt',
  sl: 'Vnesite poizvedbo',
  sq: 'Shkruani një pyetje',
  sr: 'Унесите упит',
  sv: 'Skriv en fråga',
  sw: 'Weka hoja',
  ta: 'ஏதேனும் தேடவும்',
  te: 'ప్రశ్నని నమోదు చేయండి',
  th: 'ป้อนข้อความค้นหา',
  tr: 'Bir sorgu girin',
  uk: 'Введіть запит',
  ur: 'ایک استفسار درج کریں',
  uz: 'So‘rov kiriting',
  vi: 'Nhập truy vấn',
  zh: '输入查询内容',
  'zh-Hant': '輸入查詢問題',
  'zh-Hant-HK': '輸入查詢',
  zu: 'Faka umbuzo',
};

/** Languages Google has no text for, listed under the one it shows instead. Others get English. */
const RELATED = {
  ar: 'aeb arq ars ary arz ckb shu',
  bs: 'hr-BA',
  da: 'fo',
  de: 'gsw lb rm',
  en: 'az-Arab bs-Cyrl kk-Arab ku-Arab mn-Mong ms-Arab pa-Arab pa-Aran uz-Arab',
  es: 'ay gn qu',
  et: 'vro',
  fil: 'ceb',
  fr: 'br co crs ht kg ln lua mg oc rn wo',
  hi: 'mai sa',
  id: 'jv su',
  it: 'la scn',
  lv: 'ltg',
  ms: 'bjn min',
  nl: 'fy',
  no: 'nb nn',
  ru: 'ab az-Cyrl tg tk tt uz-Cyrl',
  sq: 'aln',
  sr: 'cnr',
  tr: 'ku',
  ur: 'bal',
  zh: 'bo gan hak hsn nan wuu yue za',
  'zh-Hant-HK': 'lzh yue-Hant zh-Hant-MO',
};

const AMERICAS = '003 005 013 029 419 AG AI AN AR AW BB BL BM BO BQ BR BS BV BZ CA CL CO CR CU CW DM DO EC FK GD GF GL GP GS GT GY HN HT JM KN KY LC MF MQ MS MX NI PA PE PM PR PY SR SV SX TC TT US UY VC VE VG VI';

/** Safari puts Urdu in `Aran`, the Arabic script's Nastaliq style, where Chrome says `Arab`. */
const RTL_SCRIPTS = 'Adlm Arab Aran Hebr Nkoo Rohg Syrc Thaa';

const has = (list, item) => list.split(' ').includes(item);

/**
 * @param {Intl.Locale} locale a language with its script and region
 * @returns {string} the `PLACEHOLDERS` key of the text Google shows for it
 */
const textLanguage = ({ language, script, region }) => {
  const names = [`${language}-${script}-${region}`, `${language}-${script}`, `${language}-${region}`];
  if (has(AMERICAS, region)) names.push(`${language}-419`);
  names.push(language);
  const find = (name) => (PLACEHOLDERS[name] ? name
    : Object.keys(RELATED).find((key) => has(RELATED[key], name)));
  return names.map(find).find(Boolean) || 'en';
};

/**
 * @returns {{placeholder: string, rtl: boolean}} what SearchBox uses in the browser's language: its
 * placeholder, and whether its list reads from the right
 */
// eslint-disable-next-line import/prefer-default-export
export const getSearchLanguage = () => {
  try {
    // maximize() adds the script and region a language implies; old codes (iw, in) are updated too.
    const locale = new Intl.Locale(navigator.language).maximize();
    const placeholder = PLACEHOLDERS[textLanguage(locale)];
    return { placeholder, rtl: has(RTL_SCRIPTS, locale.script) };
  } catch (error) {
    // A code that isn't a language, or a browser without Intl.Locale.
    return { placeholder: PLACEHOLDERS.en, rtl: false };
  }
};
