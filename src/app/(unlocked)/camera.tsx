import { CameraView, useCameraPermissions } from 'expo-camera';
import { File } from 'expo-file-system';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Image, Linking, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppText, Button, EmptyState, Header, LoadingView, Screen } from '@/components';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * Camera mood check-in: front-camera preview with a square face-alignment frame → capture →
 * Retake / Continue → manual mood selection. NO emotion detection: the photo is never analysed
 * and is deleted when this flow ends.
 */
export default function CameraMood() {
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { width, height } = useWindowDimensions();
  const { colors, spacing, radii } = useTheme();
  const frame = Math.round(Math.min(width, height) * 0.75);

  // Delete any captured photo when leaving the flow.
  const photoRef = useRef<string | null>(null);
  useEffect(() => {
    photoRef.current = photo;
  }, [photo]);
  useEffect(
    () => () => {
      if (photoRef.current) discard(photoRef.current);
    },
    [],
  );

  if (!permission) return <LoadingView />;
  if (!permission.granted) {
    return (
      <Screen>
        <Header title="Camera check-in" />
        <EmptyState
          title="Camera access needed"
          message="Aurum uses the front camera only for this check-in. The photo is not analysed and is not saved."
          action={
            permission.canAskAgain ? (
              <Button label="Allow camera" onPress={() => void requestPermission()} />
            ) : (
              <Button label="Open Settings" onPress={() => void Linking.openSettings()} />
            )
          }
        />
        <Button label="Choose my mood without the camera" variant="secondary" onPress={() => router.replace('/check-in')} />
      </Screen>
    );
  }

  const capture = async () => {
    setBusy(true);
    try {
      const shot = await cameraRef.current?.takePictureAsync({ quality: 0.5, skipProcessing: true });
      if (shot?.uri) setPhoto(shot.uri);
    } finally {
      setBusy(false);
    }
  };

  const continueToMood = () => {
    if (photo) discard(photo);
    setPhoto(null);
    router.replace({ pathname: '/check-in', params: { source: 'camera' } });
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#000' }}>
      <View style={{ padding: spacing.lg }}>
        <Header title="Camera check-in" right={null} />
      </View>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        {photo ? (
          <Image source={{ uri: photo }} accessibilityLabel="Your photo" style={{ width: frame, height: frame, borderRadius: radii.lg, transform: [{ scaleX: -1 }] }} />
        ) : (
          <>
            <CameraView ref={cameraRef} facing="front" style={StyleSheet.absoluteFill} />
            {/* Dimmed surround with a clear square face frame */}
            <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
              <View style={{ width: frame, height: frame, borderRadius: radii.lg, borderWidth: 3, borderColor: colors.accent, boxShadow: '0 0 0 2000px rgba(0,0,0,0.45)' }} />
              <AppText color="#fff" style={{ marginTop: spacing.md, textAlign: 'center' }}>
                Align your face inside the frame
              </AppText>
            </View>
          </>
        )}
      </View>
      <View style={{ padding: spacing.lg, gap: spacing.sm, backgroundColor: colors.background }}>
        <AppText variant="caption" muted style={{ textAlign: 'center' }}>
          The camera does not detect emotions yet. After the photo you choose and confirm your mood yourself.
        </AppText>
        {photo ? (
          <>
            <Button label="Continue to choose my mood" onPress={continueToMood} />
            <Button
              label="Retake"
              variant="secondary"
              onPress={() => {
                discard(photo);
                setPhoto(null);
              }}
            />
          </>
        ) : (
          <Button label="Take photo" loading={busy} onPress={() => void capture()} />
        )}
      </View>
    </SafeAreaView>
  );
}

function discard(uri: string) {
  try {
    const f = new File(uri);
    if (f.exists) f.delete();
  } catch {
    // best effort: the camera cache is app-private and cleared by the OS
  }
}
