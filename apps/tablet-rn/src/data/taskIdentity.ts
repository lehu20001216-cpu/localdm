import type { TabletApi } from './api';

/** 跨异步边界的共同身份，冻结 API、对局、代次及认领生命周期。 */
export interface TabletTaskIdentity {
  readonly api: TabletApi;
  readonly sessionId: string | null;
  readonly generation: number | null;
  readonly roleId: string | null;
  readonly epoch: number;
}

export interface TaskIdentitySource {
  readonly api: TabletApi | null;
  readonly sessionId: string | null;
  readonly generation: number | null;
  readonly myRoleId: string | null;
  readonly taskIdentityEpoch: number;
}

export function captureTaskIdentity(source: TaskIdentitySource): TabletTaskIdentity | null {
  if (!source.api) return null;
  return Object.freeze({
    api: source.api,
    sessionId: source.sessionId,
    generation: source.generation,
    roleId: source.myRoleId,
    epoch: source.taskIdentityEpoch,
  });
}

export function isTaskIdentityCurrent(source: TaskIdentitySource, identity: TabletTaskIdentity): boolean {
  return source.api === identity.api && source.sessionId === identity.sessionId &&
    source.generation === identity.generation && source.myRoleId === identity.roleId &&
    source.taskIdentityEpoch === identity.epoch;
}
