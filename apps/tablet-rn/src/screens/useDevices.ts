import { useAppState } from '../data/AppStateContext';
import type { Device } from '../v3/Devices';
import { useRoleFaces } from './utils/clueBindings';

/** 连着的平板。入座的写角色名、摆角色的脸，没入座的写平板名。 */
export function useDevices(): Device[] {
  const app = useAppState();
  const { roleById } = useRoleFaces(app);
  return (app.catalog.devices ?? []).map(d => {
    const role = d.roleId ? roleById.get(d.roleId) : undefined;
    return { id: d.id, name: role?.name ?? (d.roleName || d.label), face: role?.face ?? null, isAdmin: d.isAdmin, isSelf: d.isSelf, online: d.online !== false };
  });
}
