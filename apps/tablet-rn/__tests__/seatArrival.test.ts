import { AppState } from '../src/data/appState';
import { TabletApi, type HttpResponseLike } from '../src/data/api';
import { resetMemoryKeyValueStore } from '../src/data/storage';

function answer(data: unknown, status = 200): HttpResponseLike {
  return {status, headers: {get: () => 'application/json'}, text: async () => JSON.stringify(data),
    arrayBuffer: async () => new ArrayBuffer(0)};
}

function table() {
  const calls: string[] = [];
  const claims: string[] = [];
  let devices: unknown[] = [];
  const host = { mine: '', started: false, full: false, offline: false, epoch: 0, sessionId: 'session', result: 200 };
  const roles = ['r1','r2','r3'].map(roleId => ({roleId, displayName: roleId}));
  const open = async () => {
    const s = new AppState();
    s.stage = 'pickRole';
    s.catalog = {...s.catalog, storyTitle: '测试'};
    s.api = new TabletApi('http://pc/', 'device', async url => {
      const path = new URL(url).pathname;
      calls.push(path);
      if (host.offline) throw new Error('offline');
      const base = { sessionId:host.sessionId, generation:1, contentGeneration:1, messages:[] };
      if (path === '/tablet/catalog') return answer({ ...base, storyState:'Ready', storyTitle:'测试', roles, cards:[], devices,
        mine:host.mine, claimedRoles:host.full ? roles.map(r=>r.roleId) : host.mine ? [host.mine] : [],
        taskIdentity:{...base, roleId:host.mine,claimEpoch:host.epoch}, sessionStarted:host.started });
      if (path === '/tablet/claim') {
        claims.push(url);
        if (host.result !== 200) return answer({},host.result);
        host.mine = new URL(url).searchParams.get('roleId')!;
        return answer({claimed:true,roleId:host.mine, claimEpoch: ++host.epoch, sessionStarted:host.started});
      }
      if (path === '/tablet/role/book') return answer({roleId:host.mine,sourcePageCount:2,openedPages:0});
      if (['/tablet/public','/tablet/ui'].includes(path)) return answer(base);
      return answer({},404);
    });
    await s.poll();
    if (!host.mine) s.enterRolePick();
    return s;
  };
  return {open,host,calls,claims,setDevices:(next:unknown[])=>{devices=next;}};
}
beforeEach(resetMemoryKeyValueStore);

test('接管仅使用当前离线确认，旧确认在重连或换占用者后作废', async () => {
  const { open, host, claims, setDevices } = table();
  host.full = true;
  host.started = true;
  const owner = {id:'a',label:'甲',roleId:'r2',isSelf:false,online:false,takeoverToken:'first'};
  setDevices([owner]);
  const s = await open();
  setDevices([{...owner,online:true,takeoverToken:null}]);
  await s.poll();
  expect(await s.claim('r2','first')).toContain('已变化');
  expect(claims).toHaveLength(0);
  setDevices([{...owner,takeoverToken:'new'}]);
  await s.poll();
  expect(await s.claim('r2','first')).toContain('已变化');
  expect(claims).toHaveLength(0);
  host.result=409;
  expect(await s.claim('r2','new')).toContain('未接管');
  expect(s.myRoleId).toBeNull();
  host.result=200;
  expect(await s.claim('r2','new')).toBeNull();
  expect(claims).toHaveLength(2);
  expect(new URL(claims[1]!).searchParams.get('takeoverToken')).toBe('new');
  expect(s.myRoleId).toBe('r2');
  expect(s.stage).toBe('inGame');
  s.dispose();
});

test('换设备后旧平板退出角色，清除角色画面且不会释放新座位或反复提示',async()=>{
  const {open,host,calls,setDevices} = table();
  host.started=true;
  host.mine='r2';
  host.full=true;
  const s=await open();
  expect(s.stage).toBe('inGame');
  await s.bindReaderNotes();
  s.readerNotes.addText('r2 only', 1);
  await s.readerNotes.flush();
  host.mine='';
  host.epoch++;
  setDevices([{id:'self', label:'旧平板', isSelf:true, online:true, takenOverRoleId:'r2'}]);
  const before = calls.length;
  await s.poll();
  expect(s.stage).toBe('pickRole');
  expect(s.myRoleId).toBeNull();
  expect(s.rolePageCount).toBe(0);
  expect(s.readerNotes.isBound).toBe(false);
  s.readerNotes.addText('late write', 1);
  expect(s.readerNotes.entries).toHaveLength(0);
  expect(s.releasedSeatNotice).toContain('已被其他平板接管');
  expect(s.catalog.claimedRoles.has('r2')).toBe(true);
  s.setReleasedNotice(null);
  await s.poll();
  expect(s.releasedSeatNotice).toBeNull();
  expect(calls.slice(before)).not.toContain('/tablet/release');
  expect(calls.slice(before)).not.toContain('/tablet/public');
  s.dispose();
  const cold=await open();
  expect(cold.releasedSeatNotice).toContain('已被其他平板接管');
  host.mine='r1';
  setDevices([]);
  await cold.poll();
  await cold.bindReaderNotes();
  expect(cold.readerNotes.entries).toHaveLength(0);
  host.mine='r2';
  host.epoch++;
  await cold.poll();
  await cold.bindReaderNotes();
  expect(cold.readerNotes.entries.map(entry=>entry.text)).toEqual(['r2 only']);
  cold.dispose();
});
test('单人等待不读取材料，重开仍等；本机连点只加载一次，换局和释放重选重新等', async () => {
  const {open,calls,host} = table();
  let s = await open();
  expect(await s.claim('r2')).toBeNull();
  expect(s.stage).toBe('pickRole');
  expect(s.waitingForSeats).toBe(true);
  await s.poll();
  s.dispose();
  s = await open();
  expect(s.stage).toBe('pickRole');
  expect(s.waitingForSeats).toBe(true);
  // 规格第 1/4 节：开本即预取公开层（public-manifest），但等待人齐期间不得读取角色本/私有清单/卡图等受保护材料。
  expect(calls.filter(p=>/book|\/reader\/manifest$|page|cards|handbook|truth/.test(p))).toEqual([]);
  await Promise.all([s.continueFromSeats(),s.continueFromSeats()]);
  expect(calls.filter(p=>p.endsWith('/book'))).toHaveLength(1);
  expect(s.stage).toBe('inGame');
  s.dispose();
  s = await open();
  expect(s.stage).toBe('inGame');
  host.sessionId='new';
  await s.poll();
  expect(s.stage).toBe('pickRole');
  expect(s.waitingForSeats).toBe(true);
  await s.continueFromSeats();
  host.mine='';host.epoch++;
  await s.poll();
  expect(s.stage).toBe('pickRole');
  expect(s.releasedSeatNotice).toBeTruthy();
  await s.claim('r2');
  expect(s.stage).toBe('pickRole');
  expect(s.waitingForSeats).toBe(true);
  s.dispose();
});
test('等待时断线保留本人座位，电脑开局和开局后认领都直接进场',async()=>{
  const {open,host,calls}=table();
  const s=await open();
  await s.claim('r2');
  host.offline=true;
  await s.poll();
  expect(s.myRoleId).toBe('r2');
  expect(s.stage).toBe('pickRole');
  expect(s.waitingForSeats).toBe(true);
  host.offline=false; host.started=true;
  await s.poll();
  expect(s.stage).toBe('inGame');
  s.dispose();
  host.mine='';
  const t=await open();
  await t.claim('r3');
  expect(t.stage).toBe('inGame');
  expect(calls.filter(p=>p.endsWith('/book'))).toHaveLength(2);
  t.dispose();
});
test('最后一人触发入席光，离座撤消，人齐后无需点按',async()=>{
  const {open,host}=table();
  const s=await open();await s.claim('r1');
  host.full=true;await s.poll();
  expect(s.stage).toBe('pickRole');
  expect(s.waitingForSeats).toBe(true);
  host.full=false;await s.poll();
  await new Promise(resolve=>setTimeout(resolve,1100));
  expect(s.stage).toBe('pickRole');
  expect(s.waitingForSeats).toBe(true);
  host.full=true;await s.poll();
  await new Promise(resolve=>setTimeout(resolve,1100));
  expect(s.stage).toBe('inGame');
  s.dispose();
});
test('冲突和失败不会进入等待，重复提交只发送一条',async()=>{
  const {open,calls,host}=table();
  const s=await open();
  host.result=409;
  expect(await s.claim('r1')).toContain('选走');
  expect(s.stage).toBe('pickRole');
  host.offline=true;
  expect(await s.claim('r2')).toContain('没连上');
  expect(s.stage).toBe('pickRole');
  host.result=200;host.offline=false;
  await Promise.all([s.claim('r2'),s.claim('r2')]);
  expect(calls.filter(p=>p.endsWith('/claim'))).toHaveLength(3);
  expect(s.stage).toBe('pickRole');
  expect(s.waitingForSeats).toBe(true);
  s.dispose();
});

test('按住只发送开始和结束通知，通知失败不占座也不影响真正的认领',async()=>{
  const {open,calls}=table();
  const s=await open();
  s.startSeatHold('r1');s.startSeatHold('r1');
  s.stopSeatHold();s.stopSeatHold();
  expect(calls.filter(p=>p.endsWith('/seat-hold'))).toHaveLength(2);
  expect(s.myRoleId).toBeNull();
  expect(await s.claim('r1')).toBeNull();
  expect(s.stage).toBe('pickRole');
  expect(s.waitingForSeats).toBe(true);
  expect(s.readerCacheCanPrepare).toBe(false);
  s.dispose();
});

test('换角色或同一角色被重新分配时，不能沿用旧的先往后走记录',async()=>{
  const {open,host}=table();
  const s=await open();
  await s.claim('r1');await s.continueFromSeats();
  expect(s.stage).toBe('inGame');
  host.mine='r2';host.epoch++;
  await s.poll();
  expect(s.stage).toBe('pickRole');
  expect(s.waitingForSeats).toBe(true);
  expect(s.myRoleId).toBe('r2');
  await s.continueFromSeats();
  expect(s.stage).toBe('inGame');
  host.epoch++;
  await s.poll();
  expect(s.stage).toBe('pickRole');
  expect(s.waitingForSeats).toBe(true);
  s.dispose();
});
