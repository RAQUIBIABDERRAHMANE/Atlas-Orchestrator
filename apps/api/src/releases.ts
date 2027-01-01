import { ConflictException, Controller, Get, HttpCode, Inject, Injectable, type OnModuleDestroy, Post } from '@nestjs/common';
import { type Releases, tr, VERSION } from '@atlas/shared';
import { z } from 'zod';
import { Live } from './live.js';
import { SettingsService } from './settings.js';

export interface ReleaseSource {
  repository: string | null;
  /** The address that tells the latest version. Another one in tests. */
  url?: string;
}
export const RELEASE_SOURCE = Symbol('RELEASE_SOURCE');

const DAY = 86_400_000;
const answer = z.object({ tag_name: z.string().regex(/^v?\d{1,6}\.\d{1,6}\.\d{1,6}$/), html_url: z.string().max(500) });
const numbers = (version: string) => version.replace(/^v/, '').split('.').map(Number);
export function isNewer(version: string, than: string) {
  const [a, b] = [numbers(version), numbers(than)];
  const i = a.findIndex((n, at) => n !== b[at]);
  return i >= 0 && a[i]! > b[i]!;
}

/** Says when a new version is out. It asks GitHub once a day, only after the owner said yes, and sends nothing about them. It installs nothing. */
@Injectable()
export class ReleasesService implements OnModuleDestroy {
  private timer: NodeJS.Timeout | undefined;
  private latest: { version: string; url: string } | null = null;
  private checkedAt: string | null = null;
  private error: string | null = null;
  private tried = 0;
  private running: Promise<void> | null = null;
  private readonly abort = new AbortController();

  constructor(
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(Live) private readonly pages: Live,
    @Inject(RELEASE_SOURCE) private readonly source: ReleaseSource,
  ) {}

  start() {
    if (!this.source.repository) return;
    const look = () => {
      if (this.allowed() && Date.now() - this.tried >= DAY) void this.look();
    };
    look();
    this.timer = setInterval(look, 3_600_000);
    this.timer.unref();
  }
  async onModuleDestroy() {
    clearInterval(this.timer);
    this.abort.abort();
    await this.running;
  }
  private allowed = () => this.settings.get().values.checkReleases === true;

  get(): Releases {
    const { repository } = this.source;
    const latest = repository && this.allowed() && this.latest && isNewer(this.latest.version, VERSION) ? this.latest : null;
    return { version: VERSION, repository, latest, checkedAt: this.checkedAt, error: this.error };
  }

  async check(): Promise<Releases> {
    if (!this.source.repository) throw new ConflictException(tr('Cette version d’Atlas n’est publiée nulle part.'));
    if (!this.allowed()) throw new ConflictException(tr('La recherche de nouvelles versions est désactivée.'));
    await this.look();
    return this.get();
  }

  private look() {
    return (this.running ??= this.ask().finally(() => (this.running = null)));
  }
  private async ask() {
    this.tried = Date.now();
    const { repository, url = `https://api.github.com/repos/${repository}/releases/latest` } = this.source;
    try {
      const res = await fetch(url, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'atlas' }, redirect: 'error', signal: AbortSignal.any([AbortSignal.timeout(10_000), this.abort.signal]) });
      if (!res.ok) throw new Error(String(res.status));
      const { tag_name, html_url } = answer.parse(await res.json());
      if (!html_url.startsWith(`https://github.com/${repository}/releases/`)) throw new Error('address');
      this.latest = { version: tag_name.replace(/^v/, ''), url: html_url };
      this.checkedAt = new Date().toISOString();
      this.error = null;
    } catch {
      // Without the Internet, Atlas works the same. Only the settings page says it.
      this.error = tr('GitHub n’a pas répondu. Atlas réessaiera demain.');
    }
    if (!this.abort.signal.aborted) this.pages.changed();
  }
}

@Controller('api/releases')
export class ReleasesController {
  constructor(@Inject(ReleasesService) private readonly releases: ReleasesService) {}
  @Get()
  get() {
    return this.releases.get();
  }
  @Post('check')
  @HttpCode(200)
  check() {
    return this.releases.check();
  }
}
