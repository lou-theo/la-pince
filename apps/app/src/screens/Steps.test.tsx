import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import styles from './Steps.module.css';
import { Steps } from './Steps.tsx';

describe('points of progress of an arrival', () => {
  it('shows nothing for a single step', () => {
    const { container } = render(<Steps step={1} count={1} />);
    expect(container.childElementCount).toBe(0);
  });

  it('says the step and its count, and lights the points reached', () => {
    const { container } = render(<Steps step={2} count={3} />);
    expect(screen.getByText('Étape 2 sur 3')).toBeDefined();
    const points = [...container.querySelectorAll('[aria-hidden="true"]')].map((point) => point.className === styles.reached);
    expect(points).toStrictEqual([true, true, false]);
  });
});
