import { type ReactNode, type RefObject, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useLocation } from 'wouter';

import { m } from '../i18n/paraglide/messages.js';
import { browserInstallPlatform, type InstallPlatform } from '../install/platform.ts';
import { detectInstallContext, guideOf, type InstallContext, type InstallGuide as Guide } from '../model/install.ts';
import { rememberInstallOffered, wasInstallOffered } from '../storage/device.ts';
import styles from './Install.module.css';
import { type BuiltGuide, builtGuides, InstallGuide } from './InstallGuide.tsx';
import layout from './Layout.module.css';

interface InstallOfferProps {
  /** Title of the group shown on the phone drawn by the guide; the app's name without a group. */
  readonly title?: string;
  /** The browser's APIs by default; tests hand a fake one. */
  readonly platform?: InstallPlatform;
}

// One instance, as `useSyncExternalStore` wants the same subscribe function at each render.
let browser: InstallPlatform | undefined;

const built: ReadonlySet<string> = new Set(builtGuides);
const isBuilt = (guide: Guide | 'none' | 'waiting'): guide is BuiltGuide => built.has(guide);

/** The browser's APIs, the context of the page and the guide that fits it at the moment. */
function useBrowserGuide(given: InstallPlatform | undefined) {
  const platform = given ?? (browser ??= browserInstallPlatform());
  const [context] = useState(() => detectInstallContext(platform.environment()));
  const prompt = useSyncExternalStore(platform.onPromptChange, platform.prompt);
  return { platform, context, guide: guideOf(context, prompt) };
}

/** Opens the dialog as a modal once `open` turns true, calling `onShow` then; `focus` takes the focus instead of the dialog's first button. */
function useModal(dialog: RefObject<HTMLDialogElement | null>, open: boolean, onShow?: () => void, focus?: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const element = dialog.current;
    if (open && element?.open === false) {
      onShow?.();
      element.showModal();
      focus?.current?.focus();
    }
  }, [dialog, open, onShow, focus]);
}

interface GuideOfBrowserProps {
  readonly guide: BuiltGuide;
  readonly context: InstallContext;
  readonly title: string;
  readonly platform: InstallPlatform;
  /** Another guide to show, when the browser could not open its install window. */
  readonly onGuide: (guide: BuiltGuide) => void;
  readonly onClose: () => void;
}

/** The guide in its dialog; the browser unable to open its install window, Chrome still installs from its menu, another browser is one that cannot. */
function GuideOfBrowser({ guide, context, title, platform, onGuide, onClose }: GuideOfBrowserProps): ReactNode {
  return (
    <InstallGuide
      key={guide}
      guide={guide}
      maybeInstalled={context === 'android_chromium'}
      title={title}
      host={location.host}
      install={platform.install}
      onUnavailable={() => {
        onGuide(context === 'android_chrome' ? 'android_menu' : 'cannot');
      }}
      onClose={onClose}
    />
  );
}

// `waiting` for the guide to be known, `done` once nothing is to offer or the sheet closed: never offered again by this screen.
type Phase = { readonly name: 'waiting' | 'offer' | 'done' } | { readonly name: 'guide'; readonly guide: BuiltGuide };

/**
 * The offer to install the app, over the screen at the first arrival in this browser on a phone, then the guide of its browser: shown once,
 * whatever comes of it. Where no guide exists yet for the browser, nothing is offered, and the offer stays to make.
 */
export function InstallOffer({ title, platform: given }: InstallOfferProps): ReactNode {
  const { platform, context, guide } = useBrowserGuide(given);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [phase, setPhase] = useState<Phase>({ name: 'waiting' });
  // Chrome may hand its window a few seconds after the start: the offer opens then. Once the guide is known, it is decided for this screen, so
  // that a window coming later never covers what the person is doing.
  if (phase.name === 'waiting' && guide !== 'waiting') {
    setPhase({ name: isBuilt(guide) && !wasInstallOffered() ? 'offer' : 'done' });
  }
  const open = phase.name === 'offer' || phase.name === 'guide';

  // Remembered as soon as shown: a reload or a guide left halfway does not offer it again. The focus goes to its title: opened at the arrival,
  // before any gesture, the browser would ring the first button (`:focus-visible`).
  useModal(dialog, open, rememberInstallOffered, heading);

  const close = () => {
    dialog.current?.close();
  };

  if (!open) {
    return null;
  }
  return (
    <dialog
      ref={dialog}
      className={phase.name === 'guide' ? `${styles.sheet ?? ''} ${styles.tall ?? ''}` : styles.sheet}
      aria-label={phase.name === 'guide' ? m.install_guide_title() : m.install_offer_title()}
      onClose={() => {
        setPhase({ name: 'done' });
      }}
    >
      {phase.name === 'offer' ? (
        <div className={styles.offer}>
          <span className={styles.handle} aria-hidden="true" />
          <div className={styles.hero} aria-hidden="true">
            <span className={styles.halo} />
            <span className={styles.hop}>
              <img className={styles.bob} src="/logo.svg" alt="" />
            </span>
          </div>
          <h2 ref={heading} className={styles.offerTitle} tabIndex={-1}>
            <span>{m.install_offer_title()}</span>
            <span className={styles.follow}>{m.install_offer_follow()}</span>
          </h2>
          <p className={styles.offerText}>{m.install_offer_explanation()}</p>
          <button
            className={`${styles.primary ?? ''} ${styles.start ?? ''}`}
            type="button"
            onClick={() => {
              // The guide of the moment: Chrome may have handed its window since the offer opened.
              const now = guideOf(context, platform.prompt());
              if (isBuilt(now)) {
                setPhase({ name: 'guide', guide: now });
              } else {
                close();
              }
            }}
          >
            {m.install_offer_start()}
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </button>
          <button className={styles.later} type="button" onClick={close}>
            {m.install_offer_later()}
          </button>
          {/* Said in a group only: without one, the entry is on the screen itself, under the link to paste. */}
          {title === undefined ? null : <p className={`${styles.muted ?? ''} ${styles.profileHint ?? ''}`}>{m.install_offer_profile()}</p>}
        </div>
      ) : null}
      {phase.name === 'guide' ? (
        <GuideOfBrowser
          guide={phase.guide}
          context={context}
          title={title ?? m.app_name()}
          platform={platform}
          onGuide={(next) => {
            setPhase({ name: 'guide', guide: next });
          }}
          onClose={close}
        />
      ) : null}
    </dialog>
  );
}

interface InstallGuideLinkProps {
  /** Title of the group shown on the phone drawn by the guide. */
  readonly title: string;
  /** A link in a text by default. */
  readonly className?: string | undefined;
  readonly children: ReactNode;
  /** The browser's APIs by default; tests hand a fake one. */
  readonly platform?: InstallPlatform;
}

/**
 * A link to the guide of this browser, for a screen that needs the app installed (the notifications on an iPhone) and to start it again after the
 * offer (my page, the base page of a phone without a group): the guide opens at once, without the offer, as often as asked, whatever came of the offer. Nothing
 * where no guide fits: on a computer, in the installed app, in a browser built into an app (its banner says what to do).
 */
export function InstallGuideLink({ title, className = layout.link, children, platform: given }: InstallGuideLinkProps): ReactNode {
  const { platform, context, guide } = useBrowserGuide(given);
  const dialog = useRef<HTMLDialogElement>(null);
  const [shown, setShown] = useState<BuiltGuide | undefined>(undefined);
  useModal(dialog, shown !== undefined);
  // Left by the back gesture, the guide open: the screen of the link may stay mounted, hidden (the notifications of the group), and a modal left
  // open there would leave the whole page inert. Closed at every change of address, the only way such a screen gets hidden.
  const [location] = useLocation();
  useEffect(() => {
    dialog.current?.close();
  }, [location]);

  const close = () => {
    dialog.current?.close();
  };

  if (!isBuilt(guide) && shown === undefined) {
    return null;
  }
  return (
    <>
      <button
        className={className}
        type="button"
        onClick={() => {
          if (isBuilt(guide)) {
            setShown(guide);
          }
        }}
      >
        {children}
      </button>
      {shown === undefined ? null : (
        <dialog
          ref={dialog}
          className={`${styles.sheet ?? ''} ${styles.tall ?? ''}`}
          aria-label={m.install_guide_title()}
          onClose={() => {
            setShown(undefined);
          }}
        >
          <GuideOfBrowser guide={shown} context={context} title={title} platform={platform} onGuide={setShown} onClose={close} />
        </dialog>
      )}
    </>
  );
}
