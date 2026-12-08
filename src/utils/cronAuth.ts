/**
 * Who may call /api/cron and /admin: whoever sends CRON_SECRET, as `Authorization: Bearer <secret>` or (cron only)
 * `x-cron-secret: <secret>`.
 *
 * Without CRON_SECRET these routes are open only on a developer's machine. On a deployed Tina (NODE_ENV=production, or
 * any Azure App Service, which sets WEBSITE_SITE_NAME whether or not NODE_ENV is set) they refuse everyone. TTTFG-5935's
 * security review, 8 Dec 2026: the claim link put this app on a public domain, and the old check let everyone in when
 * NODE_ENV wasn't "production".
 */
import crypto from 'crypto';
import type { Request } from 'express';

export function deployed(env: NodeJS.ProcessEnv = process.env): boolean {
    return env.NODE_ENV === 'production' || !!env.WEBSITE_SITE_NAME;
}

function same(a: string, b: string): boolean {
    const x = Buffer.from(a), y = Buffer.from(b);
    return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export function cronAuthorized(req: Pick<Request, 'header'>, o: { allowHeader?: boolean } = {}, env: NodeJS.ProcessEnv = process.env): boolean {
    const secret = env.CRON_SECRET?.trim();
    if (!secret) return !deployed(env);
    if (same(req.header('authorization') || '', `Bearer ${secret}`)) return true;
    return !!o.allowHeader && same(req.header('x-cron-secret') || '', secret);
}
