import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';

import { AppText } from './AppText';
import { Button } from './Button';

type Props = {
  /** Called with the full PIN/passcode when the user confirms. */
  onSubmit: (value: string) => void;
  submitLabel?: string;
  disabled?: boolean;
  /** Extra key in the bottom-left of the keypad (e.g. fingerprint). */
  leftKey?: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; onPress: () => void } | null;
  maxDigits?: number;
};

/**
 * Numeric PIN keypad with masked dots; "Use passcode" switches to a masked text field
 * (passcodes are allowed by the PIN policy). Values never leave component state.
 */
export function PinPad({ onSubmit, submitLabel = 'Continue', disabled, leftKey, maxDigits = 12 }: Props) {
  const { colors, spacing, radii } = useTheme();
  const [value, setValue] = useState('');
  const [passcode, setPasscode] = useState(false);
  const submit = () => {
    if (value.length < 6 || disabled) return;
    const v = value;
    setValue('');
    onSubmit(v);
  };
  const key = (label: string, onPress: () => void, content?: React.ReactNode, a11y?: string) => (
    <Pressable
      key={label}
      accessibilityRole="button"
      accessibilityLabel={a11y ?? label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        width: 76,
        height: 64,
        borderRadius: radii.lg,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? colors.sageSoft : 'transparent',
      })}
    >
      {content ?? <AppText variant="title">{label}</AppText>}
    </Pressable>
  );

  if (passcode) {
    return (
      <View style={{ gap: spacing.md }}>
        <TextInput
          value={value}
          onChangeText={setValue}
          secureTextEntry
          autoFocus
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel="Passcode"
          onSubmitEditing={submit}
          placeholder="Passcode"
          placeholderTextColor={colors.textMuted}
          style={{ minHeight: 52, borderWidth: 1, borderColor: colors.border, borderRadius: radii.md, paddingHorizontal: spacing.md, color: colors.text, backgroundColor: colors.surface }}
        />
        <Button label={submitLabel} onPress={submit} disabled={value.length < 6 || disabled} />
        <Button label="Use numeric PIN" variant="secondary" onPress={() => (setValue(''), setPasscode(false))} />
      </View>
    );
  }

  return (
    <View style={{ alignItems: 'center', gap: spacing.lg }}>
      <View accessibilityLabel={`${value.length} digits entered`} style={{ flexDirection: 'row', gap: spacing.sm, minHeight: 16 }}>
        {Array.from({ length: Math.max(6, value.length) }, (_, i) => (
          <View
            key={i}
            style={{
              width: 14,
              height: 14,
              borderRadius: 7,
              borderWidth: 2,
              borderColor: colors.primary,
              backgroundColor: i < value.length ? colors.primary : 'transparent',
            }}
          />
        ))}
      </View>
      <View style={{ width: 252, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: spacing.xs }}>
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => key(d, () => value.length < maxDigits && setValue(value + d)))}
        {leftKey
          ? key(leftKey.label, leftKey.onPress, <Ionicons name={leftKey.icon} size={30} color={colors.primary} />, leftKey.label)
          : <View style={{ width: 76, height: 64 }} />}
        {key('0', () => value.length < maxDigits && setValue(value + '0'))}
        {key('delete', () => setValue(value.slice(0, -1)), <Ionicons name="backspace-outline" size={26} color={colors.text} />, 'Delete digit')}
      </View>
      <View style={{ alignSelf: 'stretch', gap: spacing.sm }}>
        <Button label={submitLabel} onPress={submit} disabled={value.length < 6 || disabled} />
        <Button label="Use passcode instead" variant="secondary" onPress={() => (setValue(''), setPasscode(true))} />
      </View>
    </View>
  );
}
