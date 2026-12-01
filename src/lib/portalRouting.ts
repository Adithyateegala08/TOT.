export type PortalMode = 'all' | 'patient' | 'tokens' | 'reception' | 'management';

export const RECEPTION_ACCESS_ID = '100';
export const RECEPTION_DESK_NUMBERS = ['100', '101', '102'] as const;
export const RECEPTION_DESK_PASSWORDS: Record<string, string> = {
  '100': '200',
  '101': '201',
  '102': '202',
};

export function getExpectedDeskPassword(deskNumber: string): string {
  const clean = deskNumber.trim();
  if (RECEPTION_DESK_PASSWORDS[clean]) {
    return RECEPTION_DESK_PASSWORDS[clean];
  }
  const numeric = Number(clean);
  if (Number.isInteger(numeric) && numeric >= 100 && numeric < 200) {
    return String(numeric + 100);
  }
  return '200';
}

function sha256PureJs(message: string): string {
  const bytes = new TextEncoder().encode(message);
  const k = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let i = 0; i < paddedLen; i += 64) {
    for (let j = 0; j < 16; j++) w[j] = view.getUint32(i + j * 4, false);
    for (let j = 16; j < 64; j++) {
      const s0 = rotr(w[j - 15], 7) ^ rotr(w[j - 15], 18) ^ (w[j - 15] >>> 3);
      const s1 = rotr(w[j - 2], 17) ^ rotr(w[j - 2], 19) ^ (w[j - 2] >>> 10);
      w[j] = (w[j - 16] + s0 + w[j - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let j = 0; j < 64; j++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + S1 + ch + k[j] + w[j]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }
  return Array.from(h, (val) => val.toString(16).padStart(8, '0')).join('');
}

export async function hashDeskPassword(deskNumber: string, password: string): Promise<string> {
  const input = `TOT_DESK|${deskNumber.trim()}|${password.trim()}`;
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) {
    const data = new TextEncoder().encode(input);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return sha256PureJs(input);
}

export async function verifyDeskPasswordWithHash(params: {
  deskNumber: string;
  enteredPassword: string;
  storedHash?: string | null;
}): Promise<boolean> {
  const { deskNumber, enteredPassword, storedHash } = params;
  const cleanEntered = enteredPassword.trim();
  if (!cleanEntered) return false;
  if (storedHash && /^[a-f0-9]{64}$/i.test(storedHash)) {
    const computed = await hashDeskPassword(deskNumber, cleanEntered);
    return computed.toLowerCase() === storedHash.toLowerCase();
  }
  return cleanEntered === getExpectedDeskPassword(deskNumber);
}

export interface PortalRouteParams {
  portalMode: PortalMode;
  deskId: string | null;
}

export function getPortalRouteParams(): PortalRouteParams {
  if (typeof window === 'undefined') {
    return { portalMode: 'all', deskId: null };
  }
  const params = new URLSearchParams(window.location.search);
  const rawPortal = params.get('portal')?.toLowerCase();
  const queryDeskId = params.get('id')?.trim() || null;

  if (rawPortal === 'patient' || rawPortal === 'doctor') {
    return { portalMode: 'patient', deskId: null };
  }
  if (rawPortal === 'tokens' || rawPortal === 'token' || rawPortal === 'bookings') {
    return { portalMode: 'tokens', deskId: null };
  }
  if (rawPortal === 'reception') {
    return { portalMode: 'reception', deskId: queryDeskId };
  }
  if (rawPortal === 'management') {
    return { portalMode: 'management', deskId: null };
  }

  const pathname = window.location.pathname.replace(/\/+$/, '').toLowerCase();
  if (pathname === '/patient' || pathname === '/doctor') {
    return { portalMode: 'patient', deskId: null };
  }
  if (pathname === '/tokens' || pathname === '/my-tokens' || pathname === '/bookings') {
    return { portalMode: 'tokens', deskId: null };
  }
  if (pathname === '/management' || pathname === '/hospital-management') {
    return { portalMode: 'management', deskId: null };
  }
  if (
    pathname === '/reception' ||
    pathname === '/reception-board' ||
    pathname === '/reception-desk' ||
    pathname === '/reception-apply' ||
    pathname === '/apply' ||
    pathname === '/desk' ||
    pathname.startsWith('/reception/') ||
    pathname.startsWith('/desk/')
  ) {
    let seg: string | null = null;
    if (pathname.startsWith('/reception/')) {
      const candidate = pathname.slice('/reception/'.length).split('/')[0]?.trim() || '';
      if (candidate && candidate !== 'apply') {
        seg = candidate;
      }
    } else if (pathname.startsWith('/desk/')) {
      const candidate = pathname.slice('/desk/'.length).split('/')[0]?.trim() || '';
      if (candidate && candidate !== 'apply') {
        seg = candidate;
      }
    }
    return { portalMode: 'reception', deskId: queryDeskId || seg };
  }

  return { portalMode: 'all', deskId: null };
}

export function buildPortalUrl(
  baseOrigin: string,
  portal: 'patient' | 'tokens' | 'reception' | 'management',
  idParam?: string
): string {
  const cleanOrigin = baseOrigin.replace(/\/$/, '');
  if (portal === 'patient') {
    return `${cleanOrigin}/?portal=patient`;
  }
  if (portal === 'tokens') {
    return `${cleanOrigin}/?portal=tokens`;
  }
  if (portal === 'management') {
    return `${cleanOrigin}/?portal=management`;
  }
  return idParam
    ? `${cleanOrigin}/?portal=reception&id=${encodeURIComponent(idParam)}`
    : `${cleanOrigin}/?portal=reception`;
}
