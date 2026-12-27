import QRCode from 'qrcode';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { PageHeader } from '@/components/staff/controls';
import { Icon } from '@/components/staff/Icon';

/** The SMS short code printed on the poster (as on the start page). */
const SMS_CODE = '6031';

/** A QR code drawn as one SVG path: sharp at any print size, and no image or inline style for the CSP. */
function QrCode({ text, label, className }: { text: string; label: string; className?: string }) {
  const { size, path } = useMemo(() => {
    // M: survives a scuffed or slightly faded poster, and keeps the code simple to scan.
    const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
    const quiet = 4; // the white margin scanners need
    let d = '';
    for (let row = 0; row < modules.size; row++) {
      for (let col = 0; col < modules.size; col++) {
        if (modules.get(row, col)) d += `M${col + quiet} ${row + quiet}h1v1h-1z`;
      }
    }
    return { size: modules.size + quiet * 2, path: d };
  }, [text]);
  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
      className={className}
    >
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#0b0c0c" />
    </svg>
  );
}

/**
 * A printable A4 poster for offices and notice boards: the QR code to the tip-off page and the SMS
 * short code, in Amharic and English whatever language the page is shown in. Sizes use container
 * units, so the preview and the printed sheet are the same design.
 */
export function PosterPage() {
  const { t, i18n } = useTranslation();
  const am = i18n.getFixedT('am');
  const en = i18n.getFixedT('en');
  // Where this page is opened from: on the public site, the address people should use.
  const address = `${window.location.origin}/`;
  const shown = address.replace(/^https?:\/\//, '').replace(/\/$/, '');
  // Scanning opens the site in Amharic, even on a phone where English was chosen before.
  const scanned = `${address}?lang=am`;

  return (
    <>
      <PageHeader
        eyebrow={t('pageGroups.administration')}
        title={t('poster.title')}
        description={t('poster.lead')}
        actions={
          <button
            type="button"
            onClick={() => window.print()}
            className="border-brand bg-brand hover:bg-brand-dark inline-flex min-h-10 items-center gap-2 rounded-[var(--radius-control)] border px-3 text-sm font-semibold text-white"
          >
            <Icon name="download" className="size-4" />
            {t('poster.print')}
          </button>
        }
      />

      <div className="border-line bg-surface mb-6 rounded-[var(--radius-card)] border p-4 text-base">
        <p>
          {t('poster.address')} <strong className="break-all">{address}</strong>
        </p>
        <p className="text-ink-muted mt-1 text-sm">{t('poster.addressCheck')}</p>
      </div>

      <div className="print-poster auth-theme bg-surface @container mx-auto aspect-[210/297] w-full max-w-[560px] overflow-hidden rounded-[var(--radius-card)] border border-[#d0d5d9] shadow-[0_4px_16px_rgb(0_0_0/0.08)]">
        <div className="flex h-full flex-col">
          {/* The logo's three colours, as across the top of the site. */}
          <div aria-hidden className="flex h-[1.2cqw]">
            <span className="bg-logo-yellow flex-1" />
            <span className="bg-logo-green flex-1" />
            <span className="bg-logo-blue flex-1" />
          </div>

          <header className="bg-brand flex items-center gap-[3cqw] px-[7cqw] py-[3cqw] text-white">
            <img
              src="/moa-logo.png"
              alt=""
              className="size-[10cqw] rounded-full bg-white p-[0.6cqw]"
            />
            <div>
              <p className="text-[4.6cqw] leading-tight font-bold">{am('poster.org')}</p>
              <p className="text-[3.4cqw] leading-tight text-white/90">{en('poster.org')}</p>
            </div>
          </header>

          <div className="flex min-h-0 flex-1 flex-col items-center justify-evenly px-[7cqw] text-center">
            <div>
              <h1 className="text-brand-darker text-[8cqw] leading-[1.15] font-bold">
                {am('home.titleStart')} <span className="text-brand">{am('home.titleEnd')}</span>
              </h1>
              <p className="text-ink mt-[1cqw] text-[4.8cqw] leading-tight font-semibold">
                {en('home.titleStart')} {en('home.titleEnd')}
              </p>
            </div>

            <div className="border-brand rounded-[2cqw] border-[0.5cqw] bg-white p-[1.5cqw]">
              <QrCode text={scanned} label={en('poster.scan')} className="block size-[40cqw]" />
            </div>
            <div>
              <p className="text-[4.4cqw] leading-tight font-bold">{am('poster.scan')}</p>
              <p className="text-ink-muted text-[3.4cqw] leading-tight">{en('poster.scan')}</p>
              <p className="text-brand mt-[1.2cqw] text-[3.6cqw] font-bold break-all">{shown}</p>
            </div>

            <div className="flex items-center gap-[3cqw] rounded-[2cqw] bg-[#fff6d6] px-[5cqw] py-[2.5cqw]">
              <div className="text-start">
                <p className="text-[3.8cqw] leading-tight font-semibold">{am('poster.sms')}</p>
                <p className="text-ink-muted text-[3cqw] leading-tight">{en('poster.sms')}</p>
              </div>
              <p className="text-brand-darker text-[10cqw] leading-none font-bold tabular-nums">
                {SMS_CODE}
              </p>
            </div>
          </div>

          <footer className="bg-brand-darker px-[7cqw] py-[3cqw] text-center text-white">
            <p className="text-[3.6cqw] leading-tight font-semibold">
              {am('home.trustAnonymous')} · {am('home.trustSecure')}
            </p>
            <p className="text-[3cqw] leading-tight text-white/85">
              {en('home.trustAnonymous')} · {en('home.trustSecure')}
            </p>
          </footer>
        </div>
      </div>
    </>
  );
}
