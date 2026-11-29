import React, { useEffect, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { GlassModal } from '../components/GlassModal';
import { GlassSurface } from '../components/GlassSurface';
import { useAppState } from '../data/AppStateContext';
import type { AdminActionContext, PackageSummary } from '../data/models';
import { useTheme } from '../theme/ThemeContext';

export function LobbyScreen() {
  const app = useAppState();
  const palette = useTheme();
  const [packages, setPackages] = useState<PackageSummary[]>([]);
  const [selected, setSelected] = useState<PackageSummary | null>(null);
  const [confirmation, setConfirmation] = useState<{ packageId: string; context: AdminActionContext } | null>(null);
  const [transfer, setTransfer] = useState<{ id: string; label: string; context: AdminActionContext } | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const api = app.api;
  const generation = app.catalog.generation;
  const instanceId = app.catalog.taskIdentity?.instanceId;
  const load = async () => {
    try { setPackages(await app.fetchPackages()); }
    catch { setFeedback('剧本目录未能读取，请重试。'); }
  };
  useEffect(() => {
    let active = true;
    setSelected(null);
    setConfirmation(null);
    void app.fetchPackages().then(list => { if (active) setPackages(list); })
      .catch(() => { if (active) setFeedback('剧本目录未能读取，请重试。'); });
    return () => { active = false; };
  }, [app, api, generation, instanceId]);
  const open = async () => {
    if (!confirmation || !app.isAdmin || busy) return;
    const captured = confirmation;
    setConfirmation(null);
    setBusy(true);
    const result = await app.adminAction('open', captured.packageId, captured.context);
    setFeedback(result.message);
    setBusy(false);
  };

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: palette.ink }]}>剧本大厅</Text>
          <Text style={{ color: palette.ink2 }}>已连接 {app.serverAddress} · {app.isAdmin ? '你是管理员' : '等管理员选剧本'}</Text>
        </View>
        <Pressable onPress={() => void load()}><Text style={{ color: palette.brass }}>刷新剧本</Text></Pressable>
        <Pressable onPress={() => void app.disconnect()}><Text style={{ color: palette.ink2 }}>换电脑</Text></Pressable>
      </View>
      <View>
        <Text style={{ color: palette.ink }}>已连接设备</Text>
        {(app.catalog.devices ?? []).map(device => (
          <View key={device.id} style={styles.header}>
            <Text style={{ color: palette.ink2 }}>{device.label}{device.isSelf ? '（本机）' : ''}{device.isAdmin ? ' · 管理员' : ''}</Text>
            {app.isAdmin && !device.isSelf && !device.isAdmin ? (
              <Pressable disabled={busy} onPress={() => setTransfer({ id: device.id, label: device.label, context: app.adminActionContext() })}>
                <Text style={{ color: palette.brass }}>转让管理员</Text>
              </Pressable>
            ) : null}
          </View>
        ))}
      </View>
      <View style={styles.columns}>
        <ScrollView style={{ flex: 1 }}>
          {packages.length === 0 ? <Text style={{ color: palette.ink3 }}>暂无可开局的剧本</Text> : null}
          {packages.map(pkg => (
            <Pressable key={pkg.id} onPress={() => setSelected(pkg)}>
              <GlassSurface borderRadius={16} style={styles.package}>
                <Text style={{ color: palette.ink, fontSize: 20 }}>{pkg.title}</Text>
                <Text style={{ color: palette.ink3 }}>{pkg.playerCount} 人 · {pkg.durationMinutes == null ? '时长未提供' : pkg.durationMinutes + ' 分钟'}</Text>
              </GlassSurface>
            </Pressable>
          ))}
        </ScrollView>
        <ScrollView style={{ flex: 1.5 }}>
          {selected ? (
            <GlassSurface borderRadius={20} style={styles.detail}>
              <Text style={[styles.title, { color: palette.ink }]}>{selected.title}</Text>
              <Text style={{ color: palette.ink2 }}>{selected.synopsis || '暂无已确认的公开简介'}</Text>
              {(selected.roles ?? []).map((role, i) => (
                <View key={i} style={styles.role}>
                  {role.imageUrl ? <Image source={{ uri: role.imageUrl }} style={styles.image} /> : null}
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: palette.ink, fontWeight: '600' }}>{role.name}</Text>
                    <Text style={{ color: palette.ink2 }}>{role.description}</Text>
                  </View>
                </View>
              ))}
              {app.isAdmin ? (
                <Pressable disabled={busy || !app.online || !instanceId}
                  onPress={() => setConfirmation({ packageId: selected.id, context: app.adminActionContext() })}
                  style={[styles.button, { backgroundColor: palette.brass, opacity: busy || !instanceId ? 0.5 : 1 }]}>
                  <Text style={{ color: palette.on, fontWeight: '600' }}>选定剧本</Text>
                </Pressable>
              ) : <Text style={{ color: palette.ink3 }}>等管理员选剧本</Text>}
            </GlassSurface>
          ) : <Text style={{ color: palette.ink3 }}>选择一本剧本查看公开简介</Text>}
        </ScrollView>
      </View>
      {feedback ? <Text style={{ color: palette.ink2 }}>{feedback}</Text> : null}
      <GlassModal visible={transfer !== null} onClose={() => setTransfer(null)} variant="dialog">
        <Text style={{ color: palette.ink }}>将管理员转让给 {transfer?.label}？</Text>
        <Pressable onPress={() => setTransfer(null)}><Text style={{ color: palette.ink2 }}>取消</Text></Pressable>
        <Pressable onPress={async () => {
          if (!transfer || busy || !app.isAdmin) return;
          const target = transfer;
          setTransfer(null);
          setBusy(true);
          const result = await app.adminAction('transfer', target.id, target.context);
          setFeedback(result.message);
          setBusy(false);
        }}><Text style={{ color: palette.brass }}>确认转让</Text></Pressable>
      </GlassModal>
      <GlassModal visible={confirmation !== null} onClose={() => setConfirmation(null)} variant="dialog">
        <Text style={[styles.title, { color: palette.ink }]}>选定剧本？</Text>
        <Text style={{ color: palette.ink2 }}>所有平板将进入选角页。</Text>
        <Pressable onPress={() => setConfirmation(null)}><Text style={{ color: palette.ink2 }}>取消</Text></Pressable>
        <Pressable onPress={() => void open()} style={[styles.button, { backgroundColor: palette.brass }]}>
          <Text style={{ color: palette.on }}>确认选定</Text>
        </Pressable>
      </GlassModal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, padding: 24, gap: 16 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 18 },
  title: { fontSize: 27, fontWeight: '500' },
  columns: { flex: 1, flexDirection: 'row', gap: 18 },
  package: { padding: 18, marginBottom: 12, gap: 7 },
  detail: { padding: 20, gap: 16 },
  role: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  image: { width: 72, height: 92, borderRadius: 8 },
  button: { padding: 13, borderRadius: 12, alignItems: 'center', marginVertical: 8 },
});
