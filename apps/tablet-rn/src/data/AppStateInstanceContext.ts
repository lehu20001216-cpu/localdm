import { createContext } from 'react';
import type { AppState } from './appState';

/**
 * 静态持有 AppState 实例本身，不随状态版本变化触发 Context 重渲染；
 * 配合 useAppSelector 使用可避免无关子树随 2 秒心跳/音频进度重绘。
 */
export const AppStateInstanceContext = createContext<AppState | null>(null);
