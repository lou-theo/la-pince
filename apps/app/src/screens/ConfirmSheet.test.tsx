import { fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { ConfirmButtons, ConfirmSheet } from './ConfirmSheet.tsx';

describe('a sheet that asks for a confirmation', () => {
  it('stays open and answers nothing while what it asked for is under way', () => {
    const dialog = createRef<HTMLDialogElement>();
    const submitted = vi.fn();
    const buttons = <ConfirmButtons submit="Retirer" busy onSubmit={submitted} onCancel={() => dialog.current?.close()} />;
    render(
      <ConfirmSheet dialog={dialog} title="Retirer ?" busy>
        {buttons}
      </ConfirmSheet>,
    );
    dialog.current?.showModal();
    const sheet = screen.getByRole('dialog', { name: 'Retirer ?' });
    fireEvent.click(screen.getByRole('button', { name: 'Retirer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
    fireEvent.keyDown(screen.getByRole('button', { name: 'Retirer' }), { key: 'Escape' });
    fireEvent.pointerDown(sheet);
    fireEvent.click(sheet);
    expect(dialog.current?.open).toBe(true);
    expect(submitted).not.toHaveBeenCalled();
  });

  it('greys its button while what it asks for cannot be done, « Annuler » still closing it', () => {
    const dialog = createRef<HTMLDialogElement>();
    const submitted = vi.fn();
    render(
      <ConfirmSheet dialog={dialog} title="Supprimer ?" busy={false}>
        <ConfirmButtons submit="Supprimer" blocked busy={false} onSubmit={submitted} onCancel={() => dialog.current?.close()} />
      </ConfirmSheet>,
    );
    dialog.current?.showModal();
    const submit = screen.getByRole('button', { name: 'Supprimer' });
    fireEvent.click(submit);
    expect(submit.getAttribute('aria-disabled')).toBe('true');
    expect(submitted).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
    expect(dialog.current?.open).toBe(false);
  });
});
