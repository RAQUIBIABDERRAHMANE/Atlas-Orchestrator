import { tr } from '@atlas/shared';

const mask = (text: string, patterns: RegExp[]) => patterns.reduce((t, pattern) => t.replace(pattern, tr('[masqué]')), text);

const KEYS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(?:sk-|gh[pousr]_|github_pat_|glpat-|xox[abprs]-|AIza|ya29\.|AKIA|hf_|npm_)[\w-]{12,}/g,
  /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,}/g,
  /(?<=:\/\/[^\s:/@]+:)[^\s@/]+(?=@)/g,
  // A token alone in an address.
  /(?<=https?:\/\/)[^\s:/@]{20,}(?=@)/g,
];
const LABELLED = /(?<=\b(?:password|passwd|mot de passe|secret|token|api[_ -]?key)\b["'*`]*\s*[:=]\s*["'`]?)[^\s"'`]{6,}/gi;

/** Masks well-known key shapes only. Safe on documents: "Token : obligatoire" stays as written. */
export const maskKeys = (text: string) => mask(text, KEYS);

/** Also masks whatever follows "password:" and the like. For notes and error output, where hiding too much is harmless. */
export const redact = (text: string) => mask(text, [...KEYS, LABELLED]);

/** Values Atlas itself received as secrets, whatever they look like. */
const OWN = Object.entries(process.env).filter(([k, v]) => v && v.length >= 10 && /TOKEN|SECRET|PASSW|API_?KEY|PRIVATE_?KEY|CREDENTIAL/i.test(k)).map(([, v]) => v!);
/** For agent output, which can print anything it finds. */
export const redactLog = (text: string) => OWN.reduce((t, secret) => t.replaceAll(secret, tr('[masqué]')), redact(text));
