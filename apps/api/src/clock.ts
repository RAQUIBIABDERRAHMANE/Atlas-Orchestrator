import { execFileSync } from 'node:child_process';

/** The zone Node should use when it disagrees with the PC; null when there is nothing to correct. Minutes ahead of UTC. */
export function zoneFor(pc: number, node: number): string | null {
  if (pc === node || pc % 60 !== 0 || Math.abs(pc) > 14 * 60) return null;
  const hours = pc / 60;
  // In these names the sign is the other way round.
  return hours === 0 ? 'Etc/GMT' : `Etc/GMT${hours > 0 ? '-' : '+'}${Math.abs(hours)}`;
}

/**
 * Node brings its own time zone rules, and they can be older than those of Windows: for some countries they are an
 * hour apart. Atlas would then print hours the owner does not see on their PC, and misread "try again at 5:00 PM" from Codex.
 * Corrected only when they disagree, so that summer time keeps working everywhere else.
 */
if (process.platform === 'win32' && !process.env.TZ) {
  try {
    const said = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '[int][TimeZoneInfo]::Local.GetUtcOffset([DateTime]::Now).TotalMinutes'], { encoding: 'utf8', timeout: 10_000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const zone = /^-?\d+$/.test(said) ? zoneFor(Number(said), -new Date().getTimezoneOffset()) : null;
    if (zone) Object.assign(process.env, { TZ: zone, ATLAS_CLOCK: 'corrected' });
  } catch {
    // Node's own rules, then.
  }
}
