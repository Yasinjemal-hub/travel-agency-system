/** Airlines that serve Addis Ababa or the agency's usual connections. Suggestions only: any other name can be typed. */
const AIRLINES = [
  'Ethiopian Airlines', 'Air Arabia', 'Air China', 'Air France', 'Air India', 'British Airways', 'Brussels Airlines', 'Cathay Pacific', 'Delta Air Lines', 'EgyptAir', 'Emirates',
  'Etihad Airways', 'flyadeal', 'flydubai', 'flynas', 'Gulf Air', 'ITA Airways', 'Kenya Airways', 'KLM', 'Kuwait Airways', 'Lufthansa', 'Oman Air', 'Pegasus Airlines', 'Qatar Airways',
  'RwandAir', 'Saudia', 'Singapore Airlines', 'South African Airways', 'Swiss International Air Lines', 'Turkish Airlines', 'Uganda Airlines', 'United Airlines', 'Virgin Atlantic', 'Yemenia',
];

export const AIRLINE_LIST = 'airline-names';

/** One list for every airline box on the page: `<Input list={AIRLINE_LIST} />`. */
export const AirlineNames = () => (
  <datalist id={AIRLINE_LIST}>
    {AIRLINES.map((name) => (
      <option key={name} value={name} />
    ))}
  </datalist>
);
