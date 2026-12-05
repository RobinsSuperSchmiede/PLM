'use client';

import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Laptop, Loader2, QrCode, ShieldCheck, Trash2, WifiOff } from 'lucide-react';
import { toast } from 'sonner';

import { useI18n } from '@/components/i18n-provider';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CopyButton, PageSkeleton } from '@/components/workspace-ui';
import { api, ApiError } from '@/lib/api';
import { formatDateTime } from '@/lib/dates';

/** GET /remote-access: OpenShell's remote gateway as the API sees it (see app/services/remote_access.py). */
type RemoteAccess = {
  available: boolean;
  enabled: boolean;
  platform?: 'termux' | 'desktop' | null;
  frontend_exposed?: boolean;
  links?: string[];
  security?: 'post-quantum' | 'compatible' | null;
  tls_fingerprint?: string | null;
  self_signed?: boolean;
  devices?: { name: string; paired_at?: string | null; last_seen?: string | null }[];
};

/** POST /remote-access/devices: the device's sign-in link holds its token and is only shown once. */
type Paired = { name: string; link: string; links: string[]; qr_svg: string; tls_fingerprint?: string | null };

const TERMUX_ON = '~/anamnesies/apps/android/termux/remote.sh on';
/** Goes into openshell.json's existing "runtime" object (the phone has its own setting, see termux/remote.sh). */
const DESKTOP_CONFIG = `"remote": {
  "enabled": true,
  "allow": ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10"],
  "shared_token": false,
  "expose": [{ "service": "frontend", "port": 8443 }]
}`;

function failureMessage(failure: unknown) {
  return failure instanceof ApiError || failure instanceof Error ? failure.message : String(failure);
}

/**
 * Settings → Other devices: open Anamnesies in the browser of a laptop, tablet or phone. A device gets a
 * one-time sign-in link (also as QR code to scan); its browser keeps the login afterwards. The connection is
 * OpenShell's remote gateway (post-quantum TLS, one token per device, private networks only).
 */
export function RemoteAccessSettings() {
  const { t, language } = useI18n();
  const [remote, setRemote] = useState<RemoteAccess | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [paired, setPaired] = useState<Paired | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setRemote(await api.get<RemoteAccess>('/remote-access'));
      setError(null);
    } catch (failure) {
      setError(failureMessage(failure));
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function pair(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const device = name.trim();
    if (!device) return;
    setBusy('pair');
    try {
      setPaired(await api.post<Paired>('/remote-access/devices', { name: device }));
      setName('');
      void load();
    } catch (failure) {
      toast.error(failureMessage(failure));
    } finally {
      setBusy(null);
    }
  }

  async function revoke(device: string) {
    setBusy(`revoke:${device}`);
    try {
      await api.post(`/remote-access/devices/${encodeURIComponent(device)}/revoke`);
      toast.success(t('remoteAccess.revoked', { name: device }));
      if (paired?.name === device) setPaired(null);
      void load();
    } catch (failure) {
      toast.error(failureMessage(failure));
    } finally {
      setBusy(null);
      setRevoking(null);
    }
  }

  if (!remote && !error) return <PageSkeleton />;

  const header = (
    <CardHeader>
      <CardTitle className="flex flex-wrap items-center gap-2 text-base">
        {t('remoteAccess.title')}
        {remote?.enabled && <Badge variant="secondary" className="gap-1 font-normal"><CheckCircle2 className="h-3 w-3 text-success" />{t('remoteAccess.on')}</Badge>}
        {remote?.enabled && remote.security === 'post-quantum' && (
          <Badge variant="secondary" className="gap-1 font-normal" title="TLS 1.3 · X25519MLKEM768">
            <ShieldCheck className="h-3 w-3" />{t('remoteAccess.postQuantum')}
          </Badge>
        )}
      </CardTitle>
      <CardDescription>{t('remoteAccess.description')}</CardDescription>
    </CardHeader>
  );

  if (error || !remote) {
    return <Card>{header}<CardContent><p role="alert" className="text-sm text-destructive">{error}</p></CardContent></Card>;
  }

  if (!remote.available) {
    return (
      <Card>{header}
        <CardContent>
          <p className="flex items-start gap-2 text-sm text-muted-foreground"><WifiOff className="mt-0.5 h-4 w-4 shrink-0" />{t('remoteAccess.unavailable')}</p>
        </CardContent>
      </Card>
    );
  }

  if (!remote.enabled) {
    const termux = remote.platform === 'termux';
    const snippet = termux ? TERMUX_ON : DESKTOP_CONFIG;
    return (
      <Card>{header}
        <CardContent className="space-y-3">
          <p className="text-sm">{t('remoteAccess.offTitle')}</p>
          <p className="text-sm text-muted-foreground">{termux ? t('remoteAccess.offTermux') : t('remoteAccess.offDesktop')}</p>
          <div className="relative">
            <pre className="overflow-x-auto rounded-xl bg-muted/60 p-3 pr-12 font-mono text-[12px] leading-relaxed">{snippet}</pre>
            <CopyButton value={snippet} className="absolute right-2 top-2" />
          </div>
          {!termux && <p className="text-xs text-muted-foreground">{t('remoteAccess.restartHint')}</p>}
        </CardContent>
      </Card>
    );
  }

  const links = remote.links ?? [];
  const devices = remote.devices ?? [];
  return (
    <div className="space-y-6">
      <Card>{header}
        <CardContent className="space-y-6">
          {!remote.frontend_exposed ? (
            <p className="text-sm text-muted-foreground">{t('remoteAccess.notExposed')}</p>
          ) : (
            <>
              {/* 1. a sign-in link (and QR code) for a new device */}
              <section className="space-y-3">
                <h3 className="text-sm font-medium">{t('remoteAccess.addDevice')}</h3>
                {links.length === 0 ? null : paired ? (
                  <div className="flex flex-col gap-4 rounded-2xl bg-muted/50 p-4 duration-300 animate-in fade-in sm:flex-row sm:items-start">
                    {/* the QR code: an SVG the API generates (segno) from the link */}
                    <div className="mx-auto w-44 shrink-0 overflow-hidden rounded-xl bg-white p-1.5 [&>svg]:h-auto [&>svg]:w-full sm:mx-0" aria-label={t('remoteAccess.qrLabel')} role="img" dangerouslySetInnerHTML={{ __html: paired.qr_svg }} />
                    <div className="min-w-0 flex-1 space-y-2.5">
                      <p className="text-sm font-medium">{t('remoteAccess.linkReady', { name: paired.name })}</p>
                      <p className="text-sm text-muted-foreground">{t('remoteAccess.linkHowTo')}</p>
                      <div className="flex items-center gap-2">
                        <code className="min-w-0 flex-1 truncate rounded-lg bg-background px-2.5 py-1.5 font-mono text-xs">{paired.link}</code>
                        <CopyButton value={paired.link} />
                      </div>
                      <p className="text-xs text-muted-foreground">{t('remoteAccess.linkOnce')}</p>
                      <Button variant="outline" size="sm" onClick={() => setPaired(null)}>{t('remoteAccess.done')}</Button>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={pair} className="flex flex-col gap-2 sm:flex-row sm:items-end">
                    <div className="space-y-1.5 sm:w-64">
                      <Label htmlFor="remote-device">{t('remoteAccess.deviceName')}</Label>
                      <Input id="remote-device" value={name} onChange={(event) => setName(event.target.value)} placeholder={t('remoteAccess.devicePlaceholder')}
                        maxLength={32} pattern="[A-Za-z0-9][A-Za-z0-9._\-]*" title={t('remoteAccess.deviceRules')} autoComplete="off" autoCapitalize="none" spellCheck={false} />
                    </div>
                    <Button type="submit" disabled={!name.trim() || busy !== null}>
                      {busy === 'pair' ? <Loader2 className="animate-spin" /> : <QrCode />}{t('remoteAccess.createLink')}
                    </Button>
                  </form>
                )}
              </section>

              {/* 2. where the app is reachable, and the certificate to compare */}
              <section className="space-y-2">
                <h3 className="text-sm font-medium">{t('remoteAccess.addresses')}</h3>
                {links.length === 0 && <p className="text-sm text-muted-foreground">{t('remoteAccess.localOnly')}</p>}
                {links.map((link) => (
                  <div key={link} className="flex items-center gap-2">
                    <code className="min-w-0 flex-1 truncate rounded-lg bg-muted/60 px-2.5 py-1.5 font-mono text-xs">{link}</code>
                    <CopyButton value={link} />
                  </div>
                ))}
                {links.length > 0 && <p className="text-xs text-muted-foreground">{t('remoteAccess.addressesHint')}</p>}
              </section>

              {remote.tls_fingerprint && (
                <section className="space-y-2">
                  <h3 className="text-sm font-medium">{t('remoteAccess.fingerprint')}</h3>
                  <div className="flex items-center gap-2">
                    <code className="min-w-0 flex-1 break-all rounded-lg bg-muted/60 px-2.5 py-1.5 font-mono text-[11px] leading-relaxed">{remote.tls_fingerprint}</code>
                    <CopyButton value={remote.tls_fingerprint} />
                  </div>
                  {remote.self_signed && <p className="text-xs text-muted-foreground">{t('remoteAccess.fingerprintHint')}</p>}
                </section>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* 3. paired devices */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('remoteAccess.devices')}</CardTitle>
          <CardDescription>{t('remoteAccess.devicesDesc')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-1">
          {devices.length === 0 && <p className="text-sm text-muted-foreground">{t('remoteAccess.noDevices')}</p>}
          {devices.map((device) => (
            <div key={device.name} className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-accent/50">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted"><Laptop className="h-4 w-4" /></span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{device.name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {device.paired_at && t('remoteAccess.pairedAt', { date: formatDateTime(device.paired_at, language) })}
                  {' · '}
                  {device.last_seen ? t('remoteAccess.lastSeen', { date: formatDateTime(device.last_seen, language) }) : t('remoteAccess.neverSeen')}
                </p>
              </div>
              <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-destructive" disabled={busy !== null} onClick={() => setRevoking(device.name)}
                aria-label={`${t('remoteAccess.revoke')}: ${device.name}`}>
                {busy === `revoke:${device.name}` ? <Loader2 className="animate-spin" /> : <Trash2 />}
                <span className="hidden sm:inline">{t('remoteAccess.revoke')}</span>
              </Button>
            </div>
          ))}
        </CardContent>
      </Card>

      <AlertDialog open={revoking !== null} onOpenChange={(open) => { if (!open) setRevoking(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('remoteAccess.revoke')}</AlertDialogTitle>
            <AlertDialogDescription>{t('remoteAccess.revokeConfirm', { name: revoking ?? '' })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => revoking && void revoke(revoking)}>{t('remoteAccess.revoke')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
