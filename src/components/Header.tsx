import { useState } from 'react'
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import NotificationsSheet from './NotificationsSheet'
import { colors, radius, spacing } from '../theme'

type Props = {
  sortOption?: string
  onSortChange?: (option: string) => void
}

const SORT_OPTIONS = ['Time', 'Manual', 'Created'] as const

export default function Header({ sortOption = 'Time', onSortChange }: Props) {
  const insets = useSafeAreaInsets()
  const [menuOpen, setMenuOpen] = useState(false)
  const [notifsOpen, setNotifsOpen] = useState(false)

  return (
    <View style={[styles.wrap, { paddingTop: insets.top + spacing.md }]}>
      <View style={styles.left}>
        <Text style={styles.eyebrow}>YOUR SPACE TO FOCUS</Text>
        <Text style={styles.title}>
          Daily Plan<Text style={styles.dot}>.</Text>
        </Text>
      </View>

      <View style={styles.actions}>


        <Modal
          visible={menuOpen}
          transparent
          statusBarTranslucent
          animationType="fade"
          onRequestClose={() => setMenuOpen(false)}
        >
          <TouchableOpacity
            style={styles.modalOverlay}
            activeOpacity={1}
            onPress={() => setMenuOpen(false)}
          >
            <View style={styles.menu}>
              <Text style={styles.menuLabel}>Sort by</Text>
              {SORT_OPTIONS.map((opt) => (
                <Pressable
                  key={opt}
                  style={({ pressed }) => [
                    styles.menuItem,
                    sortOption === opt && styles.menuItemSelected,
                    pressed && styles.menuItemPressed,
                  ]}
                  onPress={() => {
                    onSortChange?.(opt)
                    setMenuOpen(false)
                  }}
                >
                  <Text
                    style={[
                      styles.menuItemText,
                      sortOption === opt && styles.menuItemTextSelected,
                    ]}
                  >
                    {opt}
                  </Text>
                  {sortOption === opt && (
                    <Ionicons name="checkmark" size={18} color={colors.brandStrong} />
                  )}
                </Pressable>
              ))}
            </View>
          </TouchableOpacity>
        </Modal>

        <Pressable
          style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
          onPress={() => setNotifsOpen(true)}
          accessibilityRole="button"
          accessibilityLabel="Notifications"
        >
          <Ionicons name="notifications-outline" size={20} color={colors.inkSoft} />
        </Pressable>
      </View>

      <NotificationsSheet visible={notifsOpen} onClose={() => setNotifsOpen(false)} />
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
    backgroundColor: colors.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  left: { flexShrink: 1 },
  eyebrow: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.6,
    color: colors.inkSoft,
  },
  title: {
    marginTop: 4,
    fontSize: 28,
    fontWeight: '800',
    letterSpacing: -0.5,
    color: colors.ink,
  },
  dot: { color: colors.brand },
  actions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  iconBtn: {
    width: 44,
    height: 44,
    borderRadius: radius.md,
    backgroundColor: colors.app,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.6 },
  modalOverlay: {
    flex: 1,
    backgroundColor: '#00000040',
    alignItems: 'flex-end',
    paddingTop: spacing.xl + 40,
    paddingRight: spacing.lg,
  },
  menu: {
    minWidth: 150,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    overflow: 'hidden',
  },
  menuLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.2,
    color: colors.inkSoft,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: spacing.sm,
  },
  menuItemPressed: { opacity: 0.6 },
  menuItemSelected: { backgroundColor: colors.brandSoft },
  menuItemText: { fontSize: 15, color: colors.ink },
  menuItemTextSelected: { fontWeight: '700', color: colors.brandStrong },
})
