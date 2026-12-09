import type { AppState } from './appState';

export type DrawerTab = 'note' | 'draft';

export function setDrawerTab(app: AppState, tab: DrawerTab | null) {
  const notes = app.readerNotes;
  if (tab !== 'note' && notes?.notebookVisible) notes.setNotebookVisible(false);
  if ((tab === 'draft') !== Boolean(app.scratchPanelOpen)) app.toggleScratchPanel?.();
  if (tab === 'note') {
    if (notes?.isBound) notes.setNotebookVisible(true);
    else void app.bindReaderNotes?.().then(() => notes?.setNotebookVisible(true));
  }
}

export function toggleDrawerTab(app: AppState, tab: DrawerTab) {
  const current: DrawerTab | null = app.readerNotes?.notebookVisible
    ? 'note'
    : app.scratchPanelOpen
      ? 'draft'
      : null;
  setDrawerTab(app, current === tab ? null : tab);
}
