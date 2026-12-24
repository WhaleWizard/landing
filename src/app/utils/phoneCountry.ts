export type CountryPhoneOption = {
  code: string;
  dial: string;
  label: string;
};

export const DEFAULT_COUNTRY_PHONE_CODE = 'US';

// Sorted alphabetically by display label.
// Includes several NANP territories/states-like regions that use distinct area ecosystems under +1.
export const COUNTRY_PHONE_OPTIONS: CountryPhoneOption[] = [
  { code: 'AL', dial: '+355', label: '🇦🇱 Albania (+355)' },
  { code: 'AR', dial: '+54', label: '🇦🇷 Argentina (+54)' },
  { code: 'AM', dial: '+374', label: '🇦🇲 Armenia (+374)' },
  { code: 'AU', dial: '+61', label: '🇦🇺 Australia (+61)' },
  { code: 'AT', dial: '+43', label: '🇦🇹 Austria (+43)' },
  { code: 'AZ', dial: '+994', label: '🇦🇿 Azerbaijan (+994)' },
  { code: 'BH', dial: '+973', label: '🇧🇭 Bahrain (+973)' },
  { code: 'BD', dial: '+880', label: '🇧🇩 Bangladesh (+880)' },
  { code: 'BY', dial: '+375', label: '🇧🇾 Belarus (+375)' },
  { code: 'BE', dial: '+32', label: '🇧🇪 Belgium (+32)' },
  { code: 'BA', dial: '+387', label: '🇧🇦 Bosnia and Herzegovina (+387)' },
  { code: 'BR', dial: '+55', label: '🇧🇷 Brazil (+55)' },
  { code: 'BG', dial: '+359', label: '🇧🇬 Bulgaria (+359)' },
  { code: 'CA', dial: '+1', label: '🇨🇦 Canada (+1)' },
  { code: 'CL', dial: '+56', label: '🇨🇱 Chile (+56)' },
  { code: 'CN', dial: '+86', label: '🇨🇳 China (+86)' },
  { code: 'CO', dial: '+57', label: '🇨🇴 Colombia (+57)' },
  { code: 'HR', dial: '+385', label: '🇭🇷 Croatia (+385)' },
  { code: 'CY', dial: '+357', label: '🇨🇾 Cyprus (+357)' },
  { code: 'CZ', dial: '+420', label: '🇨🇿 Czechia (+420)' },
  { code: 'DK', dial: '+45', label: '🇩🇰 Denmark (+45)' },
  { code: 'EG', dial: '+20', label: '🇪🇬 Egypt (+20)' },
  { code: 'EE', dial: '+372', label: '🇪🇪 Estonia (+372)' },
  { code: 'FI', dial: '+358', label: '🇫🇮 Finland (+358)' },
  { code: 'FR', dial: '+33', label: '🇫🇷 France (+33)' },
  { code: 'GE', dial: '+995', label: '🇬🇪 Georgia (+995)' },
  { code: 'DE', dial: '+49', label: '🇩🇪 Germany (+49)' },
  { code: 'GR', dial: '+30', label: '🇬🇷 Greece (+30)' },
  { code: 'HK', dial: '+852', label: '🇭🇰 Hong Kong (+852)' },
  { code: 'HU', dial: '+36', label: '🇭🇺 Hungary (+36)' },
  { code: 'IS', dial: '+354', label: '🇮🇸 Iceland (+354)' },
  { code: 'IN', dial: '+91', label: '🇮🇳 India (+91)' },
  { code: 'ID', dial: '+62', label: '🇮🇩 Indonesia (+62)' },
  { code: 'IE', dial: '+353', label: '🇮🇪 Ireland (+353)' },
  { code: 'IL', dial: '+972', label: '🇮🇱 Israel (+972)' },
  { code: 'IT', dial: '+39', label: '🇮🇹 Italy (+39)' },
  { code: 'JP', dial: '+81', label: '🇯🇵 Japan (+81)' },
  { code: 'KZ', dial: '+7', label: '🇰🇿 Kazakhstan (+7)' },
  { code: 'KW', dial: '+965', label: '🇰🇼 Kuwait (+965)' },
  { code: 'KG', dial: '+996', label: '🇰🇬 Kyrgyzstan (+996)' },
  { code: 'LV', dial: '+371', label: '🇱🇻 Latvia (+371)' },
  { code: 'LI', dial: '+423', label: '🇱🇮 Liechtenstein (+423)' },
  { code: 'LT', dial: '+370', label: '🇱🇹 Lithuania (+370)' },
  { code: 'LU', dial: '+352', label: '🇱🇺 Luxembourg (+352)' },
  { code: 'MY', dial: '+60', label: '🇲🇾 Malaysia (+60)' },
  { code: 'MT', dial: '+356', label: '🇲🇹 Malta (+356)' },
  { code: 'MX', dial: '+52', label: '🇲🇽 Mexico (+52)' },
  { code: 'MD', dial: '+373', label: '🇲🇩 Moldova (+373)' },
  { code: 'MN', dial: '+976', label: '🇲🇳 Mongolia (+976)' },
  { code: 'ME', dial: '+382', label: '🇲🇪 Montenegro (+382)' },
  { code: 'NL', dial: '+31', label: '🇳🇱 Netherlands (+31)' },
  { code: 'NZ', dial: '+64', label: '🇳🇿 New Zealand (+64)' },
  { code: 'NG', dial: '+234', label: '🇳🇬 Nigeria (+234)' },
  { code: 'MK', dial: '+389', label: '🇲🇰 North Macedonia (+389)' },
  { code: 'NO', dial: '+47', label: '🇳🇴 Norway (+47)' },
  { code: 'OM', dial: '+968', label: '🇴🇲 Oman (+968)' },
  { code: 'PK', dial: '+92', label: '🇵🇰 Pakistan (+92)' },
  { code: 'PE', dial: '+51', label: '🇵🇪 Peru (+51)' },
  { code: 'PH', dial: '+63', label: '🇵🇭 Philippines (+63)' },
  { code: 'PL', dial: '+48', label: '🇵🇱 Poland (+48)' },
  { code: 'PT', dial: '+351', label: '🇵🇹 Portugal (+351)' },
  { code: 'PR', dial: '+1', label: '🇵🇷 Puerto Rico (+1)' },
  { code: 'QA', dial: '+974', label: '🇶🇦 Qatar (+974)' },
  { code: 'RO', dial: '+40', label: '🇷🇴 Romania (+40)' },
  { code: 'RU', dial: '+7', label: '🇷🇺 Russia (+7)' },
  { code: 'SA', dial: '+966', label: '🇸🇦 Saudi Arabia (+966)' },
  { code: 'RS', dial: '+381', label: '🇷🇸 Serbia (+381)' },
  { code: 'SG', dial: '+65', label: '🇸🇬 Singapore (+65)' },
  { code: 'SK', dial: '+421', label: '🇸🇰 Slovakia (+421)' },
  { code: 'SI', dial: '+386', label: '🇸🇮 Slovenia (+386)' },
  { code: 'ZA', dial: '+27', label: '🇿🇦 South Africa (+27)' },
  { code: 'KR', dial: '+82', label: '🇰🇷 South Korea (+82)' },
  { code: 'ES', dial: '+34', label: '🇪🇸 Spain (+34)' },
  { code: 'SE', dial: '+46', label: '🇸🇪 Sweden (+46)' },
  { code: 'CH', dial: '+41', label: '🇨🇭 Switzerland (+41)' },
  { code: 'TW', dial: '+886', label: '🇹🇼 Taiwan (+886)' },
  { code: 'TJ', dial: '+992', label: '🇹🇯 Tajikistan (+992)' },
  { code: 'TH', dial: '+66', label: '🇹🇭 Thailand (+66)' },
  { code: 'TR', dial: '+90', label: '🇹🇷 Turkey (+90)' },
  { code: 'TM', dial: '+993', label: '🇹🇲 Turkmenistan (+993)' },
  { code: 'UA', dial: '+380', label: '🇺🇦 Ukraine (+380)' },
  { code: 'AE', dial: '+971', label: '🇦🇪 United Arab Emirates (+971)' },
  { code: 'GB', dial: '+44', label: '🇬🇧 United Kingdom (+44)' },
  { code: 'US', dial: '+1', label: '🇺🇸 United States (+1)' },
  { code: 'UZ', dial: '+998', label: '🇺🇿 Uzbekistan (+998)' },
  { code: 'VN', dial: '+84', label: '🇻🇳 Vietnam (+84)' },
];

const COUNTRY_PHONE_OPTIONS_BY_CODE = new Map(
  COUNTRY_PHONE_OPTIONS.map((option) => [option.code, option] as const),
);

export function getCountryPhoneOption(countryCode: string): CountryPhoneOption | undefined {
  return COUNTRY_PHONE_OPTIONS_BY_CODE.get(countryCode.trim().toUpperCase());
}

// `label` исторически начинается с emoji-флага. Для интерфейса используем
// отдельный локальный SVG, поэтому текст возвращаем без первого токена.
export function getCountryPhoneDisplayLabel(option: CountryPhoneOption): string {
  const separator = option.label.indexOf(' ');
  return separator >= 0 ? option.label.slice(separator + 1) : option.label;
}

export function getCountryPhoneName(option: CountryPhoneOption): string {
  const displayLabel = getCountryPhoneDisplayLabel(option);
  const dialSuffix = ` (${option.dial})`;
  return displayLabel.endsWith(dialSuffix)
    ? displayLabel.slice(0, -dialSuffix.length)
    : displayLabel;
}

export const COUNTRY_DIAL_CODES: Record<string, string> = COUNTRY_PHONE_OPTIONS.reduce((acc, item) => {
  acc[item.code] = item.dial;
  return acc;
}, {} as Record<string, string>);

type NationalPrefixRule = {
  prefixes: string[];
  nsnLength: number | [number, number];
};

/**
 * Явная таблица национальных префиксов и длин номеров (F-015).
 * Префикс снимается только при точном совпадении с национальной длиной,
 * чтобы не сломать номера случайным срезом нуля.
 */
const NATIONAL_PREFIX_RULES: Record<string, NationalPrefixRule> = {
  '+1': { prefixes: ['1'], nsnLength: 10 }, // US/CA: 1 555 123 4567 -> 10 цифр
  '+31': { prefixes: ['0'], nsnLength: 9 }, // NL: 06 12345678 -> 9 цифр
  '+32': { prefixes: ['0'], nsnLength: [8, 9] }, // BE
  '+33': { prefixes: ['0'], nsnLength: 9 }, // FR: 06 12 34 56 78 -> 9 цифр
  '+34': { prefixes: [], nsnLength: 9 }, // ES: 9 цифр (без 0)
  '+36': { prefixes: ['06'], nsnLength: 9 }, // HU
  '+39': { prefixes: [], nsnLength: [9, 10] }, // IT: ведущий 0 у географических номеров входит в E.164!
  '+40': { prefixes: ['0'], nsnLength: 9 }, // RO
  '+41': { prefixes: ['0'], nsnLength: 9 }, // CH
  '+43': { prefixes: ['0'], nsnLength: [10, 11] }, // AT
  '+44': { prefixes: ['0'], nsnLength: 10 }, // GB: 07911 -> 7911... (10 цифр)
  '+48': { prefixes: ['0'], nsnLength: 9 }, // PL: 9 цифр
  '+49': { prefixes: ['0'], nsnLength: [10, 11] }, // DE: 0151 -> 151... (10-11 цифр)
  '+90': { prefixes: ['0'], nsnLength: 10 }, // TR: 0532 -> 532... (10 цифр)
  '+351': { prefixes: [], nsnLength: 9 }, // PT
  '+357': { prefixes: [], nsnLength: 8 }, // CY
  '+359': { prefixes: ['0'], nsnLength: 9 }, // BG
  '+370': { prefixes: ['8', '0'], nsnLength: 8 }, // LT: 8 612 34567 -> +370 612 34567
  '+371': { prefixes: [], nsnLength: 8 }, // LV
  '+372': { prefixes: [], nsnLength: [7, 8] }, // EE
  '+373': { prefixes: ['0'], nsnLength: 8 }, // MD: 069 123 456 -> +373 69123456
  '+374': { prefixes: ['0'], nsnLength: 8 }, // AM: 091 123456 -> +374 91123456
  '+375': { prefixes: ['80', '0'], nsnLength: 9 }, // BY: 8029 -> 29... (9 цифр)
  '+380': { prefixes: ['0'], nsnLength: 9 }, // UA: 050 -> 50... (9 цифр)
  '+381': { prefixes: ['0'], nsnLength: [8, 9] }, // RS
  '+382': { prefixes: ['0'], nsnLength: 8 }, // ME
  '+420': { prefixes: [], nsnLength: 9 }, // CZ
  '+971': { prefixes: ['0'], nsnLength: 9 }, // AE: 050 123 4567 -> +971 501234567
  '+972': { prefixes: ['0'], nsnLength: 9 }, // IL: 054 123 4567 -> +972 541234567
  '+992': { prefixes: ['0'], nsnLength: 9 }, // TJ
  '+994': { prefixes: ['0'], nsnLength: 9 }, // AZ: 050 123 45 67 -> +994 501234567
  '+995': { prefixes: ['0'], nsnLength: 9 }, // GE: 0599 -> 599... (9 цифр)
  '+996': { prefixes: ['0'], nsnLength: 9 }, // KG: 0555 123 456 -> +996 555123456
  '+998': { prefixes: ['0'], nsnLength: 9 }, // UZ: 998 90 123 45 67 -> +998 901234567
};

function matchesNsnLength(length: number, nsnLength: number | [number, number]): boolean {
  if (Array.isArray(nsnLength)) {
    return length >= nsnLength[0] && length <= nsnLength[1];
  }
  return length === nsnLength;
}

/**
 * Полный номер из кода страны в селекторе и того, что человек набрал руками.
 *
 * Пользователь мог ввести номер сразу с кодом страны («+7 926…») — тогда код
 * из селектора не добавляем, иначе он задвоится.
 *
 * Отдельный случай — внутренний формат с восьмёркой. В России и Казахстане
 * «8 926 123-45-67» и «+7 926 123-45-67» — один и тот же номер, и писать его с
 * восьмёрки привычнее. Раньше к такому вводу просто приклеивался код страны, и
 * получалось «+789261234567»: двенадцать цифр, номера с которыми не существует.
 * Он уходил в CRM, в Telegram и — хешем `ph` — в Meta как ключ сопоставления,
 * который никогда ни с кем не совпадёт.
 *
 * Также поддерживаются национальные префиксы (например ведущий 0 для Украины,
 * Великобритании, Германии, Турции, Грузии и 80 для Беларуси) по строгой
 * таблице ожидаемой длины номера (F-015).
 */
const RUSSIAN_NUMBERING_DIAL = '+7';
const RUSSIAN_NUMBERING_LENGTH = 11;

export function buildFullPhone(code: string, rawPhone: string): string {
  const trimmed = rawPhone.trim();
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';
  if (trimmed.startsWith('+')) return `+${digits}`;

  if (code === RUSSIAN_NUMBERING_DIAL && digits.length === RUSSIAN_NUMBERING_LENGTH) {
    // «8…» — та же нумерация, что и «7…»: меняем ведущую цифру, а не добавляем.
    if (digits.startsWith('8') || digits.startsWith('7')) {
      return `+7${digits.slice(1)}`;
    }
  }

  const dialDigits = code.replace(/\D/g, '');
  const rule = NATIONAL_PREFIX_RULES[code];

  if (rule) {
    // Код страны, набранный без плюса (например, 380501234567 для +380)
    if (digits.startsWith(dialDigits)) {
      const rest = digits.slice(dialDigits.length);
      if (matchesNsnLength(rest.length, rule.nsnLength)) {
        return `+${digits}`;
      }
    }

    // Снятие ведущего национального префикса (например, «0» или «80»)
    for (const prefix of rule.prefixes) {
      if (digits.startsWith(prefix)) {
        const rest = digits.slice(prefix.length);
        if (matchesNsnLength(rest.length, rule.nsnLength)) {
          return `${code}${rest}`;
        }
      }
    }
  } else if (dialDigits.length >= 2 && digits.startsWith(dialDigits)) {
    // Универсальная защита от задвоения кода страны при вводе без '+' (например, 974...)
    const rest = digits.slice(dialDigits.length);
    if (rest.length >= 8 && rest.length <= 10 && digits.length > 10) {
      return `+${digits}`;
    }
  }

  return `${code}${digits}`;
}
