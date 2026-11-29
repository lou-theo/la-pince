import { type ReactNode, useId } from 'react';

import styles from './Statistics.module.css';

/** A color of the charts, the same meaning on every block: what a member paid, a share, or the rest of the group. */
export type ChartColor = 'paid' | 'share' | 'rest';

type StatsCardProps = (
  | {
      /** The block's title, shown. */
      readonly title: string;
    }
  | {
      /** The block's name, for a screen reader alone. */
      readonly label: string;
    }
) & {
  /** What each color of the block means, under its title. */
  readonly legend?: readonly { readonly color: ChartColor; readonly label: string }[];
  readonly children: ReactNode;
};

/** A block of the statistics: a white card, its title and the legend of its colors. */
export function StatsCard(props: StatsCardProps): ReactNode {
  const titleId = useId();
  const { legend, children } = props;
  return (
    <section className={styles.card} {...('title' in props ? { 'aria-labelledby': titleId } : { 'aria-label': props.label })}>
      {'title' in props ? (
        <h2 id={titleId} className={styles.title}>
          {props.title}
        </h2>
      ) : null}
      {legend === undefined ? null : (
        <ul className={styles.legend}>
          {legend.map((item) => (
            <li key={item.color}>
              <span className={`${styles.swatch ?? ''} ${styles[item.color] ?? ''}`} aria-hidden="true" />
              {item.label}
            </li>
          ))}
        </ul>
      )}
      {children}
    </section>
  );
}
