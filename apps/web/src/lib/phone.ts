/** Country calling codes offered next to a phone number; Ethiopia and the United States first (it shares +1 with Canada), the rest by name. */
export const PHONE_COUNTRIES = [
  ['ET', 'Ethiopia', '251'], ['US', 'United States', '1'], ['AU', 'Australia', '61'], ['BH', 'Bahrain', '973'], ['BE', 'Belgium', '32'],
  ['CA', 'Canada', '1'], ['CN', 'China', '86'], ['DJ', 'Djibouti', '253'], ['EG', 'Egypt', '20'], ['ER', 'Eritrea', '291'],
  ['FR', 'France', '33'], ['DE', 'Germany', '49'], ['IN', 'India', '91'], ['IL', 'Israel', '972'], ['IT', 'Italy', '39'],
  ['JO', 'Jordan', '962'], ['KE', 'Kenya', '254'], ['KW', 'Kuwait', '965'], ['LB', 'Lebanon', '961'], ['NL', 'Netherlands', '31'],
  ['NG', 'Nigeria', '234'], ['NO', 'Norway', '47'], ['OM', 'Oman', '968'], ['QA', 'Qatar', '974'], ['RW', 'Rwanda', '250'],
  ['SA', 'Saudi Arabia', '966'], ['SO', 'Somalia', '252'], ['ZA', 'South Africa', '27'], ['SS', 'South Sudan', '211'], ['ES', 'Spain', '34'],
  ['SD', 'Sudan', '249'], ['SE', 'Sweden', '46'], ['CH', 'Switzerland', '41'], ['TZ', 'Tanzania', '255'], ['TR', 'Turkey', '90'],
  ['UG', 'Uganda', '256'], ['AE', 'United Arab Emirates', '971'], ['GB', 'United Kingdom', '44'], ['YE', 'Yemen', '967'],
] as const;

const codeOf = (country: string) => PHONE_COUNTRIES.find(([iso]) => iso === country)?.[2] ?? '251';
const compact = (text: string) => text.replace(/[\s\-().]/g, '').replace(/^00/, '+');

/** The country of a number written with +, or undefined when its code is not in the list. `current` wins when codes are shared (+1). */
export function countryOf(text: string, current?: string): string | undefined {
  const n = compact(text);
  if (!n.startsWith('+')) return undefined;
  const hits = PHONE_COUNTRIES.filter(([, , code]) => n.startsWith(`+${code}`)).sort((a, b) => b[2].length - a[2].length);
  return (hits.find(([iso, , code]) => iso === current && code === hits[0][2]) ?? hits[0])?.[0];
}

/** What is saved: a number typed with its own + stays as typed; otherwise the chosen country's code goes in front. */
export function fullPhone(country: string, text: string): string {
  const n = compact(text);
  if (!n || n.startsWith('+') || /\D/.test(n)) return text.trim();
  const code = codeOf(country);
  if (country === 'ET' && /^251\d{9}$/.test(n)) return `+${n}`;
  return `+${code}${country === 'IT' ? n : n.replace(/^0+/, '')}`; // Italy keeps its leading 0
}

/** A stored number split for the two boxes; a code that is not in the list stays in the number itself. */
export function splitPhone(value: string): { country: string; text: string } {
  const country = countryOf(value);
  return country ? { country, text: compact(value).slice(codeOf(country).length + 1) } : { country: 'ET', text: value };
}
