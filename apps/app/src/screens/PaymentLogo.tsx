import type { PaymentMethodType } from '@la-pince/core';
import { type ReactNode, useId } from 'react';

import styles from './PaymentMethods.module.css';

/**
 * The mark of a kind of payment method, in a square tile, drawn in the page so that it shows offline (docs/decisions/moyens-de-remboursement.md,
 * point 18): Wero, its official badge (wero-wallet.eu, brand guidelines); PayPal, its official monogram in colors (paypalobjects.com, the one of the
 * press kit of newsroom.paypal-corp.com); Revolut in black on white, as its guidelines ask; Lydia, its mark as simple-icons 16.39.0 publishes it;
 * a bank and three dots, pictures of the app. `small`: the 20 px badge under a line to pay.
 */
export function PaymentLogo({ type, small = false }: { readonly type: PaymentMethodType; readonly small?: boolean }): ReactNode {
  return (
    <span className={`${styles.logo ?? ''} ${styles[type] ?? ''} ${small ? (styles.small ?? '') : ''}`} aria-hidden="true">
      <Mark type={type} />
    </span>
  );
}

function Mark({ type }: { readonly type: PaymentMethodType }): ReactNode {
  switch (type) {
    case 'wero':
      return <WeroBadge />;
    case 'paypal':
      return (
        <svg viewBox="7 3 38 45">
          <path
            fill="#002991"
            d="M38.914 13.35c0 5.574-5.144 12.15-12.927 12.15H18.49l-.368 2.322L16.373 39H7.056l5.605-36h15.095c5.083 0 9.082 2.833 10.555 6.77a9.687 9.687 0 0 1 .603 3.58z"
          />
          <path
            fill="#60CDFF"
            d="M44.284 23.7A12.894 12.894 0 0 1 31.53 34.5h-5.206L24.157 48H14.89l1.483-9 1.75-11.178.367-2.322h7.497c7.773 0 12.927-6.576 12.927-12.15 3.825 1.974 6.055 5.963 5.37 10.35z"
          />
          <path fill="#008CFF" d="M38.914 13.35C37.31 12.511 35.365 12 33.248 12h-12.64L18.49 25.5h7.497c7.773 0 12.927-6.576 12.927-12.15z" />
        </svg>
      );
    case 'lydia':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor">
          <path d="M12 0C5.373 0 0 5.373 0 12s5.373 12 12 12 12-5.373 12-12S18.627 0 12 0zm5.895 17.611a.421.421 0 01-.168.035h-1.155a.608.608 0 01-.56-.377l-4-9.613-3.991 9.607a.61.61 0 01-.56.377H6.273a.42.42 0 01-.385-.59L10.91 5.575a.793.793 0 01.726-.475h.748a.792.792 0 01.726.48l5.003 11.482a.42.42 0 01-.218.549z" />
        </svg>
      );
    case 'revolut':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor">
          <path d="M20.9133 6.9566C20.9133 3.1208 17.7898 0 13.9503 0H2.424v3.8605h10.9782c1.7376 0 3.177 1.3651 3.2087 3.043.016.84-.2994 1.633-.8878 2.2324-.5886.5998-1.375.9303-2.2144.9303H9.2322a.2756.2756 0 0 0-.2755.2752v3.431c0 .0585.018.1142.052.1612L16.2646 24h5.3114l-7.2727-10.094c3.6625-.1838 6.61-3.2612 6.61-6.9494zM6.8943 5.9229H2.424V24h4.4704z" />
        </svg>
      );
    case 'bankTransfer':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 10l9-6 9 6M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18" />
        </svg>
      );
    case 'other':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor">
          <circle cx="6" cy="12" r="1.75" />
          <circle cx="12" cy="12" r="1.75" />
          <circle cx="18" cy="12" r="1.75" />
        </svg>
      );
  }
}

// The badge of wero-wallet.eu (Wero_Logo_Badge_RGB.svg) without its yellow background, which the tile draws; its two gradients need ids of their
// own, the badge showing several times on a screen.
function WeroBadge(): ReactNode {
  // Without the punctuation of React's ids, which a reference `url(#…)` would have to escape.
  const id = `wero${useId().replace(/[^a-z0-9]/gi, '')}`;
  const first = `${id}a`;
  const second = `${id}b`;
  return (
    <svg viewBox="0 0 860 267">
      <defs>
        <linearGradient
          id={first}
          gradientUnits="userSpaceOnUse"
          x1="446.3908"
          y1="145.1917"
          x2="368.6232"
          y2="48.8527"
          gradientTransform="matrix(1 0 0 -1 0 268)"
        >
          <stop offset="0.0243" stopColor="#1D1C1C" stopOpacity="0" />
          <stop offset="0.676" stopColor="#1D1C1C" />
        </linearGradient>
        <linearGradient
          id={second}
          gradientUnits="userSpaceOnUse"
          x1="310.3092"
          y1="123.6153"
          x2="390.2205"
          y2="203.5267"
          gradientTransform="matrix(1 0 0 -1 0 268)"
        >
          <stop offset="0.0243" stopColor="#1D1C1C" stopOpacity="0" />
          <stop offset="0.676" stopColor="#1D1C1C" />
        </linearGradient>
      </defs>
      <g fill="#1D1C1C">
        <path d="M632.5,133.6c0-46.3,33.3-88.5,90.9-88.5c57.8,0,91.2,42.2,91.2,88.5s-33.3,88.5-91.2,88.5 C665.8,222.1,632.5,179.9,632.5,133.6z M764,133.6c0-22.3-14.9-42.9-40.5-42.9c-25.4,0-40.5,20.6-40.5,42.9 c0,22.3,15.1,42.9,40.5,42.9C749.1,176.5,764,155.9,764,133.6z" />
        <path d="M597,166.5c19.2-10.8,30.7-31.4,30.7-54.2c0-33.8-24.7-62.6-63.1-62.6H484v168h49.9v-42.9h9.4l28.5,42.9h58.8 L597,166.5z M554.6,136h-20.6V88.5h20.9c13.4,0,22.1,10.8,22.1,23.8C576.9,125.2,568,136,554.6,136z" />
        <polygon points="256.2,49.4 226.2,149.5 197,49.4 157.3,49.4 127.8,149.5 98.1,49.4 45.4,49.4 105.8,217.1 149.1,217.1 177.1,125.8 204.9,217.1 248.5,217.1 308.9,49.4 " />
        <path d="M384.4,176.1c0,0-0.1,0-0.1,0c-18.7,0-31.8-11.1-37.4-25.9h126.2h0.6c1-5.6,1.5-11.2,1.5-17 c0-46.2-33.2-88.3-90.9-88.4v45.5c18.8,0.1,31.7,11.2,37.3,25.9H295c-1,5.6-1.5,11.2-1.5,17c0,46.2,33.3,88.4,90.8,88.4 c0,0,0.1,0,0.1,0L384.4,176.1L384.4,176.1z" />
      </g>
      <path
        fill={`url(#${first})`}
        d="M384.3,221.6c2,0,3.9-0.1,5.8-0.1c11.7-0.6,22.3-2.9,31.7-6.7s17.8-9,24.8-15.3s12.9-13.7,17.4-21.8 c4.1-7.4,7.1-15.4,9-23.7h-52.9c-1.1,2.2-2.3,4.4-3.8,6.4c-2,2.7-4.3,5.2-6.9,7.3s-5.6,3.9-8.8,5.3c-3.2,1.4-6.8,2.4-10.6,2.9 c-1.9,0.2-3.8,0.4-5.8,0.4c-11.9,0-21.5-4.5-28.4-11.6l-34.4,34.4C336.8,212.8,358,221.6,384.3,221.6z"
      />
      <path
        fill={`url(#${second})`}
        d="M384.3,44.9 c-48.8,0-80.1,30.3-88.5,67.7h52.7c6.3-12.9,18.7-22.2,35.8-22.2c13.6,0,24.2,5.8,31.1,14.6L450,70.3 C434.6,54.8,412.3,44.9,384.3,44.9z"
      />
    </svg>
  );
}
