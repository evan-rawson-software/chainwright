// A small modal confirmation (native <dialog>: focus stays inside, Escape cancels). Rendering only.

import { h } from './dom';

export interface ConfirmOptions {
  title: string;
  text: string;
  confirm: string;
  cancel?: string;
  /** Style the confirm button as destructive. */
  danger?: boolean;
}

/**
 * Resolves true when the player confirms, false when they cancel or press Escape, or when `signal`
 * aborts (the dialog then closes at once). Screens use app.confirm, which also checks the run.
 */
export function confirmDialog(opts: ConfirmOptions, signal?: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve(false);
      return;
    }
    const titleId = `confirm-title-${Math.floor(performance.now())}`;
    const cancelBtn = h('button', { class: 'btn', text: opts.cancel ?? 'Cancel', attrs: { type: 'button', value: 'cancel' } });
    const okBtn = h('button', {
      class: `btn ${opts.danger ? 'btn--danger' : 'btn--primary'}`,
      text: opts.confirm,
      attrs: { type: 'button', value: 'ok' },
    });
    const dialog = h(
      'dialog',
      { class: 'confirm', attrs: { 'aria-labelledby': titleId } },
      h('h2', { class: 'confirm__title', text: opts.title, attrs: { id: titleId } }),
      h('p', { class: 'confirm__text', text: opts.text }),
      h('div', { class: 'confirm__actions' }, cancelBtn, okBtn),
    );
    let done = false;
    const finish = (ok: boolean): void => {
      if (done) return;
      done = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(ok);
    };
    cancelBtn.addEventListener('click', () => finish(false));
    okBtn.addEventListener('click', () => finish(true));
    dialog.addEventListener('close', () => finish(false));
    signal?.addEventListener('abort', () => finish(false), { once: true });
    document.body.append(dialog);
    dialog.showModal();
    // The safe choice gets focus first.
    cancelBtn.focus();
  });
}
