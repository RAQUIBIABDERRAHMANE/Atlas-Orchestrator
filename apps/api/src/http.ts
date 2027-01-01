import { type ArgumentsHost, BadRequestException, Catch, type ExceptionFilter, HttpException, Logger, type PipeTransform } from '@nestjs/common';
import { type ApiError, language, tr } from '@atlas/shared';
import type { NextFunction, Request, Response } from 'express';
import type { z } from 'zod';

/** Validates a body or query with a Zod schema. */
export class ZodPipe<T extends z.ZodType> implements PipeTransform<unknown, z.output<T>> {
  constructor(private readonly schema: T) {}
  transform(value: unknown): z.output<T> {
    const parsed = this.schema.safeParse(value);
    if (parsed.success) return parsed.data;
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) fields[String(issue.path[0] ?? '_')] ??= tr(issue.message);
    throw new BadRequestException({ message: tr('Certaines valeurs sont invalides.'), fields } satisfies ApiError);
  }
}

@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('Http');
  catch(error: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (error instanceof HttpException) {
      const body = error.getResponse();
      const { message, fields } = (typeof body === 'string' ? { message: body } : body) as ApiError;
      res.status(error.getStatus()).json({ message, ...(fields && { fields }) } satisfies ApiError);
      return;
    }
    // body-parser errors carry their own status (body too large, invalid JSON).
    const status = (error as { status?: unknown } | null)?.status;
    if (status === 413 || status === 400) {
      res.status(status).json({ message: status === 413 ? tr('Contenu trop volumineux.') : tr('Requête illisible.') } satisfies ApiError);
      return;
    }
    this.logger.error(error instanceof Error ? error.stack : String(error));
    res.status(500).json({ message: tr('Erreur interne. Le détail est dans le journal du serveur.') } satisfies ApiError);
  }
}

/**
 * Atlas has no login: it trusts whoever can reach it on this machine. A web page the owner visits must not be
 * able to do so, hence the Host check (DNS rebinding) and the Origin check (cross-site requests).
 */
export function localOnly(ports: number[]) {
  const hosts = new Set(ports.flatMap((p) => [`127.0.0.1:${p}`, `localhost:${p}`]));
  const origins = new Set([...hosts].map((h) => `http://${h}`));
  return (req: Request, res: Response, next: NextFunction) => {
    const forwarded = req.headers['x-forwarded-host'];
    const hostOk = hosts.has(req.headers.host ?? '') && (forwarded === undefined || hosts.has(String(forwarded)));
    const originOk = req.headers.origin === undefined || origins.has(req.headers.origin);
    // The island has no button to load itself again: it does when this changes.
    res.setHeader('x-atlas-language', language());
    if (hostOk && originOk) return next();
    res.status(403).json({ message: tr('Atlas répond uniquement aux requêtes locales.') } satisfies ApiError);
  };
}
