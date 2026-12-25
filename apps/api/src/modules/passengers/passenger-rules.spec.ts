import {
  ageOn,
  addMonths,
  cleanName,
  expectedPassengers,
  fullNameOf,
  nameKey,
  splitFullName,
  validateComposition,
  validatePassengerType,
  validatePassport,
} from './passenger-rules';

describe('expectedPassengers (INQ-04, SAL-02): how many people the price of a converted sale covers', () => {
  const inquiry = { adults: 2, children: 1, infants: 1, options: [{ totalPrice: '70500.25' }] };

  it('is everyone on the inquiry, infants included, while the sale has the price of the chosen option', () => {
    expect(expectedPassengers({ subtotal: '70500.25', inquiry })).toBe(4);
  });
  it('is unknown for a direct sale', () => expect(expectedPassengers({ subtotal: '100', inquiry: null })).toBeNull());
  it('is unknown once staff changed the price, e.g. because fewer people travel', () => {
    expect(expectedPassengers({ subtotal: '50000', inquiry })).toBeNull();
  });
  it('is unknown when no option is marked as chosen', () => expect(expectedPassengers({ subtotal: '1', inquiry: { ...inquiry, options: [] } })).toBeNull());
});

const code = (fn: () => unknown) => {
  try {
    fn();
    return null;
  } catch (e: any) {
    return e.getResponse?.().code ?? e.message;
  }
};

describe('names', () => {
  it('cleanName collapses whitespace', () => expect(cleanName('  Abebe   Bikila ')).toBe('Abebe Bikila'));
  it('fullNameOf joins the parts that exist', () => {
    expect(fullNameOf({ firstName: 'Abebe', lastName: 'Bikila' })).toBe('Abebe Bikila');
    expect(fullNameOf({ firstName: 'Abebe', middleName: 'Demisse', lastName: 'Bikila' })).toBe('Abebe Demisse Bikila');
  });
  it('nameKey ignores case, accents, punctuation and spacing', () => {
    const a = nameKey({ firstName: 'Ayşe', lastName: "O'Neil" });
    expect(nameKey({ firstName: 'AYSE', lastName: 'o neil' })).toBe(a);
    expect(nameKey({ firstName: 'Ayse', middleName: 'Z', lastName: "O'Neil" })).not.toBe(a);
  });
  it.each([
    ['Abebe Bikila', { firstName: 'Abebe', middleName: null, lastName: 'Bikila' }],
    ['Haile Gebrselassie Lemma', { firstName: 'Haile', middleName: 'Gebrselassie', lastName: 'Lemma' }],
    ['Mary Jane van der Berg', { firstName: 'Mary', middleName: 'Jane van der', lastName: 'Berg' }],
    ['Tirunesh', { firstName: 'Tirunesh', middleName: null, lastName: 'Tirunesh' }],
    ['  Abebe    Bikila ', { firstName: 'Abebe', middleName: null, lastName: 'Bikila' }],
  ])('splitFullName(%j)', (input, out) => expect(splitFullName(input)).toEqual(out));
});

describe('ageOn / addMonths', () => {
  it('is birthday-exact', () => {
    expect(ageOn('2020-03-01', '2022-02-28')).toBe(1);
    expect(ageOn('2020-03-01', '2022-03-01')).toBe(2);
    expect(ageOn('2000-12-31', '2026-12-30')).toBe(25);
    expect(ageOn('2000-12-31', '2026-12-31')).toBe(26);
  });
  it('addMonths clamps to the end of a short month', () => {
    expect(addMonths('2026-08-31', 6)).toBe('2027-02-28');
    expect(addMonths('2026-01-15', 6)).toBe('2026-07-15');
    expect(addMonths('2026-11-19', 12 * 20)).toBe('2046-11-19');
  });
});

describe('validatePassengerType (IATA: infant < 2, child 2-11, adult 12+ on the first departure date)', () => {
  const day = '2030-06-15';
  it.each([
    ['infant', '2028-06-16', null], // 1 year 364 days
    ['infant', '2030-01-01', null],
    ['child', '2028-06-15', null], // exactly 2
    ['child', '2018-06-16', null], // 11 years 364 days
    ['adult', '2018-06-15', null], // exactly 12
    ['adult', '1980-01-01', null],
    ['adult', undefined, null], // unknown date of birth: nothing to check
    ['child', '2028-06-16', 'PASSENGER_TYPE_AGE_MISMATCH'],
    ['adult', '2018-06-16', 'PASSENGER_TYPE_AGE_MISMATCH'],
    ['infant', '2018-01-01', 'PASSENGER_TYPE_AGE_MISMATCH'],
    ['adult', '2031-01-01', 'INVALID_DATE_OF_BIRTH'],
  ])('%s born %s -> %s', (type, dob, expected) => {
    expect(code(() => validatePassengerType(type as any, dob, day))).toBe(expected);
  });
});

describe('validatePassport', () => {
  const trip = { firstDeparture: '2030-06-10', lastArrival: '2030-06-20', today: '2030-01-01' };
  const v = (passportNumber: string | null, passportExpiryDate: string | null) => {
    try {
      return { code: null, warnings: validatePassport({ passportNumber, passportExpiryDate }, trip).map((w) => w.code) };
    } catch (e: any) {
      return { code: e.getResponse().code, warnings: [] };
    }
  };

  it('no passport at all is fine', () => expect(v(null, null)).toEqual({ code: null, warnings: [] }));
  it('number and expiry must be given together', () => {
    expect(v('EP1234567', null).code).toBe('PASSPORT_EXPIRY_REQUIRED');
    expect(v(null, '2035-01-01').code).toBe('PASSPORT_NUMBER_REQUIRED');
  });
  it('expired passports are refused', () => expect(v('EP1234567', '2029-12-31').code).toBe('PASSPORT_EXPIRED'));
  it('a passport that expires before the last flight lands is refused (the day it lands is fine)', () => {
    expect(v('EP1234567', '2030-06-19').code).toBe('PASSPORT_EXPIRES_BEFORE_TRAVEL');
    expect(v('EP1234567', '2030-06-20').code).toBeNull();
  });
  it('less than 6 months after the trip is a warning, never an error', () => {
    expect(v('EP1234567', '2030-06-20').warnings).toEqual(['PASSPORT_EXPIRES_WITHIN_6_MONTHS']);
    expect(v('EP1234567', '2030-12-19').warnings).toEqual(['PASSPORT_EXPIRES_WITHIN_6_MONTHS']);
    expect(v('EP1234567', '2030-12-20').warnings).toEqual([]);
    expect(v('EP1234567', '2035-01-01')).toEqual({ code: null, warnings: [] });
  });
  it('an expiry more than 20 years away is treated as a typo', () => {
    expect(v('EP1234567', '2050-01-02').code).toBe('INVALID_PASSPORT_EXPIRY');
    expect(v('EP1234567', '2050-01-01').code).toBeNull();
  });
});

describe('validateComposition', () => {
  it.each([
    [['adult'], null],
    [['adult', 'child', 'infant'], null],
    [['adult', 'adult', 'infant', 'infant'], null],
    [[], 'INVALID_PASSENGERS'],
    [['child'], 'INVALID_PASSENGERS'],
    [['infant'], 'INVALID_PASSENGERS'],
    [['adult', 'infant', 'infant'], 'INVALID_PASSENGERS'],
  ])('%j -> %s', (types, expected) => expect(code(() => validateComposition(types))).toBe(expected));
});
