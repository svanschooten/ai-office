/** Protections in front of every request (ticket 053). */
import type { NextFunction, Request, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { ApiError, errorBody } from './errors';
import { isLoopbackAddress } from './guards';

type Middleware = (req: Request, res: Response, next: NextFunction) => void;

/**
 * Security headers; HSTS only on connections that came over TLS: our own, or
 * a TLS proxy's (`trusts`) that says it used TLS. A local web server whose
 * forwarded address is believed is no such proxy: its word alone would pin
 * HTTPS on browsers, self-signed certificates and all, for a year.
 */
export function securityHeaders(
  trusts: (address: string, hop: number) => boolean = () => false
): Middleware {
  const plain = helmet({ strictTransportSecurity: false });
  const secure = helmet({
    strictTransportSecurity: { maxAge: 365 * 24 * 60 * 60 },
  });
  return (req, res, next) => {
    const address = req.socket.remoteAddress;
    const overTls =
      'encrypted' in req.socket ||
      (req.secure && address !== undefined && trusts(address, 0));
    (overTls ? secure : plain)(req, res, next);
  };
}

/**
 * With a proxy terminating TLS, plain HTTP is only for that proxy and this
 * machine: anyone else would send their token in the clear.
 */
export function proxyOnly(
  trusts: (address: string, hop: number) => boolean
): Middleware {
  return (req, res, next) => {
    const address = req.socket.remoteAddress;
    if (
      address === undefined ||
      isLoopbackAddress(address) ||
      trusts(address, 0)
    ) {
      next();
      return;
    }
    const error = new ApiError(
      'forbidden',
      'Connect through the TLS proxy, not to the daemon itself'
    );
    res.status(error.status).json(errorBody(error));
  };
}

const ALLOWED_HEADERS =
  'Authorization, Content-Type, X-Requested-With, If-Match, If-None-Match, Last-Event-ID';

/** Browser pages of the listed origins may call the API; no others. */
export function cors(origins: readonly string[]): Middleware {
  const allowed = new Set(origins);
  return (req, res, next) => {
    const { origin } = req.headers;
    if (allowed.size > 0) res.vary('Origin');
    if (origin === undefined || !allowed.has(origin)) {
      next();
      return;
    }
    // Only an origin from the configured list gets here
    // nosemgrep: cors-misconfiguration
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Expose-Headers', 'ETag, Retry-After');
    // The browser's question before the request: it carries no credentials
    if (
      req.method === 'OPTIONS' &&
      req.headers['access-control-request-method'] !== undefined
    ) {
      res.setHeader(
        'Access-Control-Allow-Methods',
        'GET, POST, PUT, PATCH, DELETE'
      );
      res.setHeader('Access-Control-Allow-Headers', ALLOWED_HEADERS);
      res.setHeader('Access-Control-Max-Age', '600');
      res.status(204).end();
      return;
    }
    next();
  };
}

/** Count a request against its token; rejects when it asks too much. */
export type Throttle = (
  req: Request,
  res: Response,
  tokenId: string
) => Promise<void>;

/** At most `perMinute` requests per token; 0 for no limit. */
export function tokenThrottle(perMinute: number): Throttle {
  if (perMinute === 0) return () => Promise.resolve();
  const limiter = rateLimit({
    windowMs: 60_000,
    limit: perMinute,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (_req, res) => (res as Response).locals['tokenId'] as string,
    handler: (_req, _res, next) => {
      next(new ApiError('rate_limited', 'Too many requests: slow down'));
    },
  });
  return (req, res, tokenId) => {
    res.locals['tokenId'] = tokenId;
    return new Promise((resolve, reject) => {
      void limiter(req, res, (error?: unknown) => {
        if (error === undefined) resolve();
        else reject(error as Error);
      });
    });
  };
}
