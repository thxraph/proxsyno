/**
 * Package Center catalog: a curated, hardcoded set of docker-compose app
 * templates. Each entry renders a compose file from two validated knobs — a host
 * port and a data path — and generates any required secrets internally with
 * node:crypto (so no secret is ever accepted from, or logged by, the client).
 *
 * The rendered YAML only ever embeds:
 *   - a numeric port (route-validated 1..65535),
 *   - a data path (route-validated to a safe absolute-path charset, no quotes),
 *   - generated secrets (hex — YAML- and shell-safe).
 * so values can be placed in double-quoted YAML scalars without escaping.
 */
import { randomBytes } from "node:crypto";

export interface CatalogAppMeta {
  slug: string;
  name: string;
  description: string;
  category: string;
  /** Container port the app listens on (shown as the default host port). */
  defaultPort: number;
  /** Suggested data directory inside the guest. */
  defaultDataPath: string;
  /** One-line operational note (optional). */
  notes?: string;
}

export interface RenderResult {
  compose: string;
  /** User-facing credentials to surface once after install (label → value). */
  secrets: Record<string, string>;
}

interface CatalogApp extends CatalogAppMeta {
  render(port: number, dataPath: string): RenderResult;
}

/** A YAML/shell-safe random token (hex). */
function token(bytes = 24): string {
  return randomBytes(bytes).toString("hex");
}

const APPS: CatalogApp[] = [
  {
    slug: "jellyfin",
    name: "Jellyfin",
    description: "Free software media system — stream your movies, shows and music.",
    category: "Media",
    defaultPort: 8096,
    defaultDataPath: "/opt/proxsyno-apps/jellyfin",
    render: (port, dataPath) => ({
      secrets: {},
      compose: `services:
  jellyfin:
    image: jellyfin/jellyfin:latest
    container_name: jellyfin
    restart: unless-stopped
    ports:
      - "${port}:8096"
    volumes:
      - "${dataPath}/config:/config"
      - "${dataPath}/cache:/cache"
`,
    }),
  },
  {
    slug: "vaultwarden",
    name: "Vaultwarden",
    description: "Lightweight Bitwarden-compatible password manager server.",
    category: "Security",
    defaultPort: 8080,
    defaultDataPath: "/opt/proxsyno-apps/vaultwarden",
    render: (port, dataPath) => ({
      secrets: {},
      compose: `services:
  vaultwarden:
    image: vaultwarden/server:latest
    container_name: vaultwarden
    restart: unless-stopped
    ports:
      - "${port}:80"
    volumes:
      - "${dataPath}/data:/data"
`,
    }),
  },
  {
    slug: "uptime-kuma",
    name: "Uptime Kuma",
    description: "Self-hosted uptime monitoring with status pages and alerts.",
    category: "Monitoring",
    defaultPort: 3001,
    defaultDataPath: "/opt/proxsyno-apps/uptime-kuma",
    render: (port, dataPath) => ({
      secrets: {},
      compose: `services:
  uptime-kuma:
    image: louislam/uptime-kuma:1
    container_name: uptime-kuma
    restart: unless-stopped
    ports:
      - "${port}:3001"
    volumes:
      - "${dataPath}/data:/app/data"
`,
    }),
  },
  {
    slug: "nextcloud",
    name: "Nextcloud",
    description: "Self-hosted file sync and share (SQLite single-container setup).",
    category: "Files",
    defaultPort: 8081,
    defaultDataPath: "/opt/proxsyno-apps/nextcloud",
    notes: "Uses the built-in SQLite database — fine for a few users; add a DB for scale.",
    render: (port, dataPath) => ({
      secrets: {},
      compose: `services:
  nextcloud:
    image: nextcloud:latest
    container_name: nextcloud
    restart: unless-stopped
    ports:
      - "${port}:80"
    volumes:
      - "${dataPath}/html:/var/www/html"
`,
    }),
  },
  {
    slug: "paperless-ngx",
    name: "Paperless-ngx",
    description: "Scan, index and archive your documents with full-text search.",
    category: "Documents",
    defaultPort: 8000,
    defaultDataPath: "/opt/proxsyno-apps/paperless-ngx",
    render: (port, dataPath) => {
      const secretKey = token(32);
      const adminPassword = token(12);
      return {
        secrets: { "Admin username": "admin", "Admin password": adminPassword },
        compose: `services:
  broker:
    image: docker.io/library/redis:7
    container_name: paperless-broker
    restart: unless-stopped
    volumes:
      - "${dataPath}/redis:/data"
  webserver:
    image: ghcr.io/paperless-ngx/paperless-ngx:latest
    container_name: paperless
    restart: unless-stopped
    depends_on:
      - broker
    ports:
      - "${port}:8000"
    volumes:
      - "${dataPath}/data:/usr/src/paperless/data"
      - "${dataPath}/media:/usr/src/paperless/media"
    environment:
      PAPERLESS_REDIS: "redis://broker:6379"
      PAPERLESS_SECRET_KEY: "${secretKey}"
      PAPERLESS_ADMIN_USER: "admin"
      PAPERLESS_ADMIN_PASSWORD: "${adminPassword}"
`,
      };
    },
  },
];

const BY_SLUG = new Map(APPS.map((a) => [a.slug, a]));

/** Metadata for every catalog app (no render fn — safe to serialize). */
export function listCatalog(): CatalogAppMeta[] {
  return APPS.map(({ render: _render, ...meta }) => meta);
}

export function getCatalogApp(slug: string): CatalogApp | undefined {
  return BY_SLUG.get(slug);
}
