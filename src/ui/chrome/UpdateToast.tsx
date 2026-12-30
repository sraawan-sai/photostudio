import { Download, RefreshCw, X, CheckCircle2, AlertTriangle } from 'lucide-react';
import { useUpdates, installUpdate, checkForUpdates } from '../../app/updates';

/** Bottom-right notification for the auto-updater. Background checks stay silent unless an update is found. */
export function UpdateToast() {
  const { status, dismissed, manual, dismiss } = useUpdates();
  if (dismissed) return null;
  let body: React.ReactNode = null;
  switch (status.state) {
    case 'available':
      body = <><Download size={16} /><div><b>Update {status.next} available</b><div className="muted small">Downloading in the background…</div></div></>;
      break;
    case 'downloading':
      body = (
        <><Download size={16} /><div style={{ flex: 1 }}>
          <b>Downloading PhotoStudio {status.next}</b>
          <div className="upd-bar"><span style={{ width: `${Math.round(status.percent)}%` }} /></div>
          <div className="muted small">{Math.round(status.percent)}% · {(status.bytesPerSecond / 1048576).toFixed(1)} MB/s</div>
        </div></>
      );
      break;
    case 'ready':
      body = (
        <><RefreshCw size={16} /><div style={{ flex: 1 }}>
          <b>PhotoStudio {status.next} is ready</b>
          <div className="muted small">Restart to finish updating: your open documents and print layout are kept and reopen after the update. Otherwise it installs when you quit.</div>
          <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
            <button className="btn primary" onClick={() => void installUpdate()} data-testid="update-restart">Restart &amp; Update</button>
            <button className="btn" onClick={dismiss}>Later</button>
          </div>
        </div></>
      );
      break;
    case 'checking':
      if (manual) body = <><RefreshCw size={16} className="spin" /><b>Checking for updates…</b></>;
      break;
    case 'up-to-date':
      if (manual) body = <><CheckCircle2 size={16} color="#4cbb6c" /><div><b>You're up to date</b><div className="muted small">PhotoStudio {status.version} is the latest version.</div></div></>;
      break;
    case 'dev':
      if (manual) body = <><AlertTriangle size={16} color="var(--warn)" /><div><b>Updates are disabled in development</b><div className="muted small">Auto-update runs in installed builds (npm run package:win).</div></div></>;
      break;
    case 'unsupported':
      if (manual) body = <><AlertTriangle size={16} color="var(--warn)" /><div><b>Updates need the desktop app</b><div className="muted small">The browser version is always current.</div></div></>;
      break;
    case 'error':
      if (status.manual || manual) body = (
        <><AlertTriangle size={16} color="var(--danger)" /><div style={{ flex: 1 }}><b>Couldn't check for updates</b>
          <div className="muted small" style={{ wordBreak: 'break-word', maxHeight: 60, overflow: 'hidden' }}>{status.message}</div>
          <button className="btn" style={{ marginTop: 6 }} onClick={() => void checkForUpdates()}>Try again</button></div></>
      );
      break;
  }
  if (!body) return null;
  return (
    <div className="update-toast" role="status" data-testid="update-toast">
      {body}
      <button className="icon-btn" title="Dismiss" onClick={dismiss} style={{ marginLeft: 'auto', alignSelf: 'flex-start' }}><X size={13} /></button>
    </div>
  );
}
