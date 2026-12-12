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

/** 抽屉右滑关闭判定：向右拖动超过约 30% 宽度或向右速度 > 500 即关闭。 */
export function shouldDismissDrawerSwipe(
  translationX: number,
  velocityX: number,
  drawerWidth: number,
): boolean {
  'worklet';
  return translationX > 0 && (translationX > drawerWidth * 0.3 || velocityX > 500);
}
