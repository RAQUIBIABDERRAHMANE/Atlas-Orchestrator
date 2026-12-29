import { Controller, Get, Inject, Injectable, type OnModuleDestroy, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';

/** Tells open pages that something changed; they then ask for what they show. Also knows whether a page is open. */
@Injectable()
export class Live implements OnModuleDestroy {
  private readonly clients = new Set<Response>();
  private readonly watchers: (() => void)[] = [];
  private readonly listeners: ((byOwner: boolean) => void)[] = [];
  private byOwner = false;
  private pending: NodeJS.Timeout | undefined;
  private beat: NodeJS.Timeout | undefined;
  private leaving: NodeJS.Timeout | undefined;
  /** Long enough for a reload or a short network cut. */
  graceMs = 60_000;

  get open() {
    return this.clients.size;
  }
  /** `then` runs after each burst of changes, page open or not. */
  onChange(then: (byOwner: boolean) => void) {
    this.listeners.push(then);
  }
  /** `then` runs when the last page has been closed for a while. */
  onClosed(then: () => void) {
    this.watchers.push(then);
  }

  /** At most four times a second, however fast an agent writes. */
  changed(byOwner = false) {
    this.byOwner ||= byOwner;
    this.pending ??= setTimeout(() => {
      this.pending = undefined;
      for (const c of this.clients) c.write('event: change\ndata: {}\n\n');
      const owner = this.byOwner;
      this.byOwner = false;
      for (const then of this.listeners) then(owner);
    }, 250);
  }

  add(req: Request, res: Response) {
    // no-transform: the web server must not hold the stream back to compress it.
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' });
    res.write('retry: 2000\n\n');
    this.clients.add(res);
    clearTimeout(this.leaving);
    // Also how a closed connection is noticed.
    this.beat ??= setInterval(() => this.clients.forEach((c) => c.write(': \n\n')), 15_000).unref();
    let gone = false;
    const leave = () => {
      if (gone) return;
      gone = true;
      this.clients.delete(res);
      if (this.clients.size) return;
      clearTimeout(this.leaving);
      this.leaving = setTimeout(() => !this.clients.size && this.watchers.forEach((w) => w()), this.graceMs).unref();
    };
    req.on('close', leave);
    res.on('close', leave);
    res.on('error', leave);
  }

  onModuleDestroy() {
    clearTimeout(this.pending);
    clearTimeout(this.leaving);
    clearInterval(this.beat);
    this.watchers.length = 0;
    this.listeners.length = 0;
    this.clients.forEach((c) => c.end());
  }
}

@Controller('api/live')
export class LiveController {
  constructor(@Inject(Live) private readonly live: Live) {}
  @Get()
  stream(@Req() req: Request, @Res() res: Response) {
    this.live.add(req, res);
  }
}
