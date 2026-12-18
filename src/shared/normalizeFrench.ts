const UNITS = [
  'zéro',
  'un',
  'deux',
  'trois',
  'quatre',
  'cinq',
  'six',
  'sept',
  'huit',
  'neuf',
  'dix',
  'onze',
  'douze',
  'treize',
  'quatorze',
  'quinze',
  'seize',
  'dix-sept',
  'dix-huit',
  'dix-neuf',
] as const;

const TENS = [
  '',
  'dix',
  'vingt',
  'trente',
  'quarante',
  'cinquante',
  'soixante',
  'soixante',
  'quatre-vingt',
  'quatre-vingt',
] as const;

const MONTHS = [
  '',
  'janvier',
  'février',
  'mars',
  'avril',
  'mai',
  'juin',
  'juillet',
  'août',
  'septembre',
  'octobre',
  'novembre',
  'décembre',
] as const;

const TECH_ACRONYMS: Record<string, string> = {
  IA: 'i a',
  'I.A.': 'i a',
  AI: 'a i',
  API: 'a p i',
  GPU: 'g p u',
  CPU: 'c p u',
  TPU: 't p u',
  LLM: 'l l m',
  LLMs: 'l l m',
  SQL: 's q l',
  HTTP: 'h t t p',
  HTTPS: 'h t t p s',
  HTML: 'h t m l',
  CSS: 'c s s',
  JSON: 'j s o n',
  XML: 'x m l',
  YAML: 'y a m l',
  CSV: 'c s v',
  SVG: 's v g',
  SSD: 's s d',
  USB: 'u s b',
  PDF: 'p d f',
  URL: 'u r l',
  TCP: 't c p',
  IP: 'i p',
  DNS: 'd n s',
  SDK: 's d k',
  CLI: 'c l i',
  IDE: 'i d e',
  ML: 'm l',
  NLP: 'n l p',
  OCR: 'o c r',
  TTS: 't t s',
  VAD: 'v a d',
  SSH: 's s h',
  VPN: 'v p n',
  PHP: 'p h p',
  RAM: 'ram',
  ROM: 'rom',
  OS: 'o s',
  UI: 'u i',
  UX: 'u x',
};

function convertUnder100(n: number): string {
  if (n < 20) {
    return UNITS[n] ?? '';
  }

  const ten = Math.floor(n / 10);
  const unit = n % 10;
  const tenWord = TENS[ten] ?? '';

  if (ten === 7 || ten === 9) {
    const remainder = unit + 10;
    if (ten === 7 && remainder === 11) {
      return 'soixante et onze';
    }
    return `${tenWord}-${UNITS[remainder] ?? ''}`;
  }

  if (ten === 8) {
    if (unit === 0) {
      return 'quatre-vingts';
    }
    return `quatre-vingt-${UNITS[unit] ?? ''}`;
  }

  if (unit === 0) {
    return tenWord;
  }
  if (unit === 1) {
    return `${tenWord} et un`;
  }
  return `${tenWord}-${UNITS[unit] ?? ''}`;
}

function convertUnder1000(n: number): string {
  if (n < 100) {
    return convertUnder100(n);
  }
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;

  if (hundreds === 1) {
    return rest === 0 ? 'cent' : `cent ${convertUnder100(rest)}`;
  }

  const hundredUnit = UNITS[hundreds] ?? '';
  if (rest === 0) {
    return `${hundredUnit} cents`;
  }
  return `${hundredUnit} cent ${convertUnder100(rest)}`;
}

export function integerToFrench(n: number): string {
  if (!Number.isFinite(n) || n < 0 || n > 999999) {
    return String(n);
  }
  const intVal = Math.floor(n);
  if (intVal < 1000) {
    return convertUnder1000(intVal);
  }

  const thousands = Math.floor(intVal / 1000);
  const rest = intVal % 1000;

  let prefix: string;
  if (thousands === 1) {
    prefix = 'mille';
  } else {
    // In French, 'cent' before 'mille' does not take an 's', and 'quatre-vingts' loses 's'
    const rawThousands = convertUnder1000(thousands)
      .replace(/cents$/, 'cent')
      .replace(/quatre-vingts$/, 'quatre-vingt');
    prefix = `${rawThousands} mille`;
  }

  if (rest === 0) {
    return prefix;
  }
  return `${prefix} ${convertUnder1000(rest)}`;
}

export function ordinalToFrench(n: number, feminine: boolean): string {
  if (n === 1) {
    return feminine ? 'première' : 'premier';
  }
  const cardinal = integerToFrench(n);
  if (cardinal.endsWith('e')) {
    return `${cardinal.slice(0, -1)}ième`;
  }
  if (cardinal.endsWith('cinq')) {
    return `${cardinal}uième`;
  }
  if (cardinal.endsWith('neuf')) {
    return `${cardinal.slice(0, -1)}vième`;
  }
  return `${cardinal}ième`;
}

function decimalDigitsToFrench(fracStr: string): string {
  // Leading zeros in decimal part (e.g. "05" -> "zéro cinq")
  const leadingZerosMatch = fracStr.match(/^0+/);
  const leadingZerosCount = leadingZerosMatch ? leadingZerosMatch[0].length : 0;
  const zeroWords: string[] = [];
  for (let i = 0; i < leadingZerosCount; i += 1) {
    zeroWords.push('zéro');
  }

  const trimmed = fracStr.slice(leadingZerosCount);
  if (trimmed.length === 0) {
    return zeroWords.join(' ');
  }

  const numVal = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(numVal) || numVal > 999999) {
    return [...zeroWords, ...trimmed.split('').map((d) => UNITS[Number(d)] ?? d)].join(' ');
  }
  return [...zeroWords, integerToFrench(numVal)].join(' ');
}

export function decimalToFrench(raw: string): string {
  const clean = raw.replace(/\s+/g, '');
  const parts = clean.split(/[,.]/);
  const intPart = parts[0] ?? '0';
  const fracPart = parts[1];

  const intNum = Number.parseInt(intPart, 10);
  const intWord = Number.isFinite(intNum) && intNum <= 999999 ? integerToFrench(intNum) : intPart;

  if (fracPart === undefined || fracPart.length === 0) {
    return intWord;
  }
  return `${intWord} virgule ${decimalDigitsToFrench(fracPart)}`;
}

function yearToFrench(year: number): string {
  if (year >= 1000 && year <= 9999) {
    if (year >= 2000) {
      return integerToFrench(year);
    }
    // e.g. 1998 -> mille neuf cent quatre-vingt-dix-huit
    const thousands = Math.floor(year / 1000);
    const rest = year % 1000;
    const prefix = thousands === 1 ? 'mille' : `${integerToFrench(thousands)} mille`;
    return rest === 0 ? prefix : `${prefix} ${convertUnder1000(rest)}`;
  }
  return integerToFrench(year);
}

function hourToFrench(hour: number, minute: number): string {
  const hourWord = hour === 1 ? 'une heure' : `${integerToFrench(hour)} heures`;
  if (minute === 0) {
    return hourWord;
  }
  const minWord = minute === 1 ? 'une' : integerToFrench(minute);
  return `${hourWord} ${minWord}`;
}

export function normalizeFrenchForSpeech(input: string): string {
  let text = input;

  // 1. Honorifics & Saint prefixes (order matters: MM. before M.)
  text = text.replace(/\bMM\.(?=\s|$)/g, 'Messieurs');
  text = text.replace(/\bMmes\b\.?/g, 'Mesdames');
  text = text.replace(/\bMme\b\.?/g, 'Madame');
  text = text.replace(/\bMlles\b\.?/g, 'Mesdemoiselles');
  text = text.replace(/\bMlle\b\.?/g, 'Mademoiselle');
  text = text.replace(/\bM\.(?=\s|$)/g, 'Monsieur');
  text = text.replace(/\bDr\.(?=\s|$)|\bDr(?=\s+[A-ZÀ-ÖØ-Þ])/g, 'Docteur');
  text = text.replace(/\bProf\.(?=\s|$)|\bProf(?=\s+[A-ZÀ-ÖØ-Þ])/g, 'Professeur');
  text = text.replace(/\bSte-(?=[\p{L}])/gu, 'Sainte-');
  text = text.replace(/\bSt-(?=[\p{L}])/gu, 'Saint-');

  // 2. Abbreviations with numbers or colons
  text = text.replace(/\bex\.\s*:/gi, 'par exemple :');
  text = text.replace(/\bp\.\s*(\d{1,6})\b/gi, (_m, n: string) => {
    const val = Number.parseInt(n, 10);
    return `page ${integerToFrench(val)}`;
  });
  text = text.replace(/\bchap\.\s*(\d{1,6})\b/gi, (_m, n: string) => {
    const val = Number.parseInt(n, 10);
    return `chapitre ${integerToFrench(val)}`;
  });
  text = text.replace(/\b[Nn]°\s*(\d{1,6})\b/g, (_m, n: string) => {
    const val = Number.parseInt(n, 10);
    return `numéro ${integerToFrench(val)}`;
  });
  text = text.replace(/\b[Nn]°/g, 'numéro');
  text = text.replace(/\betc\./gi, 'et cetera');
  text = text.replace(/\bav\.(?=\s|$)/gi, 'avenue');
  text = text.replace(/\bbd\.?(?=\s+[A-ZÀ-ÖØ-Þ]|\s|$)/gi, 'boulevard');
  text = text.replace(/\btél\.(?=\s|:|$)/gi, 'téléphone');
  text = text.replace(/\benv\.(?=\s|$)/gi, 'environ');
  text = text.replace(/\bcf\.(?=\s|$)/gi, 'confère');

  // 3. Dates DD/MM/YYYY
  text = text.replace(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g, (match, dStr: string, mStr: string, yStr: string) => {
    const day = Number.parseInt(dStr, 10);
    const month = Number.parseInt(mStr, 10);
    const year = Number.parseInt(yStr, 10);
    const monthName = MONTHS[month];
    if (!monthName || day < 1 || day > 31) {
      return match;
    }
    const dayWord = day === 1 ? 'premier' : integerToFrench(day);
    return `${dayWord} ${monthName} ${yearToFrench(year)}`;
  });

  // 4. Times: 8 h 30, 8h30, 14 h 00, 14 h
  text = text.replace(
    /\b([01]?\d|2[0-3])\s*[hH]\s*([0-5]\d)\b/g,
    (_m, hStr: string, minStr: string) => {
      const hour = Number.parseInt(hStr, 10);
      const min = Number.parseInt(minStr, 10);
      return hourToFrench(hour, min);
    },
  );
  text = text.replace(/\b([01]?\d|2[0-3])\s*[hH]\b/g, (_m, hStr: string) => {
    const hour = Number.parseInt(hStr, 10);
    return hourToFrench(hour, 0);
  });

  // 5. Degrees Celsius
  text = text.replace(
    /(-?\d+(?:[,.]\d+)?)\s*°\s*[Cc]\b/g,
    (_m, numStr: string) => {
      const isNegative = numStr.startsWith('-');
      const absStr = isNegative ? numStr.slice(1) : numStr;
      const val = Number.parseFloat(absStr.replace(',', '.'));
      const spoken = absStr.includes(',') || absStr.includes('.')
        ? decimalToFrench(absStr)
        : integerToFrench(Number.parseInt(absStr, 10));
      const unit = !isNegative && val === 1 ? 'degré Celsius' : 'degrés Celsius';
      return `${isNegative ? 'moins ' : ''}${spoken} ${unit}`;
    },
  );

  // 6. Euros (€)
  text = text.replace(
    /\b(\d{1,3}(?:[\s\u00A0]\d{3})*|\d+)(?:[,.](\d{1,2}))?\s*€/g,
    (_m, intPart: string, fracPart?: string) => {
      const cleanInt = Number.parseInt(intPart.replace(/[\s\u00A0]/g, ''), 10);
      const intWord = integerToFrench(cleanInt);
      const currency = cleanInt === 1 && !fracPart ? 'euro' : 'euros';
      if (fracPart !== undefined && fracPart.length > 0) {
        if (fracPart.length === 2) {
          const cents = Number.parseInt(fracPart, 10);
          if (cents === 0) {
            return `${intWord} ${currency}`;
          }
          return `${intWord} ${currency} ${integerToFrench(cents)}`;
        }
        return `${intWord} virgule ${decimalDigitsToFrench(fracPart)} ${currency}`;
      }
      return `${intWord} ${currency}`;
    },
  );

  // 7. Percentages
  text = text.replace(
    /\b(\d+(?:[,.]\d+)?)\s*%/g,
    (_m, numStr: string) => {
      const spoken =
        numStr.includes(',') || numStr.includes('.')
          ? decimalToFrench(numStr)
          : integerToFrench(Number.parseInt(numStr, 10));
      return `${spoken} pour cent`;
    },
  );

  // 8. Ordinals (1er, 1re, 1ère, 2e, 3ème, etc.)
  text = text.replace(/\b(\d{1,6})(?:er|re|ère|ème|eme|e)\b/g, (_m, nStr: string) => {
    const val = Number.parseInt(nStr, 10);
    const feminine = _m.endsWith('re') || _m.endsWith('ère');
    return ordinalToFrench(val, feminine);
  });

  // 9. Decimals (e.g. 12,5 or 3.14)
  text = text.replace(/\b(\d{1,6})[,.](\d{1,6})\b/g, (_m, a: string, b: string) => {
    return decimalToFrench(`${a},${b}`);
  });

  // 10. Symbols & and +
  text = text.replace(/\s*&\s*/g, ' et ');
  text = text.replace(/(?<=^|\s)\+(?=\s|$|\d)/g, ' plus ');

  // 10b. Computing units preceded by numbers (Go, Mo, To, ko, GHz, MHz)
  text = text.replace(/\b(\d+(?:[,.]\d+)?)\s*(To|Go|Mo|ko|GHz|MHz|kHz)\b/g, (_m, numStr: string, unit: string) => {
    const val = Number.parseFloat(numStr.replace(',', '.'));
    const singular = val === 1;
    const unitMap: Record<string, string> = {
      To: singular ? 'téraoctet' : 'téraoctets',
      Go: singular ? 'gigaoctet' : 'gigaoctets',
      Mo: singular ? 'mégaoctet' : 'mégaoctets',
      ko: singular ? 'kilooctet' : 'kilooctets',
      GHz: 'gigahertz',
      MHz: 'mégahertz',
      kHz: 'kilohertz',
    };
    return `${numStr} ${unitMap[unit] ?? unit}`;
  });

  // 10c. Common uppercase tech acronyms for fr-FR TTS clarity
  text = text.replace(
    /\b(I\.A\.|HTTPS|HTTP|HTML|JSON|YAML|LLMs|GPU|CPU|TPU|API|LLM|SQL|CSS|SSD|USB|PDF|URL|TCP|DNS|SDK|CLI|IDE|NLP|OCR|TTS|VAD|XML|CSV|SVG|SSH|VPN|PHP|RAM|ROM|IA|AI|IP|ML|OS|UI|UX)\b/g,
    (match) => TECH_ACRONYMS[match] ?? match,
  );

  // 11. Space-grouped thousands (e.g. 12 500) and standalone integers up to 999,999
  text = text.replace(/\b(\d{1,3}[\s\u00A0]\d{3})\b/g, (match) => {
    const val = Number.parseInt(match.replace(/[\s\u00A0]/g, ''), 10);
    return val <= 999999 ? integerToFrench(val) : match;
  });

  text = text.replace(/\b(\d{1,6})\b/g, (match) => {
    const val = Number.parseInt(match, 10);
    return val <= 999999 ? integerToFrench(val) : match;
  });

  // Clean extra horizontal whitespace while preserving paragraph breaks
  text = text
    .split('\n')
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').trim())
    .join('\n')
    .trim();

  return text;
}
