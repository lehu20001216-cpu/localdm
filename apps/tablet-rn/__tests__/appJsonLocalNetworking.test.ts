import fs from 'node:fs';
import path from 'node:path';

describe('app.json iOS local networking configuration', () => {
  it('enables NSAllowsLocalNetworking while preserving existing iOS and Android settings', () => {
    const appJsonPath = path.resolve(__dirname, '..', 'app.json');
    const parsed = JSON.parse(fs.readFileSync(appJsonPath, 'utf8'));

    const infoPlist = parsed.expo?.ios?.infoPlist;
    expect(infoPlist).toBeDefined();
    expect(infoPlist.NSLocalNetworkUsageDescription).toBeTruthy();
    expect(infoPlist.NSAppTransportSecurity).toBeDefined();
    expect(infoPlist.NSAppTransportSecurity.NSAllowsLocalNetworking).toBe(true);

    // Ensure existing camera/microphone/speech descriptions and Android cleartext plugin remain intact.
    expect(infoPlist.NSCameraUsageDescription).toBeTruthy();
    expect(infoPlist.NSMicrophoneUsageDescription).toBeTruthy();
    expect(infoPlist.NSSpeechRecognitionUsageDescription).toBeTruthy();
    expect(parsed.expo?.android?.package).toBe('com.localdm.tablet');
    const buildPropsPlugin = (parsed.expo?.plugins ?? []).find(
      (entry: unknown) => Array.isArray(entry) && entry[0] === 'expo-build-properties',
    );
    expect(buildPropsPlugin?.[1]?.android?.usesCleartextTraffic).toBe(true);
  });
});
