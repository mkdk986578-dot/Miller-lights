import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REAL_ROOT = fs.realpathSync(__dirname);

const CATALOGUE_PDF_MAP = Object.freeze({
    'indoor-lights': path.join(__dirname, 'private', 'catalogues', 'indoor-lights.pdf'),
    'outdoor-lights': path.join(__dirname, 'private', 'catalogues', 'outdoor-lights.pdf'),
    'strip-lights': path.join(__dirname, 'private', 'catalogues', 'strip-lights.pdf')
});

function serveCataloguePdf(req, res, pdfPath) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' });
        return res.end('Method Not Allowed');
    }

    if (!fs.existsSync(pdfPath)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Catalogue PDF not found');
    }

    const stat = fs.statSync(pdfPath);
    const totalSize = stat.size;
    const baseHeaders = {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'inline',
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'SAMEORIGIN',
        'X-Robots-Tag': 'noindex, nofollow',
        'Referrer-Policy': 'strict-origin-when-cross-origin'
    };

    const rangeHeader = req.headers.range;
    if (rangeHeader) {
        const match = /^bytes=(\d*)-(\d*)$/i.exec(String(rangeHeader).trim());
        if (!match || (!match[1] && !match[2])) {
            res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${totalSize}` });
            return res.end();
        }

        let start = match[1] ? Number.parseInt(match[1], 10) : 0;
        let end = match[2] ? Number.parseInt(match[2], 10) : totalSize - 1;
        if (!match[1] && match[2]) {
            const suffixLength = Number.parseInt(match[2], 10);
            start = Math.max(0, totalSize - suffixLength);
            end = totalSize - 1;
        }

        if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= totalSize) {
            res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${totalSize}` });
            return res.end();
        }

        end = Math.min(end, totalSize - 1);
        res.writeHead(206, {
            ...baseHeaders,
            'Content-Range': `bytes ${start}-${end}/${totalSize}`,
            'Content-Length': end - start + 1
        });
        if (req.method === 'HEAD') return res.end();
        return fs.createReadStream(pdfPath, { start, end }).pipe(res);
    }

    res.writeHead(200, {
        ...baseHeaders,
        'Content-Length': totalSize
    });
    if (req.method === 'HEAD') return res.end();
    return fs.createReadStream(pdfPath).pipe(res);
}

/**
 * Load key=value pairs from a local .env file into process.env
 * without overriding already-set environment variables.
 */
export function loadEnvFile(envPath) {
    const isProduction = String(process.env.NODE_ENV || '').toLowerCase() === 'production';
    const configuredPath = envPath || process.env.ENV_FILE_PATH;
    if (!configuredPath && isProduction) return;

    const resolvedEnvPath = path.resolve(
        configuredPath || path.join(__dirname, '.env')
    );
    if (isProduction) {
        const relativeEnvPath = path.relative(REAL_ROOT, resolvedEnvPath);
        if (
            relativeEnvPath === '' ||
            (!path.isAbsolute(relativeEnvPath) &&
                relativeEnvPath !== '..' &&
                !relativeEnvPath.startsWith(`..${path.sep}`))
        ) {
            throw new Error('Production environment files must be outside the web root.');
        }
    }

    if (!fs.existsSync(resolvedEnvPath)) return;
    const raw = fs.readFileSync(resolvedEnvPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx === -1) continue;
        const key = trimmed.slice(0, eqIdx).trim();
        let val = trimmed.slice(eqIdx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
        }
        if (key && process.env[key] === undefined) {
            process.env[key] = val;
        }
    }
}

loadEnvFile();

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.pdf': 'application/pdf',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.avif': 'image/avif',
    '.xml': 'application/xml; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.wasm': 'application/wasm',
    '.woff2': 'font/woff2'
};

const SECURITY_HEADERS = Object.freeze({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin'
});

const HTML_CSP = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net",
    "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com",
    "font-src 'self' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com data:",
    "img-src 'self' data: blob:",
    "worker-src 'self' blob:",
    "frame-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'self'",
    "form-action 'self'"
].join('; ');

const BLOCKED_TOP_DIRS = new Set(['private', 'node_modules', 'scripts', 'tests']);
const BLOCKED_FILES = new Set(['server.js', 'package.json', 'package-lock.json', '.gitignore']);

const COMPRESSIBLE_EXTS = new Set(['.html', '.css', '.js', '.mjs', '.json', '.xml', '.txt', '.svg']);

function getCacheControlForExt(ext) {
    if (['.webp', '.avif', '.png', '.jpg', '.jpeg', '.ico', '.woff2'].includes(ext)) {
        return 'public, max-age=604800, stale-while-revalidate=86400';
    }
    if (['.css', '.js', '.mjs', '.svg'].includes(ext)) {
        return 'public, max-age=86400, stale-while-revalidate=3600';
    }
    if (['.html', '.xml', '.txt'].includes(ext)) {
        return 'public, max-age=300';
    }
    return 'public, max-age=3600';
}

/**
 * Create an HTTP server serving the static Miller Lights website and catalogue PDFs.
 */
export function createAppServer(options = {}) {
    const config = options.config || process.env;
    function positiveInteger(value, fallback, max, name) {
        if (value === undefined || value === '') return fallback;
        const parsed = Number(value);
        if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > max) {
            throw new RangeError(`${name} must be an integer between 1 and ${max}.`);
        }
        return parsed;
    }

    const maxConnections = positiveInteger(options.maxConnections ?? config.MAX_CONNECTIONS, 500, 10000, 'MAX_CONNECTIONS');

    const trustProxy = String(config.TRUST_PROXY || '').toLowerCase() === 'true';

    const server = http.createServer((req, res) => {
        let urlPath;
        try {
            urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
        } catch {
            res.writeHead(400, {
                'Content-Type': 'text/plain; charset=utf-8',
                ...SECURITY_HEADERS,
                'X-Robots-Tag': 'noindex, nofollow'
            });
            return res.end('Bad Request');
        }

        if (urlPath.startsWith('/api/catalogue-pdf/')) {
            const category = urlPath.slice('/api/catalogue-pdf/'.length);
            if (Object.prototype.hasOwnProperty.call(CATALOGUE_PDF_MAP, category)) {
                return serveCataloguePdf(req, res, CATALOGUE_PDF_MAP[category]);
            }
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            return res.end('Not Found');
        }

        if (req.method !== 'GET' && req.method !== 'HEAD') {
            res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
            return res.end('Method Not Allowed');
        }

        const safeRelPath = path.normalize(urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, ''));
        const segments = safeRelPath.split(path.sep);
        const topDir = segments[0];
        const hasDotSegment = segments.some((seg) => seg.startsWith('.'));
        if (
            safeRelPath.startsWith('..') ||
            hasDotSegment ||
            BLOCKED_FILES.has(safeRelPath) ||
            BLOCKED_TOP_DIRS.has(topDir)
        ) {
            res.writeHead(403, {
                'Content-Type': 'text/plain; charset=utf-8',
                ...SECURITY_HEADERS,
                'X-Robots-Tag': 'noindex, nofollow'
            });
            return res.end('Forbidden');
        }

        let filePath = path.join(__dirname, safeRelPath);
        const relativeFilePath = path.relative(__dirname, filePath);
        if (
            path.isAbsolute(relativeFilePath) ||
            relativeFilePath === '..' ||
            relativeFilePath.startsWith(`..${path.sep}`) ||
            !fs.existsSync(filePath) ||
            fs.statSync(filePath).isDirectory()
        ) {
            const notFoundPath = path.join(__dirname, '404.html');
            if (fs.existsSync(notFoundPath)) {
                const body404 = fs.readFileSync(notFoundPath);
                res.writeHead(404, {
                    'Content-Type': 'text/html; charset=utf-8',
                    ...SECURITY_HEADERS,
                    'Content-Security-Policy': HTML_CSP,
                    'X-Robots-Tag': 'noindex, nofollow'
                });
                return res.end(req.method === 'HEAD' ? undefined : body404);
            }
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS, 'X-Robots-Tag': 'noindex, nofollow' });
            return res.end('Not Found');
        }

        let realFilePath;
        try {
            realFilePath = fs.realpathSync(filePath);
        } catch {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS, 'X-Robots-Tag': 'noindex, nofollow' });
            return res.end('Not Found');
        }
        const realRelativePath = path.relative(REAL_ROOT, realFilePath);
        if (
            path.isAbsolute(realRelativePath) ||
            realRelativePath === '..' ||
            realRelativePath.startsWith(`..${path.sep}`)
        ) {
            res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS, 'X-Robots-Tag': 'noindex, nofollow' });
            return res.end('Forbidden');
        }
        filePath = realFilePath;

        const ext = path.extname(filePath).toLowerCase();
        const headers = {
            'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
            'Cache-Control': getCacheControlForExt(ext),
            ...SECURITY_HEADERS
        };
        if (ext === '.html') {
            headers['Content-Security-Policy'] = HTML_CSP;
        }
        const forwardedProto = trustProxy
            ? String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase()
            : '';
        if (req.socket.encrypted || forwardedProto === 'https') {
            headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
        }

        const acceptEncoding = String(req.headers['accept-encoding'] || '');
        if (COMPRESSIBLE_EXTS.has(ext)) {
            headers.Vary = 'Accept-Encoding';
            if (/\bbr\b/i.test(acceptEncoding)) {
                headers['Content-Encoding'] = 'br';
                res.writeHead(200, headers);
                if (req.method === 'HEAD') return res.end();
                return fs.createReadStream(filePath).pipe(zlib.createBrotliCompress()).pipe(res);
            }
            if (/\bgzip\b/i.test(acceptEncoding)) {
                headers['Content-Encoding'] = 'gzip';
                res.writeHead(200, headers);
                if (req.method === 'HEAD') return res.end();
                return fs.createReadStream(filePath).pipe(zlib.createGzip()).pipe(res);
            }
        }

        res.writeHead(200, headers);
        if (req.method === 'HEAD') {
            return res.end();
        }
        fs.createReadStream(filePath).pipe(res);
    });

    server.maxConnections = maxConnections;
    server.maxHeadersCount = 100;
    server.requestTimeout = 30000;
    server.headersTimeout = 15000;
    server.keepAliveTimeout = 5000;
    server.timeout = 30000;
    return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
    const port = Number(process.env.PORT || 3000);
    const server = createAppServer();
    server.listen(port, () => {
        console.log(`Miller Lights server running at http://localhost:${port}`);
    });
}
