import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { tagPalettes } from '../model/tagColors.ts';
import { TagChip, type TagChipState, TagLabel, tagStyle, TagTypeName } from './TagChip.tsx';

describe('a tag', () => {
  it.each([
    ['preselected', true, "Transport, choisie par l'app, toucher pour retirer"],
    ['suggested', false, 'Transport, proposée, toucher pour choisir'],
    ['chosen', true, 'Transport, choisie, toucher pour retirer'],
    ['plain', false, 'Transport'],
  ] as const)('says, %s, whether it is chosen and what a touch does', (state: TagChipState, pressed, label) => {
    render(<TagChip name="Transport" hue={215} state={state} />);
    const chip = screen.getByRole('button', { name: label });
    expect(chip.getAttribute('aria-pressed')).toBe(String(pressed));
    expect(chip.textContent).toBe('Transport');
  });

  it('draws the icons of its state: a sparkle and a cross chosen by the app, a + offered, a check chosen, none plain', () => {
    const icons = (state: TagChipState) => {
      const { container, unmount } = render(<TagChip name="Rallye" hue={280} state={state} />);
      const count = container.querySelectorAll('svg').length;
      unmount();
      return count;
    };
    expect([icons('preselected'), icons('suggested'), icons('chosen'), icons('plain')]).toStrictEqual([2, 1, 1, 0]);
  });

  it('marks an archived tag by a box and « archivée », said to a screen reader', () => {
    const { container } = render(<TagChip name="Week-end au lac" hue={280} state="plain" archived />);
    const chip = screen.getByRole('button', { name: 'Week-end au lac, archivée' });
    expect(chip.textContent).toBe('Week-end au lacarchivée');
    expect(container.querySelectorAll('svg')).toHaveLength(1);
  });

  it('says « archivée » after the name in every state', () => {
    render(<TagChip name="Cinéma" hue={280} state="chosen" archived />);
    expect(screen.getByRole('button').getAttribute('aria-label')).toBe('Cinéma, archivée, choisie, toucher pour retirer');
  });

  it('calls back on a touch, never when disabled', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const { rerender } = render(<TagChip name="Courses" hue={215} state="suggested" size="small" onClick={onClick} />);
    await user.click(screen.getByRole('button'));
    expect(onClick).toHaveBeenCalledOnce();
    rerender(<TagChip name="Courses" hue={215} state="suggested" size="small" onClick={onClick} disabled />);
    await user.click(screen.getByRole('button'));
    expect(onClick).toHaveBeenCalledOnce();
  });
});

describe('the colors of a type', () => {
  it('set both themes as custom properties, the CSS picking those of the theme shown', () => {
    const { light, dark } = tagPalettes(15);
    expect(tagStyle(15)).toStrictEqual({
      '--tag-light-tint': light.tint,
      '--tag-light-strong': light.strong,
      '--tag-dark-tint': dark.tint,
      '--tag-dark-strong': dark.strong,
    });
  });

  it('show the name of a type after its dot', () => {
    const { container } = render(<TagTypeName name="Lieu" hue={15} />);
    expect(container.textContent).toBe('Lieu');
    expect(container.firstElementChild?.getAttribute('style')).toContain('--tag-light-strong');
  });
});

describe('a tag only read', () => {
  it('shows its name in the colors of its type, nothing to touch, struck for the tag a version replaced', () => {
    const { container, rerender } = render(<TagLabel name="Rallye" hue={280} />);
    expect(container.textContent).toBe('Rallye');
    expect(container.querySelector('button')).toBeNull();
    expect(container.firstElementChild?.getAttribute('style')).toContain('--tag-light-tint');
    expect(container.querySelector('s')).toBeNull();
    rerender(<TagLabel name="Rallye" hue={280} size="small" struck />);
    expect(container.querySelector('s')?.textContent).toBe('Rallye');
  });
});
