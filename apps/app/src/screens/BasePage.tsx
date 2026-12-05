import { type ReactNode, type SubmitEvent, useId, useState, useSyncExternalStore } from 'react';
import { Link, useLocation } from 'wouter';

import { m } from '../i18n/paraglide/messages.js';
import { tokenFromLink } from '../model/link.ts';
import { lastOpened, listPhoneGroups, subscribePhoneGroups } from '../storage/phoneGroups.ts';
import { useHoldUpdate } from '../update/appUpdate.ts';
import styles from './BasePage.module.css';
import { InstallGuideLink, InstallOffer } from './InstallOffer.tsx';
import layout from './Layout.module.css';
import { BackBar, Layout, Logo } from './Layout.tsx';

/**
 * The page of the app outside any group: the way in, by the link of a group or by creating one, for a phone without one, and the way to add another
 * from the sheet of my groups. Which of the two it is comes from the groups of this phone, not from the address.
 */
export function BasePage(): ReactNode {
  const groups = useSyncExternalStore(subscribePhoneGroups, listPhoneGroups);
  const last = lastOpened(groups);
  // One tree for both, the form always at the same place: a group opened or removed in another window changes the variant without losing a link
  // being typed. Without a group, no profile: the offer to install and its guide come from here.
  return (
    <>
      <Layout screenBar={last !== undefined}>
        {last !== undefined && <BackBar href={`/g/${last}`} label={m.home_back()} title={m.home_add_title()} />}
        {/* With a group, the band holds the screen's h1. */}
        <Hero heading={last === undefined ? 'h1' : 'h2'} />
        <PasteForm />
        <div className={styles.create}>
          <p className={layout.muted}>{m.home_no_group()}</p>
          <Link className={styles.createLink} href="/nouveau-groupe">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
            {m.home_create()}
          </Link>
        </div>
        {last === undefined && (
          <div className={styles.install}>
            <InstallGuideLink title={m.app_name()}>{m.install_entry()}</InstallGuideLink>
          </div>
        )}
      </Layout>
      {last === undefined && <InstallOffer />}
    </>
  );
}

function Hero({ heading: Heading }: { readonly heading: 'h1' | 'h2' }) {
  return (
    <div className={styles.hero}>
      <span className={styles.mascot}>
        <Logo />
      </span>
      <Heading className={styles.tagline}>{m.home_tagline()}</Heading>
    </div>
  );
}

/** Opens a group from its link pasted by hand. */
function PasteForm() {
  const [, navigate] = useLocation();
  const [text, setText] = useState('');
  const [invalid, setInvalid] = useState(false);
  useHoldUpdate(text !== '');
  const inputId = useId();
  const errorId = useId();

  const open = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const token = tokenFromLink(text);
    if (token === undefined) {
      setInvalid(true);
      return;
    }
    navigate(`/g/${token}`);
  };

  return (
    <form className={styles.form} onSubmit={open} noValidate>
      <div className={styles.field}>
        <label htmlFor={inputId}>{m.home_link_label()}</label>
        <input
          id={inputId}
          className={styles.input}
          type="url"
          inputMode="url"
          autoComplete="off"
          placeholder={m.home_link_placeholder()}
          value={text}
          aria-invalid={invalid}
          aria-describedby={invalid ? errorId : undefined}
          onChange={(event) => {
            setText(event.target.value);
            setInvalid(false);
          }}
        />
        {invalid && (
          <p id={errorId} className={layout.error} role="alert">
            {m.home_link_invalid()}
          </p>
        )}
      </div>
      <button className={styles.submit} type="submit">
        {m.home_open()}
      </button>
    </form>
  );
}
