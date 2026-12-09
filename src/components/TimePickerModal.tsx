import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { colors, radius, spacing } from '../theme'
import { formatTimeAmPm } from '../utils/date'

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'))
const MINUTES = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0'))

type Props = {
  visible: boolean
  value: string
  onChange: (value: string) => void
  onClear: () => void
  onCancel: () => void
  onDone: () => void
}

export default function TimePickerModal({
  visible,
  value,
  onChange,
  onClear,
  onCancel,
  onDone,
}: Props) {
  const hour = value ? value.split(':')[0] : ''
  const minute = value ? value.split(':')[1] : ''
  const setHour = (h: string) => onChange(`${h}:${minute || '00'}`)
  const setMinute = (m: string) => onChange(`${hour || '00'}:${m}`)

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <Pressable style={styles.backdrop} onPress={onCancel}>
        <Pressable style={styles.sheet} onPress={() => {}}>
          <Text style={styles.title}>Choose time</Text>
          <Text style={styles.sub}>{value ? formatTimeAmPm(value) : 'Select a time'}</Text>

          <View style={styles.columns}>
            <View style={styles.col}>
              <ScrollView showsVerticalScrollIndicator={false}>
                {HOURS.map((h) => {
                  const active = hour === h
                  return (
                    <Pressable
                      key={h}
                      onPress={() => setHour(h)}
                      style={[styles.opt, active && styles.optOn]}
                    >
                      <Text style={[styles.optText, active && styles.optTextOn]}>{h}</Text>
                    </Pressable>
                  )
                })}
              </ScrollView>
            </View>

            <View style={styles.col}>
              <ScrollView showsVerticalScrollIndicator={false}>
                {MINUTES.map((m) => {
                  const active = minute === m
                  return (
                    <Pressable
                      key={m}
                      onPress={() => setMinute(m)}
                      style={[styles.opt, active && styles.optOn]}
                    >
                      <Text style={[styles.optText, active && styles.optTextOn]}>{m}</Text>
                    </Pressable>
                  )
                })}
              </ScrollView>
            </View>
          </View>

          <View style={styles.row}>
            <Pressable style={[styles.btn, styles.btnGhost]} onPress={onClear}>
              <Text style={styles.btnGhostText}>No time</Text>
            </Pressable>
            <Pressable style={[styles.btn, styles.btnGhost]} onPress={onCancel}>
              <Text style={styles.btnGhostText}>Cancel</Text>
            </Pressable>
            <Pressable
              style={[styles.btn, styles.btnPrimary, !value && styles.btnDisabled]}
              disabled={!value}
              onPress={onDone}
            >
              <Text style={styles.btnPrimaryText}>Done</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  )
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(16,25,15,0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.lg,
  },
  sheet: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: colors.line,
  },
  title: { fontSize: 15, fontWeight: '700', color: colors.ink },
  sub: { fontSize: 12, color: colors.inkSoft, marginTop: 2, marginBottom: spacing.md },
  columns: { flexDirection: 'row', gap: spacing.md },
  col: {
    flex: 1,
    height: 150,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.app,
    overflow: 'hidden',
  },
  opt: { height: 40, alignItems: 'center', justifyContent: 'center' },
  optOn: { backgroundColor: colors.brand },
  optText: { fontSize: 14, color: colors.muted },
  optTextOn: { color: '#FFFFFF', fontWeight: '700' },
  row: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.lg },
  btn: {
    flex: 1,
    height: 46,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnGhost: { borderWidth: 1, borderColor: colors.line, backgroundColor: colors.app },
  btnGhostText: { fontSize: 14, fontWeight: '600', color: colors.inkSoft },
  btnPrimary: { backgroundColor: colors.brand },
  btnPrimaryText: { fontSize: 14, fontWeight: '700', color: '#FFFFFF' },
  btnDisabled: { opacity: 0.5 },
})
