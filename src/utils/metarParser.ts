export type FlightCategory = 'VFR' | 'MVFR' | 'IFR' | 'LIFR';

export interface MetarCloudLayer {
  cover: string;
  base?: number | null;
}

export interface MetarReport {
  icaoId: string;
  rawOb: string;
  obsTime?: number | null;
  reportTime?: string | null;
  temp?: number | null;
  dewp?: number | null;
  wdir?: number | string | null;
  wspd?: number | null;
  wgst?: number | null;
  visib?: string | number | null;
  altim?: number | null;
  fltCat?: FlightCategory | null;
  wxString?: string | null;
  cover?: string | null;
  clouds?: MetarCloudLayer[];
}

export const ICAO_REGEX = /^[A-Z0-9]{3,4}$/;

function parseSignedTemp(token: string): number | null {
  const match = token.match(/^(M)?(\d{2})$/);
  if (!match) return null;
  const val = Number(match[2]);
  return match[1] ? -val : val;
}

function parseSmVisibility(token: string): number | null {
  const clean = token.replace(/SM$/, '');
  if (clean.startsWith('P')) {
    const n = Number(clean.slice(1));
    return Number.isFinite(n) ? n + 0.1 : null;
  }
  if (clean.startsWith('M')) {
    const n = parseSmVisibility(`${clean.slice(1)}SM`);
    return n !== null ? Math.max(0, n - 0.1) : null;
  }
  if (clean.includes('/')) {
    const [num, den] = clean.split('/').map(Number);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return num / den;
    }
    return null;
  }
  const n = Number(clean);
  return Number.isFinite(n) ? n : null;
}

function deriveFlightCategory(
  visSm: number | null,
  ceilingFt: number | null,
): FlightCategory | null {
  if (visSm === null && ceilingFt === null) return null;
  if ((ceilingFt !== null && ceilingFt < 500) || (visSm !== null && visSm < 1)) {
    return 'LIFR';
  }
  if ((ceilingFt !== null && ceilingFt < 1000) || (visSm !== null && visSm < 3)) {
    return 'IFR';
  }
  if ((ceilingFt !== null && ceilingFt <= 3000) || (visSm !== null && visSm <= 5)) {
    return 'MVFR';
  }
  return 'VFR';
}

const WIND_TOKEN_REGEX = /^(?:VRB|\d{3}|\/{3})(?:\d{2,3}|\/{2})(?:G\d{2,3})?(?:KT|MPS|KMH)$/;
const METERS_VIS_REGEX = /^(\d{4})(?:NDV|N|NE|E|SE|S|SW|W|NW)?$/;
const SM_VIS_REGEX = /^(?:[PM])?\d+(?:\/\d+)?SM$/;

export function extractRawVisibilityDisplay(rawOb: string): string | null {
  const clean = rawOb.trim().replace(/\s+/g, ' ');
  if (!clean) return null;

  const mainPart = clean.split(/\s+(?:RMK|TEMPO|BECMG|NOSIG)\b/)[0];
  const tokens = mainPart.split(' ');

  if (tokens.includes('CAVOK')) {
    return 'CAVOK';
  }

  let startIdx = tokens.findIndex((t) => WIND_TOKEN_REGEX.test(t));
  if (startIdx === -1) {
    startIdx = tokens.findIndex((t) => /^\d{6}Z$/.test(t));
  }
  const scanStart = startIdx >= 0 ? startIdx + 1 : 0;

  for (let i = scanStart; i < tokens.length; i++) {
    const token = tokens[i];

    // Stop once we reach clouds, temperature/dewpoint, or altimeter
    if (
      /^(?:FEW|SCT|BKN|OVC|VV)\d{3}/.test(token) ||
      /^(?:CLR|SKC|NSC|NCD)$/.test(token) ||
      /^M?\d{2}\/M?\d{2}$/.test(token) ||
      /^[QA]\d{4}$/.test(token)
    ) {
      break;
    }

    if (SM_VIS_REGEX.test(token)) {
      const body = token.replace(/SM$/, '');
      if (i > scanStart && /^\d+$/.test(tokens[i - 1]) && body.includes('/')) {
        return `${tokens[i - 1]} ${body} SM`;
      }
      if (body.startsWith('P')) {
        return `${body.slice(1)}+ SM`;
      }
      if (body.startsWith('M')) {
        return `<${body.slice(1)} SM`;
      }
      return `${body} SM`;
    }

    const metersMatch = token.match(METERS_VIS_REGEX);
    if (metersMatch) {
      return `${Number(metersMatch[1])} m`;
    }
  }

  return null;
}

export function parseRawMetar(rawInput: string, fallbackIcao: string): MetarReport | null {
  const rawOb = rawInput.trim().replace(/\s+/g, ' ');
  if (!rawOb) return null;

  const mainPart = rawOb.split(/\s+(?:RMK|TEMPO|BECMG|NOSIG)\b/)[0];
  const tokens = mainPart.split(' ');
  const icaoId =
    tokens.find((t) => ICAO_REGEX.test(t) && t !== 'METAR' && t !== 'SPECI') ??
    fallbackIcao.toUpperCase();

  let wdir: number | string | null = null;
  let wspd: number | null = null;
  let wgst: number | null = null;
  let visib: string | number | null = null;
  let visSm: number | null = null;
  let temp: number | null = null;
  let dewp: number | null = null;
  let altim: number | null = null;
  let cover: string | null = null;
  const clouds: MetarCloudLayer[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];

    const windMatch = token.match(/^(VRB|\d{3})(\d{2,3})(?:G(\d{2,3}))?(KT|MPS)$/);
    if (windMatch && wspd === null) {
      const unitScale = windMatch[4] === 'MPS' ? 1.94384 : 1;
      wdir = windMatch[1] === 'VRB' ? 'VRB' : Number(windMatch[1]);
      wspd = Math.round(Number(windMatch[2]) * unitScale);
      if (windMatch[3]) {
        wgst = Math.round(Number(windMatch[3]) * unitScale);
      }
      continue;
    }

    if (token === 'CAVOK') {
      cover = 'CAVOK';
      visib = 'CAVOK';
      visSm = 10;
      continue;
    }

    const metersMatch = token.match(METERS_VIS_REGEX);
    if (metersMatch && wspd !== null && visib === null && i > 1) {
      const meters = Number(metersMatch[1]);
      visib = `${meters} m`;
      visSm = meters === 9999 ? 6.2 : meters / 1609.344;
      continue;
    }

    if (SM_VIS_REGEX.test(token) && visib === null) {
      let parsedSm = parseSmVisibility(token);
      if (i > 0 && /^\d+$/.test(tokens[i - 1]) && token.includes('/')) {
        const whole = Number(tokens[i - 1]);
        if (parsedSm !== null && Number.isFinite(whole)) {
          parsedSm = whole + parsedSm;
          visib = `${whole} ${token.replace(/SM$/, '')} SM`;
        }
      } else {
        const body = token.replace(/SM$/, '');
        visib = body.startsWith('P')
          ? `${body.slice(1)}+ SM`
          : body.startsWith('M')
            ? `<${body.slice(1)} SM`
            : `${body} SM`;
      }
      visSm = parsedSm;
      continue;
    }

    const cloudMatch = token.match(/^(FEW|SCT|BKN|OVC|VV)(\d{3})/);
    if (cloudMatch) {
      const layerCover = cloudMatch[1];
      const base = Number(cloudMatch[2]) * 100;
      clouds.push({ cover: layerCover, base });
      cover = layerCover;
      continue;
    }
    if ((token === 'CLR' || token === 'SKC' || token === 'NSC' || token === 'NCD') && !cover) {
      cover = token;
      continue;
    }

    const tempMatch = token.match(/^(M?\d{2})\/(M?\d{2})$/);
    if (tempMatch && temp === null) {
      temp = parseSignedTemp(tempMatch[1]);
      dewp = parseSignedTemp(tempMatch[2]);
      continue;
    }

    const qnhMatch = token.match(/^Q(\d{4})$/);
    if (qnhMatch && altim === null) {
      altim = Number(qnhMatch[1]);
      continue;
    }
    const inhgMatch = token.match(/^A(\d{4})$/);
    if (inhgMatch && altim === null) {
      altim = Math.round((Number(inhgMatch[1]) / 100) * 33.8639 * 10) / 10;
      continue;
    }
  }

  let ceilingFt: number | null = null;
  for (const layer of clouds) {
    if (
      (layer.cover === 'BKN' || layer.cover === 'OVC' || layer.cover === 'VV') &&
      typeof layer.base === 'number'
    ) {
      ceilingFt = ceilingFt === null ? layer.base : Math.min(ceilingFt, layer.base);
    }
  }

  const fltCat = deriveFlightCategory(visSm, ceilingFt);

  return {
    icaoId,
    rawOb,
    obsTime: null,
    reportTime: null,
    temp,
    dewp,
    wdir,
    wspd,
    wgst,
    visib,
    altim,
    fltCat,
    wxString: null,
    cover,
    clouds,
  };
}
