// Countries in the UN/LOCODE port list (supabase/data/ports_unlocode.csv, release of 8 May 2026),
// with the number of ports in each. Generated from the CSV; "(The)" dropped from names.
// No app imports, so node --test can load it.

export const PORT_COUNTRIES: readonly (readonly [code: string, name: string, ports: number])[] = [
  ["AF", "Afghanistan", 3],
  ["AL", "Albania", 7],
  ["DZ", "Algeria", 24],
  ["AS", "American Samoa", 1],
  ["AO", "Angola", 35],
  ["AI", "Anguilla", 7],
  ["AQ", "Antarctica", 36],
  ["AG", "Antigua and Barbuda", 5],
  ["AR", "Argentina", 104],
  ["AM", "Armenia", 1],
  ["AW", "Aruba", 6],
  ["AU", "Australia", 377],
  ["AT", "Austria", 111],
  ["AZ", "Azerbaijan", 6],
  ["BS", "Bahamas", 36],
  ["BH", "Bahrain", 5],
  ["BD", "Bangladesh", 12],
  ["BB", "Barbados", 2],
  ["BY", "Belarus", 6],
  ["BE", "Belgium", 474],
  ["BZ", "Belize", 5],
  ["BJ", "Benin", 3],
  ["BM", "Bermuda", 8],
  ["BO", "Bolivia, Plurinational State Of", 12],
  ["BQ", "Bonaire, Sint Eustatius and Saba", 6],
  ["BA", "Bosnia and Herzegovina", 10],
  ["BW", "Botswana", 2],
  ["BR", "Brazil", 206],
  ["BN", "Brunei Darussalam", 6],
  ["BG", "Bulgaria", 23],
  ["BF", "Burkina Faso", 1],
  ["BI", "Burundi", 1],
  ["KH", "Cambodia", 5],
  ["CM", "Cameroon", 9],
  ["CA", "Canada", 580],
  ["CV", "Cape Verde", 4],
  ["KY", "Cayman Islands", 1],
  ["CF", "Central African Republic", 1],
  ["CL", "Chile", 105],
  ["CN", "China", 765],
  ["CX", "Christmas Island", 1],
  ["CC", "Cocos (Keeling) Islands", 1],
  ["CO", "Colombia", 33],
  ["KM", "Comoros", 4],
  ["CG", "Congo", 7],
  ["CD", "Congo, the Democratic Republic of The", 6],
  ["CK", "Cook Islands", 6],
  ["CR", "Costa Rica", 59],
  ["HR", "Croatia", 170],
  ["CU", "Cuba", 39],
  ["CW", "Cura\u00e7ao", 6],
  ["CY", "Cyprus", 14],
  ["CZ", "Czechia", 105],
  ["CI", "C\u00f4te D'Ivoire", 13],
  ["DK", "Denmark", 239],
  ["DJ", "Djibouti", 4],
  ["DM", "Dominica", 4],
  ["DO", "Dominican Republic", 29],
  ["EC", "Ecuador", 30],
  ["EG", "Egypt", 41],
  ["SV", "El Salvador", 12],
  ["GQ", "Equatorial Guinea", 8],
  ["ER", "Eritrea", 2],
  ["EE", "Estonia", 221],
  ["SZ", "Eswatini", 3],
  ["FK", "Falkland Islands (Malvinas)", 2],
  ["FO", "Faroe Islands", 23],
  ["FJ", "Fiji", 14],
  ["FI", "Finland", 181],
  ["FR", "France", 808],
  ["GF", "French Guiana", 8],
  ["PF", "French Polynesia", 16],
  ["TF", "French Southern Territories", 1],
  ["GA", "Gabon", 11],
  ["GM", "Gambia", 2],
  ["GE", "Georgia", 7],
  ["DE", "Germany", 879],
  ["GH", "Ghana", 11],
  ["GI", "Gibraltar", 1],
  ["GR", "Greece", 350],
  ["GL", "Greenland", 30],
  ["GD", "Grenada", 3],
  ["GP", "Guadeloupe", 15],
  ["GU", "Guam", 3],
  ["GT", "Guatemala", 12],
  ["GG", "Guernsey", 3],
  ["GN", "Guinea", 12],
  ["GW", "Guinea-Bissau", 7],
  ["GY", "Guyana", 6],
  ["HT", "Haiti", 14],
  ["HM", "Heard Island and Mcdonald Islands", 2],
  ["HN", "Honduras", 14],
  ["HK", "Hong Kong", 13],
  ["HU", "Hungary", 61],
  ["IS", "Iceland", 80],
  ["IN", "India", 280],
  ["ID", "Indonesia", 297],
  ["XZ", "Installations In International Waters", 24],
  ["IR", "Iran, Islamic Republic Of", 43],
  ["IQ", "Iraq", 22],
  ["IE", "Ireland", 131],
  ["IM", "Isle of Man", 7],
  ["IL", "Israel", 22],
  ["IT", "Italy", 325],
  ["JM", "Jamaica", 20],
  ["JP", "Japan", 1562],
  ["JE", "Jersey", 3],
  ["JO", "Jordan", 2],
  ["KZ", "Kazakhstan", 3],
  ["KE", "Kenya", 7],
  ["KI", "Kiribati", 10],
  ["KP", "Korea, Democratic People'S Republic Of", 14],
  ["KR", "Korea, Republic Of", 76],
  ["KW", "Kuwait", 13],
  ["LV", "Latvia", 10],
  ["LB", "Lebanon", 16],
  ["LR", "Liberia", 16],
  ["LY", "Libya", 28],
  ["LT", "Lithuania", 5],
  ["LU", "Luxembourg", 9],
  ["MO", "Macao", 1],
  ["MG", "Madagascar", 31],
  ["MW", "Malawi", 2],
  ["MY", "Malaysia", 176],
  ["MV", "Maldives", 17],
  ["MT", "Malta", 19],
  ["MH", "Marshall Islands", 2],
  ["MQ", "Martinique", 8],
  ["MR", "Mauritania", 4],
  ["MU", "Mauritius", 6],
  ["YT", "Mayotte", 4],
  ["MX", "Mexico", 110],
  ["FM", "Micronesia, Federated States Of", 15],
  ["MD", "Moldova, Republic Of", 2],
  ["MC", "Monaco", 2],
  ["ME", "Montenegro", 11],
  ["MS", "Montserrat", 2],
  ["MA", "Morocco", 30],
  ["MZ", "Mozambique", 22],
  ["MM", "Myanmar", 24],
  ["NA", "Namibia", 3],
  ["NR", "Nauru", 1],
  ["NP", "Nepal", 1],
  ["NL", "Netherlands", 531],
  ["NC", "New Caledonia", 16],
  ["NZ", "New Zealand", 48],
  ["NI", "Nicaragua", 14],
  ["NG", "Nigeria", 41],
  ["NU", "Niue", 2],
  ["MK", "North Macedonia", 4],
  ["MP", "Northern Mariana Islands", 1],
  ["NO", "Norway", 741],
  ["OM", "Oman", 17],
  ["PK", "Pakistan", 12],
  ["PW", "Palau", 2],
  ["PA", "Panama", 38],
  ["PG", "Papua New Guinea", 80],
  ["PY", "Paraguay", 18],
  ["PE", "Peru", 43],
  ["PH", "Philippines", 377],
  ["PN", "Pitcairn", 1],
  ["PL", "Poland", 79],
  ["PT", "Portugal", 123],
  ["PR", "Puerto Rico", 13],
  ["QA", "Qatar", 11],
  ["RO", "Romania", 58],
  ["RU", "Russian Federation", 259],
  ["RW", "Rwanda", 3],
  ["RE", "R\u00e9union", 7],
  ["BL", "Saint Barth\u00e9lemy", 1],
  ["SH", "Saint Helena, Ascension and Tristan da Cunha", 5],
  ["KN", "Saint Kitts and Nevis", 3],
  ["LC", "Saint Lucia", 3],
  ["MF", "Saint Martin (French Part)", 2],
  ["PM", "Saint Pierre and Miquelon", 1],
  ["VC", "Saint Vincent and the Grenadines", 8],
  ["WS", "Samoa", 2],
  ["SM", "San Marino", 1],
  ["ST", "Sao Tome and Principe", 3],
  ["SA", "Saudi Arabia", 38],
  ["SN", "Senegal", 7],
  ["RS", "Serbia", 15],
  ["SC", "Seychelles", 3],
  ["SL", "Sierra Leone", 6],
  ["SG", "Singapore", 15],
  ["SX", "Sint Maarten (Dutch Part)", 4],
  ["SK", "Slovakia", 26],
  ["SI", "Slovenia", 36],
  ["SB", "Solomon Islands", 19],
  ["SO", "Somalia", 7],
  ["ZA", "South Africa", 60],
  ["GS", "South Georgia and the South Sandwich Islands", 2],
  ["ES", "Spain", 432],
  ["LK", "Sri Lanka", 21],
  ["SD", "Sudan", 3],
  ["SR", "Suriname", 8],
  ["SJ", "Svalbard and Jan Mayen", 4],
  ["SE", "Sweden", 317],
  ["CH", "Switzerland", 68],
  ["SY", "Syrian Arab Republic", 8],
  ["TW", "Taiwan (Province of China)", 23],
  ["TZ", "Tanzania, United Republic Of", 20],
  ["TH", "Thailand", 66],
  ["TL", "Timor-Leste", 1],
  ["TG", "Togo", 3],
  ["TK", "Tokelau", 3],
  ["TO", "Tonga", 4],
  ["TT", "Trinidad and Tobago", 18],
  ["TN", "Tunisia", 25],
  ["TM", "Turkmenistan", 6],
  ["TC", "Turks and Caicos Islands", 6],
  ["TV", "Tuvalu", 1],
  ["TR", "T\u00fcrkiye", 142],
  ["UG", "Uganda", 3],
  ["UA", "Ukraine", 18],
  ["AE", "United Arab Emirates", 44],
  ["GB", "United Kingdom", 1350],
  ["UM", "United States Minor Outlying Islands", 3],
  ["US", "United States of America", 1762],
  ["UY", "Uruguay", 15],
  ["UZ", "Uzbekistan", 2],
  ["VU", "Vanuatu", 4],
  ["VE", "Venezuela (Bolivarian Republic Of)", 63],
  ["VN", "Viet Nam", 132],
  ["VG", "Virgin Islands (British)", 7],
  ["VI", "Virgin Islands (U.S.)", 9],
  ["WF", "Wallis and Futuna", 3],
  ["EH", "Western Sahara", 1],
  ["YE", "Yemen", 17],
  ["ZM", "Zambia", 1],
  ["ZW", "Zimbabwe", 5],
  ["AX", "\u00c5land Islands", 1],
];

export interface CountryInfo { code: string; name: string; ports: number }
export interface PortLite { code: string; name: string; country: string; is_major?: boolean }
export interface CountryGroup { code: string; name: string; total: number; ports: PortLite[] }

const BY_CODE = new Map(PORT_COUNTRIES.map(([code, name, ports]) => [code, { code, name, ports }]));

/** The two-letter country code at the start of a UN/LOCODE. */
export function countryOf(portCode: string): string {
  return portCode.trim().slice(0, 2).toUpperCase();
}

export function countryInfo(code: string): CountryInfo | null {
  return BY_CODE.get(code.toUpperCase()) ?? null;
}

function fold(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

/** Countries matching a name or two-letter code, best matches first. An empty query lists every country A–Z. */
export function findCountries(query: string): CountryInfo[] {
  const q = fold(query);
  const all = PORT_COUNTRIES.map(([code, name, ports]) => ({ code, name, ports }));
  if (!q) return all;
  const rank = (c: CountryInfo) => {
    const n = fold(c.name);
    if (c.code.toLowerCase() === q) return 0;
    if (n.startsWith(q)) return 1;
    if (n.split(/[\s,()-]+/).some(w => w.startsWith(q))) return 2;
    if (n.includes(q)) return 3;
    return -1;
  };
  return all.map(c => [rank(c), c] as const).filter(([r]) => r >= 0).sort((a, b) => a[0] - b[0]).map(([, c]) => c);
}

/** True when a port's name or UN/LOCODE contains the query. */
export function portMatches(port: PortLite, query: string): boolean {
  const q = fold(query);
  return !q || fold(port.name).includes(q) || port.code.toLowerCase().includes(q.replace(/\s+/g, ""));
}

/** Major ports first, then A–Z by name. */
export function sortPorts<T extends PortLite>(ports: T[]): T[] {
  return [...ports].sort((a, b) => Number(!!b.is_major) - Number(!!a.is_major) || a.name.localeCompare(b.name));
}

/** A provider's ports grouped by country, countries A–Z, with each country's full port count. */
export function groupByCountry(ports: PortLite[]): CountryGroup[] {
  const groups = new Map<string, CountryGroup>();
  for (const p of ports) {
    const cc = countryOf(p.code);
    let g = groups.get(cc);
    if (!g) {
      const info = countryInfo(cc);
      g = { code: cc, name: info?.name ?? p.country.replace(/ \(The\)$/, ""), total: info?.ports ?? 0, ports: [] };
      groups.set(cc, g);
    }
    g.ports.push(p);
  }
  for (const g of groups.values()) g.ports.sort((a, b) => a.name.localeCompare(b.name));
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** One line per country for the admin's view of a provider, e.g. "India: all 280 ports". */
export function coverageLine(g: CountryGroup, listUpTo = 12): string {
  if (g.total && g.ports.length >= g.total) return `${g.name}: all ${portCount(g.total)}`;
  const count = g.total ? `${g.ports.length} of ${portCount(g.total)}` : portCount(g.ports.length);
  const names = g.ports.slice(0, listUpTo).map(p => `${p.name} (${p.code})`).join(", ");
  const more = g.ports.length > listUpTo ? ` and ${g.ports.length - listUpTo} more` : "";
  return `${g.name}: ${count}, ${names}${more}`;
}

/** "1 port", "12 ports". */
export function portCount(n: number): string {
  return `${n} port${n === 1 ? "" : "s"}`;
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
