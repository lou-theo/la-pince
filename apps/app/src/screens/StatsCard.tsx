import { type ReactNode, useId } from 'react';

import layout from './Layout.module.css';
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
  /** A line under the title. */
  readonly note?: string | undefined;
  /** What each color of the block means, under its title. */
  readonly legend?: readonly { readonly color: ChartColor; readonly label: string }[];
  /** A control at the end of the title's line. */
  readonly action?: ReactNode;
  readonly children: ReactNode;
};

/** A block of the statistics: a white card, its title and the legend of its colors. */
export function StatsCard(props: StatsCardProps): ReactNode {
  const titleId = useId();
  const { note, legend, action, children } = props;
  return (
    <section className={styles.card} {...('title' in props ? { 'aria-labelledby': titleId } : { 'aria-label': props.label })}>
      {'title' in props ? (
        <div className={styles.head}>
          <h2 id={titleId} className={styles.title}>
            {props.title}
          </h2>
          {action}
        </div>
      ) : null}
      {note === undefined ? null : <p className={styles.cardNote}>{note}</p>}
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

/** A block's figures for screen readers, to the cent, the first cell of a row naming it; read by the end-to-end test too. */
export function StatsTable({
  caption,
  head,
  rows,
}: {
  readonly caption: string;
  /** Distinct, the cells of a column keyed by its head. */
  readonly head: readonly string[];
  readonly rows: readonly { readonly key: string; readonly cells: readonly [string, ...string[]] }[];
}): ReactNode {
  return (
    // Within a hidden box: a table grows to its content whatever its own width, and would widen the page.
    <div className={layout.visuallyHidden}>
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>
            {head.map((cell) => (
              <th key={cell} scope="col">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ key, cells: [first, ...cells] }) => (
            <tr key={key}>
              <th scope="row">{first}</th>
              {cells.map((cell, column) => (
                <td key={head[column + 1]}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
