import { timingSafeEqual } from 'node:crypto';
import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import { CONFIG, type Config } from '../config';

const LOCAL = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/** HTTP Basic auth for the PIOLET back office (user « piolet »). No password configured = page closed. */
@Injectable()
export class AdminAuthGuard implements CanActivate {
  constructor(@Inject(CONFIG) private readonly config: Config) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const res = context.switchToHttp().getResponse<Response>();
    // The config refuses this option outside fake mode.
    if (this.config.ADMIN_WITHOUT_LOGIN === 'true' && LOCAL.has(req.socket.remoteAddress ?? ''))
      return true;
    const password = this.config.PIOLET_ADMIN_PASSWORD;
    if (password && this.matches(req.headers.authorization, password)) return true;
    res.setHeader('WWW-Authenticate', 'Basic realm="PIOLET", charset="UTF-8"');
    res
      .status(401)
      .send(password ? 'Identifiants requis.' : 'Page fermée : définissez PIOLET_ADMIN_PASSWORD.');
    return false;
  }

  private matches(header: string | undefined, password: string) {
    if (!header?.startsWith('Basic ')) return false;
    const [user, ...rest] = Buffer.from(header.slice(6), 'base64').toString('utf8').split(':');
    const given = Buffer.from(rest.join(':'));
    const expected = Buffer.from(password);
    return (
      user === 'piolet' && given.length === expected.length && timingSafeEqual(given, expected)
    );
  }
}
