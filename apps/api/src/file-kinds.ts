import { type Attachment, tr } from '@atlas/shared';
import { maskKeys } from './redact.js';

/** Claude refuses larger images. */
const MAX_SIDE = 8000;
type Kind = { type: Attachment['type'] } | { problem: string };

const jpegSize = (b: Buffer): [number, number] | null => {
  for (let at = 2; at + 9 < b.length; ) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1]!;
    if (marker === 0xff) at++;
    else if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return [b.readUInt16BE(at + 7), b.readUInt16BE(at + 5)];
    else at += 2 + b.readUInt16BE(at + 2);
  }
  return null;
};
const webpSize = (b: Buffer): [number, number] | null => {
  if (b.length < 30) return null;
  const chunk = b.toString('latin1', 12, 16);
  if (chunk === 'VP8X') return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1];
  if (chunk === 'VP8L') return [(b.readUInt32LE(21) & 0x3fff) + 1, ((b.readUInt32LE(21) >>> 14) & 0x3fff) + 1];
  return chunk === 'VP8 ' ? [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff] : null;
};
const image = (type: Attachment['type'], size: [number, number] | null): Kind =>
  !size || !size[0] || !size[1] ? { problem: tr('Cette image est abîmée ou incomplète.') } : Math.max(...size) > MAX_SIDE ? { problem: tr`Image trop grande (${size[0]} × ${size[1]} points). Le maximum est de ${MAX_SIDE} points par côté.` } : { type };

/** The text of a file, or null when it is not one. Windows also writes text as UTF-16, with a mark at the start. */
export function textOf(b: Buffer): string | null {
  const wide = b[0] === 0xff && b[1] === 0xfe;
  try {
    const text = new TextDecoder(wide ? 'utf-16le' : 'utf-8', { fatal: true }).decode(b);
    return text.includes('\0') ? null : text;
  } catch {
    return null;
  }
}

/** Says what a file is from its content. A name proves nothing. */
export function kindOf(b: Buffer): Kind {
  if (b.length === 0) return { problem: tr('Ce fichier est vide.') };
  if (b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return image('image/png', b.length < 33 ? null : [b.readUInt32BE(16), b.readUInt32BE(20)]);
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return image('image/jpeg', jpegSize(b));
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return image('image/webp', webpSize(b));
  if (b.subarray(0, 1024).includes('%PDF-')) return b.includes('/Encrypt') ? { problem: tr('Ce PDF est protégé. Enregistre une copie sans protection, puis ajoute-la.') } : { type: 'application/pdf' };
  if (textOf(b) !== null) return { type: 'text/plain' };
  return { problem: tr('Format non pris en charge. Atlas accepte les images PNG, JPG et WebP, les PDF, et les fichiers de texte ou de code.') };
}

const NAMED = /(?:password|passwd|pwd|mot de passe|secret|token|api[_ -]?key|private[_ -]?key)[\w-]*["'`]?[ \t]*[:=][ \t]*["'`]?([^\s"'`,;(){}<>[\]]{6,})/gi;
/** To warn the owner, so it looks at the value: code full of « token: string » is no reason. */
export const mayHoldSecret = (text: string) => maskKeys(text) !== text || [...text.matchAll(NAMED)].some(([, value]) => /\d/.test(value!) && /[a-z]/i.test(value!) && !/^(?:process|import|os|env)\b|^\$/.test(value!));
