import type { PhaseProps } from '../../src/v3/Phase';

export const phaseProps = (over: Partial<PhaseProps> = {}): PhaseProps => ({
  visible: true, onClose: jest.fn(), scope: 'a', isAdmin: true, admins: '甲',
  phases: ['开场', '第一轮搜证', '指认'], current: 1, holdMs: 120,
  devices: [
    { id: 'd1', name: '甲', face: null, isSelf: true, isAdmin: true, online: true },
    { id: 'd2', name: '乙', face: null, online: false },
  ],
  primary: { hint: '按住进入', label: '指认', onDone: jest.fn() },
  off: () => false, onCommand: jest.fn(), onAskSwap: jest.fn(), books: null, onSwap: jest.fn(), onCloseSwap: jest.fn(),
  ...over,
});
