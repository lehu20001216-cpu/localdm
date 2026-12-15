import type { RoleBook } from './models';

type ReaderState = {
  book?: Pick<RoleBook, 'coverPageOffset'>;
  rolePageCount: number;
  page: number;
  openedPages: number;
};

const identity = (page: number) => page;
const afterCover = (page: number) => page > 0 ? page + 1 : page;

/**
 * R6: only the reader is numbered by body page. Existing progress, ink keys,
 * cache entries, original PDFs and the wire all keep their physical page.
 * Never infer a duplicate from the presence of a public image alone.
 */
export function readerPaging(app: ReaderState, kind: 'role' | 'handbook' | 'truth' = 'role') {
  const offset = kind === 'role' && app.book?.coverPageOffset === 1 && app.rolePageCount > 1 ? 1 : 0;
  return {
    count: Math.max(0, app.rolePageCount - offset),
    opened: Math.max(0, app.openedPages - offset),
    current: Math.max(1, app.page - offset),
    sourcePage: offset ? afterCover : identity,
  };
}
