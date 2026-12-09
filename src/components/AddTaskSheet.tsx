import { useEffect, useState } from 'react'
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import TimePickerModal from './TimePickerModal'
import { colors, radius, spacing } from '../theme'
import { formatTimeAmPm } from '../utils/date'

type Props = {
  visible: boolean
  kind?: 'task' | 'default'
  mode: 'add' | 'edit'
  initialTitle: string
  initialTime: string
  onSubmit: (title: string, time: string) => void
  onClose: () => void
}

export default function AddTaskSheet({
  visible,
  kind = 'task',
  mode,
  initialTitle,
  initialTime,
  onSubmit,
  onClose,
}: Props) {
  const [title, setTitle] = useState(initialTitle)
  const [time, setTime] = useState(initialTime)
  const [pickedTime, setPickedTime] = useState(initialTime)
  const [pickerOpen, setPickerOpen] = useState(false)

  useEffect(() => {
    if (visible) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setTitle(initialTitle)
      setTime(initialTime)
      setPickerOpen(false)
    }
  }, [visible, initialTitle, initialTime])

  const taskLabel = kind === 'default' ? 'default task' : 'task'
  const canSubmit = title.trim().length > 0 || time.length > 0

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.kav}
        >
          <Pressable style={styles.sheet} onPress={() => {}}>
            <View style={styles.handle} />
            <Text style={styles.heading}>{mode === 'edit' ? `Edit ${taskLabel}` : `Add a ${taskLabel}`}</Text>

            <TextInput
              value={title}
              onChangeText={setTitle}
              placeholder="What needs doing?"
              placeholderTextColor={colors.muted}
              style={styles.input}
              autoFocus
            />

            <View style={styles.row}>
              <Pressable style={styles.timeBtn} accessibilityRole="button" onPress={() => {
                setPickedTime(time)
                setPickerOpen(true)
              }}>
                <Ionicons name="time-outline" size={16} color={colors.inkSoft} />
                <Text style={styles.timeBtnText}>
                  {time ? formatTimeAmPm(time) : 'Add time'}
                </Text>
              </Pressable>

              <Pressable
                style={[styles.submitBtn, !canSubmit && styles.submitDisabled]}
                accessibilityRole="button"
                disabled={!canSubmit}
                onPress={() => onSubmit(title, time)}
              >
                <Text style={styles.submitText}>
                  {mode === 'edit' ? 'Save' : kind === 'default' ? 'Add default' : 'Add task'}
                </Text>
              </Pressable>
            </View>
          </Pressable>
        </KeyboardAvoidingView>
      </Pressable>

      <TimePickerModal
        visible={visible && pickerOpen}
        value={pickedTime}
        onChange={setPickedTime}
        onCancel={() => setPickerOpen(false)}
        onDone={() => {
          setTime(pickedTime)
          setPickerOpen(false)
        }}
        onClear={() => {
          setTime('')
          setPickerOpen(false)
        }}
      />
    </Modal>
  )
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(16,25,15,0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xl,
  },
  kav: { width: '100%', alignItems: 'center' },
  sheet: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.md,
    paddingBottom: spacing.xl,
    gap: spacing.md,
    borderWidth: 1,
    borderColor: colors.line,
  },
  handle: {
    alignSelf: 'center',
    width: 48,
    height: 5,
    borderRadius: 3,
    backgroundColor: colors.line,
    marginBottom: spacing.sm,
  },
  heading: { fontSize: 18, fontWeight: '800', color: colors.ink },
  input: {
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.app,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: 14,
    fontSize: 15,
    color: colors.ink,
  },
  row: { flexDirection: 'row', gap: spacing.sm },
  timeBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    height: 50,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.app,
  },
  timeBtnText: { fontSize: 14, fontWeight: '600', color: colors.inkSoft },
  submitBtn: {
    flex: 1,
    height: 50,
    borderRadius: radius.md,
    backgroundColor: colors.brand,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitDisabled: { opacity: 0.5 },
  submitText: { fontSize: 15, fontWeight: '700', color: '#FFFFFF' },
})
