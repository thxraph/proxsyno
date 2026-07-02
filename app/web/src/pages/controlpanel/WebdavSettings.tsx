import { useState } from 'react';
import { Check, Copy, FolderOpen, Info, Network } from 'lucide-react';
import { PageHeader } from '../../components/PageHeader';
import { Badge } from '../../components/Badge';

// The WebDAV mount is always available behind the same PAM login. This panel is
// purely informational: it surfaces the connection URL (derived from the current
// origin) and per-client instructions. Nothing to configure server-side.
const MOUNT = '/webdav';

function CopyField({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-stretch gap-px overflow-hidden rounded-lg bg-zinc-800">
      <code className="flex-1 truncate bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-200">
        {value}
      </code>
      <button
        type="button"
        onClick={() => {
          void navigator.clipboard?.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
        className="flex items-center gap-1.5 bg-zinc-900 px-3 text-xs font-medium text-zinc-300 transition-colors hover:text-orange-400"
        title="Copy to clipboard"
      >
        {copied ? (
          <Check className="h-4 w-4 text-emerald-400" aria-hidden />
        ) : (
          <Copy className="h-4 w-4" aria-hidden />
        )}
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

function ClientCard({
  title,
  steps,
}: {
  title: string;
  steps: (string | { code: string })[];
}) {
  return (
    <div>
      <p className="mb-1.5 text-[10px] font-medium uppercase tracking-wide text-zinc-500">{title}</p>
      <ol className="space-y-1 text-sm text-zinc-300">
        {steps.map((s, i) => (
          <li key={i} className="flex gap-2">
            <span className="text-zinc-600">{i + 1}.</span>
            {typeof s === 'string' ? (
              <span>{s}</span>
            ) : (
              <code className="rounded bg-zinc-950 px-1.5 py-0.5 font-mono text-xs text-zinc-200">
                {s.code}
              </code>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function WebdavSettings() {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const url = `${origin}${MOUNT}`;
  const isHttps = origin.startsWith('https');

  return (
    <div className="max-w-2xl">
      <PageHeader
        title="WebDAV"
        description="Mount your shared files as a network drive over HTTP(S)"
      />

      <div className="card mb-4 p-5">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <Network className="h-4 w-4 text-zinc-400" aria-hidden /> Connection
          </h3>
          <Badge tone="success">Enabled</Badge>
        </div>

        <p className="mb-2 text-[10px] font-medium uppercase tracking-wide text-zinc-500">
          WebDAV address
        </p>
        <CopyField value={url} />

        <p className="mt-3 flex items-start gap-2 text-xs text-zinc-500">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          Sign in with your proxsyno username and password. Admins get read-write; viewer accounts
          are read-only. Accounts with two-factor authentication enabled can’t use WebDAV.
          {!isHttps && ' Because this is a plain-HTTP server, credentials are sent unencrypted — enable TLS before using WebDAV across an untrusted network.'}
        </p>
      </div>

      <div className="card p-5">
        <h3 className="mb-4 flex items-center gap-2 text-sm font-semibold text-zinc-100">
          <FolderOpen className="h-4 w-4 text-zinc-400" aria-hidden /> How to connect
        </h3>
        <div className="grid gap-5 sm:grid-cols-2">
          <ClientCard
            title="macOS Finder"
            steps={['Finder → Go → Connect to Server (⌘K)', { code: url }, 'Enter your credentials']}
          />
          <ClientCard
            title="Windows Explorer"
            steps={[
              'This PC → Map network drive',
              { code: url },
              'Check “Connect using different credentials”',
            ]}
          />
          <ClientCard
            title="Linux (GNOME Files)"
            steps={['Other Locations → Connect to Server', { code: url.replace(/^http/, 'dav') }]}
          />
          <ClientCard
            title="rclone"
            steps={[
              'rclone config → new remote → webdav',
              { code: `url = ${url}` },
              'vendor = other, set user/pass',
            ]}
          />
        </div>
      </div>
    </div>
  );
}
